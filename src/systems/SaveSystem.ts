import type { SaveGame, GameSettings, MonsterInstance } from '../models/types'
import { SaveGameSchema } from '../models/schemas'
import { saveToStorage, loadFromStorage, removeFromStorage } from '../utils/storage'
import { generateSaveId } from '../utils/id'
import { addCompletedGuidanceMilestone, getGameState, type GameState } from './GameStateManager'
import { loadSettings } from './SettingsManager'
import { createInitialAchievementStats } from './AchievementSystem'
import { getUser } from './AuthSystem'
import { logger } from '../utils/logger'
import { SAVE_SLOTS, CLOUD_SAVE_ENABLED } from '../config'

const SAVE_VERSION = '1.0.0'
const EXPORT_MAGIC = 'MQRPG_SAVE'

/** Whose set of slots: that of a signed-in player, by their id, or null for the one used signed out. */
export type SaveOwner = string | null

export const currentOwner = (): SaveOwner => getUser()?.id ?? null

export interface SavePlace {
  readonly slot: number
  readonly owner: SaveOwner
}

let placeOfGame: SavePlace | null = null

/**
 * Where the game being played saves. It is kept here, not handed from scene to scene, because a scene
 * that forgot to hand it on would make the map save over whoever is in the first slot. The owner is kept
 * with the slot, because a sign-in can end or come back during play, and the same slot of the other set
 * is someone else's. Before a game starts, the slots are those of whoever is signed in.
 */
export const getSavePlace = (): SavePlace => placeOfGame ?? { slot: 0, owner: currentOwner() }

/** Says where the game that starts now saves, or with null that none is being played. */
export function setSavePlace(place: SavePlace | null): void {
  placeOfGame = place
}

/** Whether the game being played saves here, and so will save over whatever else gets here. */
export const isBeingPlayed = (slot: number, owner: SaveOwner): boolean =>
  placeOfGame?.slot === slot && placeOfGame.owner === owner

export interface SaveSlotInfo {
  readonly exists: boolean
  readonly playerName?: string
  readonly level?: number
  readonly playTime?: number
  readonly timestamp?: string
  readonly areaId?: string
}

export function createSaveGame(state: GameState, settings: GameSettings, playTime: number): SaveGame {
  return {
    version: SAVE_VERSION,
    timestamp: new Date().toISOString(),
    player: state.player,
    inventory: state.inventory,
    squad: [...state.squad],
    monsterStorage: [...state.monsterStorage],
    discoveredSpecies: [...state.discoveredSpecies],
    visitedAreas: [...state.visitedAreas],
    defeatedBosses: [...state.defeatedBosses],
    openedChests: [...state.openedChests],
    currentAreaId: state.currentAreaId,
    questFlags: {},
    playTime,
    settings,
    activeQuests: [...state.activeQuests],
    completedQuestIds: [...state.completedQuestIds],
    achievements: [...state.achievements],
    achievementStats: state.achievementStats,
    completedGuidanceMilestones: [...state.completedGuidanceMilestones],
  }
}

export function loadSaveGame(slot: number, owner: SaveOwner): SaveGame | null {
  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('SaveSystem: Invalid save slot', { slot })
    return null
  }

  try {
    const key = generateSaveId(slot, owner)
    const saveData = loadFromStorage<SaveGame>(key)

    if (!saveData) {
      return null
    }

    // Validate save data structure
    if (!saveData.version || !saveData.player || !saveData.inventory) {
      logger.warn('SaveSystem: Invalid save data structure', { slot })
      return null
    }

    return saveData
  } catch (error) {
    logger.error('SaveSystem: Failed to load save', { slot, error })
    return null
  }
}

export function saveGame(slot: number, saveGame: SaveGame, owner: SaveOwner): boolean {
  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('SaveSystem: Invalid save slot', { slot })
    return false
  }

  try {
    const key = generateSaveId(slot, owner)
    const result = saveToStorage(key, saveGame)

    if (result) {
      logger.info('SaveSystem: Game saved successfully', { slot })
    }

    return result
  } catch (error) {
    logger.error('SaveSystem: Failed to save game', { slot, error })
    return false
  }
}

export function deleteSave(slot: number, owner: SaveOwner): void {
  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('SaveSystem: Invalid save slot', { slot })
    return
  }

  try {
    const key = generateSaveId(slot, owner)
    removeFromStorage(key)
    logger.info('SaveSystem: Save deleted', { slot })
  } catch (error) {
    logger.error('SaveSystem: Failed to delete save', { slot, error })
  }
}

export function getSaveSlotInfo(slot: number, owner: SaveOwner): SaveSlotInfo {
  if (slot < 0 || slot >= SAVE_SLOTS) {
    return { exists: false }
  }

  try {
    const key = generateSaveId(slot, owner)
    const saveData = loadFromStorage<SaveGame>(key)

    if (!saveData) {
      return { exists: false }
    }

    return {
      exists: true,
      playerName: saveData.player.name,
      level: saveData.player.level,
      playTime: saveData.playTime,
      timestamp: saveData.timestamp,
      areaId: saveData.currentAreaId,
    }
  } catch (error) {
    logger.error('SaveSystem: Failed to get slot info', { slot, error })
    return { exists: false }
  }
}

export function getAllSaveSlotInfo(owner: SaveOwner): ReadonlyArray<SaveSlotInfo> {
  const slots: SaveSlotInfo[] = []

  for (let i = 0; i < SAVE_SLOTS; i++) {
    slots.push(getSaveSlotInfo(i, owner))
  }

  return slots
}

function migrateInventory(inventory: SaveGame['inventory']): SaveGame['inventory'] {
  const migratedItems = inventory.items.map((slot) => {
    const item = slot.item
    // Migrate breeding-charm → stardust-charm
    if (item.itemId === 'breeding-charm') {
      return {
        ...slot,
        item: {
          ...item,
          itemId: 'stardust-charm',
          name: 'Stardust Charm',
          description: 'A glowing charm that reduces the stardust cost of evolution by 20%.',
          category: 'evolution_item' as const,
          iconKey: 'icon-stardust-charm',
          useEffect: item.useEffect
            ? { ...item.useEffect, type: 'evolution_boost' as const }
            : item.useEffect,
        },
      }
    }
    // Migrate category/effect type for other former breeding items
    if ((item.category as string) === 'breeding_item') {
      return {
        ...slot,
        item: {
          ...item,
          category: 'evolution_item' as const,
          useEffect: item.useEffect && (item.useEffect.type as string) === 'breeding_boost'
            ? { ...item.useEffect, type: 'evolution_boost' as const }
            : item.useEffect,
        },
      }
    }
    return slot
  })
  return { ...inventory, items: migratedItems }
}

/** Gives a monster from a save made before monsters could evolve the list of forms it lacks. */
function migrateMonster(monster: MonsterInstance): MonsterInstance {
  return { ...monster, previousForms: monster.previousForms ?? [] }
}

export function gameStateFromSave(save: SaveGame): GameState {
  return {
    player: {
      ...save.player,
      stardust: save.player.stardust ?? 0,
    },
    inventory: migrateInventory(save.inventory),
    squad: save.squad.map(migrateMonster),
    monsterStorage: save.monsterStorage.map(migrateMonster),
    discoveredSpecies: [...save.discoveredSpecies],
    visitedAreas: [...(save.visitedAreas ?? ['sunlit-village'])],
    currentAreaId: save.currentAreaId,
    defeatedBosses: [...save.defeatedBosses],
    openedChests: [...save.openedChests],
    activeQuests: [...(save.activeQuests ?? [])],
    completedQuestIds: [...(save.completedQuestIds ?? [])],
    achievements: [...(save.achievements ?? [])],
    // A save lacks each count that came after it, and adding to a missing one gives no number
    achievementStats: { ...createInitialAchievementStats(), ...save.achievementStats },
    completedGuidanceMilestones: [...(save.completedGuidanceMilestones ?? [])],
  }
}

/** What the map starts with to go on from the save in a place, or null without one. */
export function worldStartFrom(savePlace: SavePlace) {
  const save = loadSaveGame(savePlace.slot, savePlace.owner)
  return (
    save && {
      newGame: false,
      savePlace,
      savedState: gameStateFromSave(save),
      playTime: save.playTime,
      areaId: save.currentAreaId,
    }
  )
}

export function saveCurrentGame(
  scene: Phaser.Scene,
  { slot, owner }: SavePlace,
  playTime: number,
): boolean {
  // The map ticks this step once a save has succeeded, which is too late for that save to hold it
  const state = addCompletedGuidanceMilestone(getGameState(scene), 'save-game')
  return saveGame(slot, createSaveGame(state, loadSettings(), playTime), owner)
}

export function autoSave(scene: Phaser.Scene, playTime: number): boolean {
  const { slot, owner } = getSavePlace()
  try {
    const success = saveCurrentGame(scene, { slot, owner }, playTime)

    // Trigger cloud sync in background if enabled
    if (success && CLOUD_SAVE_ENABLED) {
      triggerCloudSync(slot, owner)
    }

    return success
  } catch (error) {
    logger.error('SaveSystem: Auto-save failed', { slot, error })
    return false
  }
}

// Cloud sync trigger (non-blocking)
function triggerCloudSync(slot: number, owner: SaveOwner): void {
  // Dynamic import to avoid circular dependency
  import('./AuthSystem').then(({ isAuthenticated }) => {
    if (!isAuthenticated()) {
      return
    }

    import('./CloudSaveSystem').then(({ uploadSave }) => {
      uploadSave(slot, owner).catch((error) => {
        logger.warn('SaveSystem: Background cloud sync failed', { slot, error })
      })
    })
  })
}

export function formatPlayTime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  return `${minutes}m ${seconds}s`
}

export function formatTimestamp(timestamp: string): string {
  try {
    const date = new Date(timestamp)
    if (isNaN(date.getTime())) {
      return 'Unknown'
    }
    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return 'Unknown'
  }
}

// ── Save Validation ──

export interface SaveValidationResult {
  readonly valid: boolean
  readonly error?: string
  readonly save?: SaveGame
}

export function validateSaveData(data: unknown): SaveValidationResult {
  try {
    const result = SaveGameSchema.safeParse(data)

    if (!result.success) {
      // Zod v4 uses result.error.issues instead of result.error.errors
      const issues = result.error.issues ?? []
      const firstIssue = issues[0]
      const errorPath = firstIssue?.path?.join('.') ?? 'unknown'
      const errorMessage = firstIssue?.message ?? 'Invalid save data'
      return {
        valid: false,
        error: `Validation failed at ${errorPath}: ${errorMessage}`,
      }
    }

    // Cast through unknown to avoid type overlap issues
    return {
      valid: true,
      save: result.data as unknown as SaveGame,
    }
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Unknown validation error',
    }
  }
}

// ── Export/Import ──

export interface ExportedSave {
  readonly magic: string
  readonly version: string
  readonly exportedAt: string
  readonly data: SaveGame
}

export function exportSaveToJson(slot: number, owner: SaveOwner): string | null {
  const save = loadSaveGame(slot, owner)
  if (!save) {
    logger.warn('SaveSystem: No save found to export', { slot })
    return null
  }

  const exportData: ExportedSave = {
    magic: EXPORT_MAGIC,
    version: SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    data: save,
  }

  return JSON.stringify(exportData, null, 2)
}

export function downloadSave(slot: number, owner: SaveOwner): boolean {
  const json = exportSaveToJson(slot, owner)
  if (!json) {
    return false
  }

  try {
    const save = loadSaveGame(slot, owner)
    const playerName = save?.player.name ?? 'Hero'
    const timestamp = new Date().toISOString().slice(0, 10)
    const filename = `monster-quest-${playerName}-slot${slot + 1}-${timestamp}.json`

    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)

    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    logger.info('SaveSystem: Save exported successfully', { slot, filename })
    return true
  } catch (error) {
    logger.error('SaveSystem: Failed to download save', { slot, error })
    return false
  }
}

export interface ImportResult {
  readonly success: boolean
  readonly error?: string
  readonly save?: SaveGame
}

export function importSaveFromJson(json: string): ImportResult {
  try {
    const parsed = JSON.parse(json)

    // Check if it's an exported save with magic header
    if (parsed.magic === EXPORT_MAGIC && parsed.data) {
      const validation = validateSaveData(parsed.data)
      if (!validation.valid) {
        return { success: false, error: validation.error }
      }
      return { success: true, save: validation.save }
    }

    // Try parsing as raw save data (backwards compatibility)
    const validation = validateSaveData(parsed)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }

    return { success: true, save: validation.save }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { success: false, error: 'Invalid JSON format' }
    }
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown import error',
    }
  }
}

export function importSaveToSlot(
  slot: number,
  importedSave: SaveGame,
  owner: SaveOwner,
): boolean {
  if (slot < 0 || slot >= SAVE_SLOTS) {
    logger.warn('SaveSystem: Invalid slot for import', { slot })
    return false
  }

  // Update timestamp to import time
  const saveWithNewTimestamp: SaveGame = {
    ...importedSave,
    timestamp: new Date().toISOString(),
  }

  const success = saveGame(slot, saveWithNewTimestamp, owner)
  if (success) {
    logger.info('SaveSystem: Save imported successfully', { slot })
  }
  return success
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to read file as text'))
      }
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}
