import type { SaveGame } from '../models/types'
import type { CloudSaveInfo, CloudSaveRow, SyncResult, ConflictInfo } from '../models/auth-types'
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabase'
import { isAuthenticated, getUser } from './AuthSystem'
import { loadSaveGame, saveGame as saveLocalGame } from './SaveSystem'
import { SAVE_SLOTS, SYNC_CONFIG } from '../config'
import { logger } from '../utils/logger'

const CLOUD_SAVES_TABLE = 'cloud_saves'

function rowToCloudSaveInfo(row: CloudSaveRow): CloudSaveInfo {
  return {
    id: row.id,
    userId: row.user_id,
    slotNumber: row.slot_number,
    version: row.version,
    playerName: row.player_name,
    playerLevel: row.player_level,
    playTime: row.play_time,
    currentAreaId: row.current_area_id,
    savedAt: row.save_data.timestamp as string,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

// A sync reads the save before it waits for the cloud. Beside a delete it would bring the deleted save back,
// so each slot's syncs, uploads and deletes run one after another.
const lastWork = new Map<number, Promise<unknown>>()

function inTurn<T>(slot: number, work: () => Promise<T>): Promise<T> {
  const turn = (lastWork.get(slot) ?? Promise.resolve()).then(work, work)
  lastWork.set(slot, turn)
  return turn
}

export const uploadSave = (slot: number, save: SaveGame): Promise<boolean> =>
  inTurn(slot, () => upload(slot, save, { replace: true }))

export const deleteCloudSave = (slot: number): Promise<boolean> =>
  inTurn(slot, () => deleteRow(slot))

export const syncSlot = (slot: number): Promise<SyncResult> => inTurn(slot, () => sync(slot))

/**
 * Without `replace` the database itself refuses a slot that has a save. A read can wrongly find none:
 * when renewing an expired sign-in fails, the client sends it signed out, and the answer is an empty slot.
 */
async function upload(
  slot: number,
  save: SaveGame,
  { replace }: { replace: boolean },
): Promise<boolean> {
  if (!isSupabaseConfigured() || !isAuthenticated()) {
    return false
  }

  const client = getSupabaseClient()
  const user = getUser()

  if (!client || !user) {
    return false
  }

  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('CloudSaveSystem: Invalid slot number', { slot })
    return false
  }

  try {
    const table = client.from(CLOUD_SAVES_TABLE)
    const row = {
      user_id: user.id,
      slot_number: slot,
      save_data: save as unknown as Record<string, unknown>,
      version: save.version,
      player_name: save.player.name,
      player_level: save.player.level,
      play_time: save.playTime,
      current_area_id: save.currentAreaId,
      updated_at: new Date().toISOString(),
    }
    const { error } = await (replace
      ? table.upsert(row, { onConflict: 'user_id,slot_number' })
      : table.insert(row))

    if (error) {
      logger.error('CloudSaveSystem: Upload failed', { slot, error: error.message })
      return false
    }

    logger.info('CloudSaveSystem: Save uploaded successfully', { slot })
    return true
  } catch (error) {
    logger.error('CloudSaveSystem: Upload failed', { slot, error })
    return false
  }
}

export async function downloadSave(slot: number): Promise<SaveGame | null> {
  if (!isSupabaseConfigured() || !isAuthenticated()) {
    return null
  }

  const client = getSupabaseClient()
  const user = getUser()

  if (!client || !user) {
    return null
  }

  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('CloudSaveSystem: Invalid slot number', { slot })
    return null
  }

  try {
    const { data, error } = await client
      .from(CLOUD_SAVES_TABLE)
      .select('save_data')
      .eq('user_id', user.id)
      .eq('slot_number', slot)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        // No rows found
        return null
      }
      logger.error('CloudSaveSystem: Download failed', { slot, error: error.message })
      return null
    }

    if (!data?.save_data) {
      return null
    }

    logger.info('CloudSaveSystem: Save downloaded successfully', { slot })
    return data.save_data as unknown as SaveGame
  } catch (error) {
    logger.error('CloudSaveSystem: Download failed', { slot, error })
    return null
  }
}

/** What the cloud holds for a slot, or null when it holds nothing. Throws when that cannot be read. */
export async function getCloudSaveInfo(slot: number): Promise<CloudSaveInfo | null> {
  const client = getSupabaseClient()
  const user = getUser()

  if (!client || !user) {
    throw new Error('Not signed in to the cloud')
  }

  const { data, error } = await client
    .from(CLOUD_SAVES_TABLE)
    .select('*')
    .eq('user_id', user.id)
    .eq('slot_number', slot)
    .single()

  if (error?.code === 'PGRST116') {
    return null
  }
  // The client gives neither a row nor an error for an answer without a body, such as an empty 404
  if (error || !data) {
    throw new Error(error?.message ?? 'The cloud gave no answer')
  }

  return rowToCloudSaveInfo(data as CloudSaveRow)
}

async function deleteRow(slot: number): Promise<boolean> {
  if (!isSupabaseConfigured() || !isAuthenticated()) {
    return false
  }

  const client = getSupabaseClient()
  const user = getUser()

  if (!client || !user) {
    return false
  }

  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('CloudSaveSystem: Invalid slot number', { slot })
    return false
  }

  try {
    const { error } = await client
      .from(CLOUD_SAVES_TABLE)
      .delete()
      .eq('user_id', user.id)
      .eq('slot_number', slot)

    if (error) {
      logger.error('CloudSaveSystem: Delete failed', { slot, error: error.message })
      return false
    }

    logger.info('CloudSaveSystem: Cloud save deleted', { slot })
    return true
  } catch (error) {
    logger.error('CloudSaveSystem: Delete failed', { slot, error })
    return false
  }
}

/**
 * The question for the player when two saves differ, or null when the one here can go to the cloud
 * unasked. Each save carries the time of the device it was made on. So a cloud save that looks newer may
 * be the older one, and it replaces the save here only when the player says so.
 */
export function detectConflict(local: SaveGame, cloudInfo: CloudSaveInfo): ConflictInfo | null {
  const newerByMs = new Date(local.timestamp).getTime() - new Date(cloudInfo.savedAt).getTime()

  if (newerByMs > 0 && newerByMs <= SYNC_CONFIG.conflictThresholdMs) {
    return null
  }

  return {
    slotNumber: cloudInfo.slotNumber,
    localTimestamp: local.timestamp,
    cloudTimestamp: cloudInfo.savedAt,
    localPlayerName: local.player.name,
    cloudPlayerName: cloudInfo.playerName,
    localPlayTime: local.playTime,
    cloudPlayTime: cloudInfo.playTime,
    timeDifferenceMs: Math.abs(newerByMs),
  }
}

/** Fills an empty slot with the cloud's save, unless the player saved here while it was on its way. */
async function download(slot: number): Promise<SyncResult> {
  const cloudSave = await downloadSave(slot)
  if (!cloudSave) {
    return { success: false, action: 'error', error: 'Failed to download cloud save' }
  }
  if (loadSaveGame(slot)) {
    return { success: true, action: 'skipped' }
  }
  const saved = saveLocalGame(slot, cloudSave)
  return { success: saved, action: saved ? 'downloaded' : 'error' }
}

async function sync(slot: number): Promise<SyncResult> {
  if (!isSupabaseConfigured() || !isAuthenticated()) {
    return { success: false, action: 'skipped', error: 'Not authenticated' }
  }

  try {
    const localSave = loadSaveGame(slot)
    const cloudInfo = await getCloudSaveInfo(slot)

    // Case 1: No local save and no cloud save
    if (!localSave && !cloudInfo) {
      return { success: true, action: 'skipped' }
    }

    // Case 2: Local save exists, no cloud save - upload
    if (localSave && !cloudInfo) {
      const uploaded = await upload(slot, localSave, { replace: false })
      return { success: uploaded, action: uploaded ? 'uploaded' : 'error' }
    }

    // Case 3: No local save, cloud save exists - download
    if (!localSave && cloudInfo) {
      return await download(slot)
    }

    // Case 4: Both exist - check for conflict
    if (localSave && cloudInfo) {
      if (localSave.timestamp === cloudInfo.savedAt) {
        return { success: true, action: 'skipped' }
      }

      const conflict = detectConflict(localSave, cloudInfo)

      if (conflict) {
        return { success: false, action: 'conflict', conflictInfo: conflict }
      }

      const uploaded = await upload(slot, localSave, { replace: true })
      return { success: uploaded, action: uploaded ? 'uploaded' : 'error' }
    }

    return { success: true, action: 'skipped' }
  } catch (error) {
    logger.error('CloudSaveSystem: Sync failed', { slot, error })
    return { success: false, action: 'error', error: 'Sync failed' }
  }
}

export async function syncAllSlots(): Promise<ReadonlyArray<SyncResult>> {
  const results: SyncResult[] = []

  for (let i = 0; i < SAVE_SLOTS; i++) {
    const result = await syncSlot(i)
    results.push(result)
  }

  return results
}

export async function resolveConflict(
  slot: number,
  resolution: 'use_local' | 'use_cloud',
): Promise<boolean> {
  if (!isSupabaseConfigured() || !isAuthenticated()) {
    return false
  }

  try {
    if (resolution === 'use_local') {
      const localSave = loadSaveGame(slot)
      if (!localSave) {
        return false
      }
      return await uploadSave(slot, localSave)
    } else {
      const cloudSave = await downloadSave(slot)
      if (!cloudSave) {
        return false
      }
      return saveLocalGame(slot, cloudSave)
    }
  } catch (error) {
    logger.error('CloudSaveSystem: Conflict resolution failed', { slot, resolution, error })
    return false
  }
}

export async function migrateLocalSavesToCloud(): Promise<number> {
  if (!isSupabaseConfigured() || !isAuthenticated()) {
    return 0
  }

  let migrated = 0

  for (let i = 0; i < SAVE_SLOTS; i++) {
    const localSave = loadSaveGame(i)

    // Only migrate if local exists and cloud doesn't
    if (localSave && (await inTurn(i, () => upload(i, localSave, { replace: false })))) {
      migrated++
    }
  }

  logger.info('CloudSaveSystem: Migration complete', { migrated })
  return migrated
}

export function hasLocalSavesToMigrate(): boolean {
  for (let i = 0; i < SAVE_SLOTS; i++) {
    const localSave = loadSaveGame(i)
    if (localSave) {
      return true
    }
  }
  return false
}
