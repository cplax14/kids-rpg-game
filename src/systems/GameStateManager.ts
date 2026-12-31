import type {
  PlayerCharacter,
  Inventory,
  MonsterInstance,
  QuestProgress,
  AchievementProgress,
  AchievementStats,
  GuidanceMilestoneId,
} from '../models/types'
import { createNewPlayer } from './CharacterSystem'
import { MAX_INVENTORY_SLOTS } from '../config'

// ── Game State ──

export interface GameState {
  readonly player: PlayerCharacter
  readonly inventory: Inventory
  readonly squad: ReadonlyArray<MonsterInstance>
  readonly monsterStorage: ReadonlyArray<MonsterInstance>
  readonly discoveredSpecies: ReadonlyArray<string>
  readonly visitedAreas: ReadonlyArray<string>
  readonly currentAreaId: string
  readonly defeatedBosses: ReadonlyArray<string>
  readonly openedChests: ReadonlyArray<string>
  readonly activeQuests: ReadonlyArray<QuestProgress>
  readonly completedQuestIds: ReadonlyArray<string>
  readonly achievements: ReadonlyArray<AchievementProgress>
  readonly achievementStats: AchievementStats
  readonly completedGuidanceMilestones: ReadonlyArray<GuidanceMilestoneId>
}

const REGISTRY_KEY = 'gameState'
const SAVE_SLOT_KEY = 'saveSlot'
const PLAYED_SINCE_KEY = 'playedSince'

// ── Factory ──

export function createInitialGameState(playerName: string): GameState {
  return {
    player: createNewPlayer(playerName),
    inventory: {
      items: [],
      maxSlots: MAX_INVENTORY_SLOTS,
      equipment: [],
    },
    squad: [],
    monsterStorage: [],
    discoveredSpecies: [],
    visitedAreas: ['sunlit-village'],
    currentAreaId: 'sunlit-village',
    defeatedBosses: [],
    openedChests: [],
    activeQuests: [],
    completedQuestIds: [],
    achievements: [],
    achievementStats: {
      battlesWon: 0,
      monstersDefeated: 0,
      monstersCaptured: 0,
      goldEarned: 0,
      questsCompleted: 0,
      bossesDefeated: 0,
      areasVisited: 0,
      speciesDiscovered: 0,
      monstersEvolved: 0,
      highestPlayerLevel: 1,
    },
    completedGuidanceMilestones: [],
  }
}

// ── Registry Access ──

export function getGameState(scene: { registry: { get(key: string): unknown } }): GameState {
  const state = scene.registry.get(REGISTRY_KEY) as GameState | undefined
  if (!state) {
    throw new Error('GameState not initialized. Call setGameState first.')
  }
  return state
}

export function setGameState(
  scene: { registry: { set(key: string, value: unknown): void } },
  state: GameState,
): void {
  scene.registry.set(REGISTRY_KEY, state)
}

export function hasGameState(scene: { registry: { get(key: string): unknown } }): boolean {
  return scene.registry.get(REGISTRY_KEY) !== undefined && scene.registry.get(REGISTRY_KEY) !== null
}

/**
 * The slot the game being played saves to. It is kept here, not handed from scene to scene, because a
 * scene that forgot to hand it on would make the map save over whoever is in the first slot.
 */
export function getSaveSlot(scene: { registry: { get(key: string): unknown } }): number {
  return (scene.registry.get(SAVE_SLOT_KEY) as number | undefined) ?? 0
}

export function setSaveSlot(
  scene: { registry: { set(key: string, value: unknown): void } },
  slot: number,
): void {
  scene.registry.set(SAVE_SLOT_KEY, slot)
}

/**
 * Seconds the game being played has been played, up to now. What is kept is the moment a game with
 * that play time would have begun, so the time in a fight or on the rest screen counts too.
 */
export function getPlayTime(scene: { registry: { get(key: string): unknown } }): number {
  const playedSince = scene.registry.get(PLAYED_SINCE_KEY) as number | undefined
  return playedSince === undefined ? 0 : Math.floor((Date.now() - playedSince) / 1000)
}

export function setPlayTime(
  scene: { registry: { set(key: string, value: unknown): void } },
  seconds: number,
): void {
  scene.registry.set(PLAYED_SINCE_KEY, Date.now() - seconds * 1000)
}

// ── Immutable Updaters ──

export function updatePlayer(state: GameState, player: PlayerCharacter): GameState {
  return { ...state, player }
}

export function updateInventory(state: GameState, inventory: Inventory): GameState {
  return { ...state, inventory }
}

export function updateSquad(state: GameState, squad: ReadonlyArray<MonsterInstance>): GameState {
  return { ...state, squad }
}

export function updateMonsterStorage(
  state: GameState,
  monsterStorage: ReadonlyArray<MonsterInstance>,
): GameState {
  return { ...state, monsterStorage }
}

export function updateDiscoveredSpecies(
  state: GameState,
  discoveredSpecies: ReadonlyArray<string>,
): GameState {
  return { ...state, discoveredSpecies }
}

export function updateCurrentArea(state: GameState, areaId: string): GameState {
  return { ...state, currentAreaId: areaId }
}

export function addDefeatedBoss(state: GameState, bossId: string): GameState {
  if (state.defeatedBosses.includes(bossId)) {
    return state
  }
  return { ...state, defeatedBosses: [...state.defeatedBosses, bossId] }
}

export function addOpenedChest(state: GameState, chestId: string): GameState {
  if (state.openedChests.includes(chestId)) {
    return state
  }
  return { ...state, openedChests: [...state.openedChests, chestId] }
}

export function updateActiveQuests(
  state: GameState,
  activeQuests: ReadonlyArray<QuestProgress>,
): GameState {
  return { ...state, activeQuests }
}

export function updateCompletedQuests(
  state: GameState,
  completedQuestIds: ReadonlyArray<string>,
): GameState {
  return { ...state, completedQuestIds }
}

export function updateAchievements(
  state: GameState,
  achievements: ReadonlyArray<AchievementProgress>,
): GameState {
  return { ...state, achievements }
}

export function updateAchievementStats(
  state: GameState,
  achievementStats: AchievementStats,
): GameState {
  return { ...state, achievementStats }
}

export function addVisitedArea(state: GameState, areaId: string): GameState {
  if (state.visitedAreas.includes(areaId)) {
    return state
  }
  return { ...state, visitedAreas: [...state.visitedAreas, areaId] }
}

export function addCompletedGuidanceMilestone(
  state: GameState,
  milestoneId: GuidanceMilestoneId,
): GameState {
  if (state.completedGuidanceMilestones.includes(milestoneId)) {
    return state
  }
  return {
    ...state,
    completedGuidanceMilestones: [...state.completedGuidanceMilestones, milestoneId],
  }
}
