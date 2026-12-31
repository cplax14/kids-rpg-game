import type { SaveGame } from '../models/types'
import type { CloudSaveInfo, CloudSaveRow, SyncResult, ConflictInfo } from '../models/auth-types'
import { getSupabaseClient } from '../lib/supabase'
import { isAuthenticated, getUser } from './AuthSystem'
import {
  currentOwner,
  deleteSave,
  isBeingPlayed,
  loadSaveGame,
  saveGame as saveLocalGame,
  type SaveOwner,
} from './SaveSystem'
import { SAVE_SLOTS, SYNC_CONFIG } from '../config'
import { hasSaveData, loadFromStorage, removeFromStorage, saveToStorage } from '../utils/storage'
import { generateSaveId } from '../utils/id'
import { logger } from '../utils/logger'

const CLOUD_SAVES_TABLE = 'cloud_saves'

/**
 * Whether the cloud takes this owner's saves now. The sign-in can end or change during any wait, so each
 * piece of work here goes on with the owner it began with.
 */
export const isSignedInAs = (owner: SaveOwner): boolean =>
  isAuthenticated() && getUser()?.id === owner

const cloudOf = (owner: SaveOwner) => (isSignedInAs(owner) ? getSupabaseClient() : null)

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
    save: row.save_data as unknown as SaveGame,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

// Beside a delete, a sync or an upload under way would bring the deleted save back, here or in the cloud.
// So each slot's syncs, uploads and deletes run one after another.
const lastWork = new Map<number, Promise<unknown>>()

function inTurn<T>(slot: number, work: () => Promise<T>): Promise<T> {
  const turn = (lastWork.get(slot) ?? Promise.resolve()).then(work, work)
  lastWork.set(slot, turn)
  return turn
}

/** Sends the save in a slot to the cloud, or finds a conflict when the cloud has one not seen here. */
export const uploadSave = (slot: number, owner: SaveOwner): Promise<SyncResult> =>
  inTurn(slot, () => send(slot, owner))

/**
 * Deletes a slot's save here at once, and then in the cloud. A cloud save that never reached this computer
 * stays there and is the answer, since the player cannot know of it.
 */
export const deleteSlot = (slot: number, owner: SaveOwner): Promise<CloudSaveInfo | null> => {
  const save = loadSaveGame(slot, owner)
  deleteSave(slot, owner)
  return deleteInCloud(slot, owner, save?.timestamp)
}

/**
 * Deletes the cloud save made at `savedAt`, once the player was told of it, or any other that has been on
 * this computer. One that has not stays there and is the answer.
 */
export const deleteInCloud = (
  slot: number,
  owner: SaveOwner,
  savedAt?: string,
): Promise<CloudSaveInfo | null> => {
  // Before the cloud's answer, which can be a refusal or come after the game has closed
  if (savedAt) seeToo(slot, owner, savedAt)
  saveToStorage(deletedKey(slot, owner), seenSaves(slot, owner))
  return inTurn(slot, () => deleteSeen(slot, owner))
}

export const syncSlot = (slot: number, owner: SaveOwner): Promise<SyncResult> => {
  // Before any wait: a save deleted during one leaves the slot empty too, and must stay deleted
  const wasEmpty = !loadSaveGame(slot, owner)
  return inTurn(slot, () => sync(slot, owner, wasEmpty))
}

// Which cloud saves were made on this computer or have reached it. Any other was made elsewhere, and only
// the player may have it replaced. A save is known by the time it was made, as in a sync.
const seenKey = (slot: number, owner: SaveOwner): string =>
  `cloud-seen-${generateSaveId(slot, owner)}`

const seenSaves = (slot: number, owner: SaveOwner): string[] =>
  loadFromStorage<string[]>(seenKey(slot, owner)) ?? []

const hasSeen = (slot: number, owner: SaveOwner, { savedAt }: CloudSaveInfo): boolean =>
  seenSaves(slot, owner).includes(savedAt)

/** Once the cloud is known to hold a save, no other can be there but one not seen here. */
const seeOnly = (slot: number, owner: SaveOwner, savedAt: string): void => {
  saveToStorage(seenKey(slot, owner), [savedAt])
  // An upload begun before its save was deleted ends after that, and then the delete is still to come
  if (!isDeleted(slot, owner, savedAt)) removeFromStorage(deletedKey(slot, owner))
}

const seeToo = (slot: number, owner: SaveOwner, savedAt: string): void => {
  saveToStorage(seenKey(slot, owner), [...new Set([...seenSaves(slot, owner), savedAt])])
}

/** Counts a cloud save as made elsewhere again, so that only the player may have it replaced. */
const forgetSeen = (slot: number, owner: SaveOwner, savedAt: string): void => {
  const others = seenSaves(slot, owner).filter((seen) => seen !== savedAt)
  saveToStorage(seenKey(slot, owner), others)
}

// Which saves of a slot the player deleted here, until the cloud is known to have none of them. A sync that
// finds one there must not bring it back.
const deletedKey = (slot: number, owner: SaveOwner): string =>
  `cloud-deleted-${generateSaveId(slot, owner)}`

const isDeleted = (slot: number, owner: SaveOwner, savedAt: string): boolean =>
  (loadFromStorage<string[]>(deletedKey(slot, owner)) ?? []).includes(savedAt)

/**
 * Puts a save in the cloud in place of the one made at `replaced`, or in an empty slot for null. The
 * database itself refuses when the slot holds anything else: another computer can save after the cloud was
 * read, and a read can wrongly find nothing. When renewing an expired sign-in fails, the client sends it
 * signed out, and the answer is an empty slot.
 */
async function upload(
  slot: number,
  owner: SaveOwner,
  save: SaveGame,
  replaced: string | null,
): Promise<boolean> {
  const client = cloudOf(owner)
  if (!client) {
    return false
  }

  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('CloudSaveSystem: Invalid slot number', { slot })
    return false
  }

  try {
    const table = client.from(CLOUD_SAVES_TABLE)
    const row = {
      user_id: owner,
      slot_number: slot,
      save_data: save as unknown as Record<string, unknown>,
      version: save.version,
      player_name: save.player.name,
      player_level: save.player.level,
      play_time: save.playTime,
      current_area_id: save.currentAreaId,
      updated_at: new Date().toISOString(),
    }
    // Before the answer, which can be lost after the cloud has kept the save
    seeToo(slot, owner, save.timestamp)
    const { data, error } = await (
      replaced === null
        ? table.insert(row)
        : table
            .update(row)
            .eq('user_id', owner)
            .eq('slot_number', slot)
            .eq('save_data->>timestamp', replaced)
    ).select('slot_number')

    // An update that finds no save to replace is no error to the database
    if (error || !data?.length) {
      logger.error('CloudSaveSystem: Upload failed', { slot, error: error?.message })
      return false
    }

    seeOnly(slot, owner, save.timestamp)
    logger.info('CloudSaveSystem: Save uploaded successfully', { slot })
    return true
  } catch (error) {
    logger.error('CloudSaveSystem: Upload failed', { slot, error })
    return false
  }
}

/** What the cloud holds for a slot, or null when it holds nothing. Throws when that cannot be read. */
async function getCloudSaveInfo(slot: number, owner: SaveOwner): Promise<CloudSaveInfo | null> {
  const client = cloudOf(owner)
  if (!client) {
    throw new Error('Not signed in to the cloud')
  }

  const { data, error } = await client
    .from(CLOUD_SAVES_TABLE)
    .select('*')
    .eq('user_id', owner)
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

/** Deletes from a slot in the cloud the save made at `savedAt`, and no other. */
async function deleteRow(slot: number, owner: SaveOwner, savedAt: string): Promise<boolean> {
  const client = cloudOf(owner)
  if (!client) {
    return false
  }

  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('CloudSaveSystem: Invalid slot number', { slot })
    return false
  }

  try {
    const { data, error } = await client
      .from(CLOUD_SAVES_TABLE)
      .delete()
      .eq('user_id', owner)
      .eq('slot_number', slot)
      .eq('save_data->>timestamp', savedAt)
      .select('slot_number')

    if (error) {
      logger.error('CloudSaveSystem: Delete failed', { slot, error: error.message })
      return false
    }
    // To the database this is no error, whether the slot was empty or the request arrived signed out
    if (!data?.length) {
      return false
    }

    removeFromStorage(deletedKey(slot, owner))
    logger.info('CloudSaveSystem: Cloud save deleted', { slot })
    return true
  } catch (error) {
    logger.error('CloudSaveSystem: Delete failed', { slot, error })
    return false
  }
}

async function deleteSeen(slot: number, owner: SaveOwner): Promise<CloudSaveInfo | null> {
  try {
    const cloudInfo = await getCloudSaveInfo(slot, owner)
    if (cloudInfo && !hasSeen(slot, owner, cloudInfo)) return cloudInfo

    if (cloudInfo) await deleteRow(slot, owner, cloudInfo.savedAt)
  } catch (error) {
    logger.error('CloudSaveSystem: Delete failed', { slot, error })
  }
  return null
}

/** The question for the player about two saves of a slot. */
function conflictBetween(local: SaveGame, cloudInfo: CloudSaveInfo): ConflictInfo {
  const apartMs = new Date(local.timestamp).getTime() - new Date(cloudInfo.savedAt).getTime()

  return {
    slotNumber: cloudInfo.slotNumber,
    localTimestamp: local.timestamp,
    cloudTimestamp: cloudInfo.savedAt,
    localPlayerName: local.player.name,
    cloudPlayerName: cloudInfo.playerName,
    localPlayTime: local.playTime,
    cloudPlayTime: cloudInfo.playTime,
    timeDifferenceMs: Math.abs(apartMs),
    cloudSave: cloudInfo.save,
  }
}

/**
 * What a sync asks the player when the save here differs from a cloud save seen here, or null when the
 * one here can go to the cloud unasked. Each save carries the time of the device it was made on. So a
 * cloud save that looks newer may be the older one, and it replaces the save here only when the player
 * says so.
 */
export function detectConflict(local: SaveGame, cloudInfo: CloudSaveInfo): ConflictInfo | null {
  const newerByMs = new Date(local.timestamp).getTime() - new Date(cloudInfo.savedAt).getTime()

  if (newerByMs > 0 && newerByMs <= SYNC_CONFIG.conflictThresholdMs) {
    return null
  }

  return conflictBetween(local, cloudInfo)
}

/** Puts a cloud save in its slot here. */
function take(slot: number, owner: SaveOwner, cloudSave: SaveGame): SyncResult {
  const saved = saveLocalGame(slot, cloudSave, owner)
  if (saved) seeOnly(slot, owner, cloudSave.timestamp)
  return { success: saved, action: saved ? 'downloaded' : 'error' }
}

async function send(slot: number, owner: SaveOwner): Promise<SyncResult> {
  if (!isSignedInAs(owner)) {
    return { success: false, action: 'skipped', error: 'Not authenticated' }
  }

  try {
    const cloudInfo = await getCloudSaveInfo(slot, owner)
    // Read after the wait, in which the player can have saved again or picked the cloud's save
    const save = loadSaveGame(slot, owner)

    if (!save || save.timestamp === cloudInfo?.savedAt) {
      return { success: true, action: 'skipped' }
    }
    if (cloudInfo && !hasSeen(slot, owner, cloudInfo)) {
      logger.warn('CloudSaveSystem: The cloud has a save from another computer', { slot })
      return {
        success: false,
        action: 'conflict',
        conflictInfo: conflictBetween(save, cloudInfo),
      }
    }

    const uploaded = await upload(slot, owner, save, cloudInfo?.savedAt ?? null)
    return { success: uploaded, action: uploaded ? 'uploaded' : 'error' }
  } catch (error) {
    logger.error('CloudSaveSystem: Upload failed', { slot, error })
    return { success: false, action: 'error', error: 'Upload failed' }
  }
}

async function sync(slot: number, owner: SaveOwner, wasEmpty: boolean): Promise<SyncResult> {
  if (!isSignedInAs(owner)) {
    return { success: false, action: 'skipped', error: 'Not authenticated' }
  }

  try {
    const cloudInfo = await getCloudSaveInfo(slot, owner)
    // Read after the wait, in which the player can have saved or picked the cloud's save
    const localSave = loadSaveGame(slot, owner)

    // Case 1: No local save and no cloud save
    if (!localSave && !cloudInfo) {
      return { success: true, action: 'skipped' }
    }

    // Case 2: Local save exists, no cloud save - upload
    if (localSave && !cloudInfo) {
      const uploaded = await upload(slot, owner, localSave, null)
      return { success: uploaded, action: uploaded ? 'uploaded' : 'error' }
    }

    // Case 3: No local save, cloud save exists - bring it here, unless the player deleted it or the game
    // being played would save over it
    if (!localSave && cloudInfo) {
      if (!wasEmpty) return { success: true, action: 'skipped' }
      if (isDeleted(slot, owner, cloudInfo.savedAt)) {
        const deleted = await deleteRow(slot, owner, cloudInfo.savedAt)
        return { success: deleted, action: deleted ? 'deleted' : 'error' }
      }
      if (!isBeingPlayed(slot, owner)) return take(slot, owner, cloudInfo.save)

      // Another computer can put back a save that was here before it was deleted
      forgetSeen(slot, owner, cloudInfo.savedAt)
      return { success: false, action: 'conflict', leftInCloud: cloudInfo }
    }

    // Case 4: Both exist - check for conflict
    if (localSave && cloudInfo) {
      if (localSave.timestamp === cloudInfo.savedAt) {
        seeOnly(slot, owner, cloudInfo.savedAt)
        return { success: true, action: 'skipped' }
      }

      const conflict = hasSeen(slot, owner, cloudInfo)
        ? detectConflict(localSave, cloudInfo)
        : conflictBetween(localSave, cloudInfo)

      if (conflict && !isDeleted(slot, owner, cloudInfo.savedAt)) {
        return { success: false, action: 'conflict', conflictInfo: conflict }
      }

      const uploaded = await upload(slot, owner, localSave, cloudInfo.savedAt)
      return { success: uploaded, action: uploaded ? 'uploaded' : 'error' }
    }

    return { success: true, action: 'skipped' }
  } catch (error) {
    logger.error('CloudSaveSystem: Sync failed', { slot, error })
    return { success: false, action: 'error', error: 'Sync failed' }
  }
}

export async function syncAllSlots(): Promise<ReadonlyArray<SyncResult>> {
  const owner = currentOwner()
  const results: SyncResult[] = []

  for (let i = 0; i < SAVE_SLOTS; i++) {
    const result = await syncSlot(i, owner)
    results.push(result)
  }

  return results
}

/**
 * The first of an owner's slots that has no save, or null without one. A signed-in player's save can be in
 * the cloud and not here yet, so a slot whose cloud save cannot be read does not count as empty.
 */
export async function findEmptySlot(owner: SaveOwner): Promise<number | null> {
  const isTaken = (slot: number): boolean => hasSaveData(slot, owner)

  for (let slot = 0; slot < SAVE_SLOTS; slot++) {
    if (isTaken(slot)) continue
    if (owner === null) return slot

    // The sync brings a save that was only in the cloud
    const { success } = await syncSlot(slot, owner)
    if (success && !isTaken(slot)) return slot
  }
  return null
}

/**
 * Keeps the save the player picked. Picking the one here speaks only of the cloud save they were shown, so
 * one that reached the cloud since is a new conflict.
 */
export async function resolveConflict(
  { slotNumber: slot, cloudSave }: Pick<ConflictInfo, 'slotNumber' | 'cloudSave'>,
  resolution: 'use_local' | 'use_cloud',
  owner: SaveOwner,
): Promise<SyncResult> {
  if (!isSignedInAs(owner)) {
    return { success: false, action: 'skipped', error: 'Not authenticated' }
  }

  if (resolution === 'use_cloud') {
    // At once: after a wait the menu could be closed, and the game being played would go on to save over it
    return take(slot, owner, cloudSave)
  }
  seeToo(slot, owner, cloudSave.timestamp)
  return uploadSave(slot, owner)
}

export async function migrateLocalSavesToCloud(): Promise<number> {
  const owner = currentOwner()
  if (!isSignedInAs(owner)) {
    return 0
  }

  let migrated = 0

  for (let i = 0; i < SAVE_SLOTS; i++) {
    const localSave = loadSaveGame(i, owner)

    // Only migrate if local exists and cloud doesn't
    if (localSave && (await inTurn(i, () => upload(i, owner, localSave, null)))) {
      migrated++
    }
  }

  logger.info('CloudSaveSystem: Migration complete', { migrated })
  return migrated
}

export function hasLocalSavesToMigrate(): boolean {
  for (let i = 0; i < SAVE_SLOTS; i++) {
    const localSave = loadSaveGame(i, currentOwner())
    if (localSave) {
      return true
    }
  }
  return false
}
