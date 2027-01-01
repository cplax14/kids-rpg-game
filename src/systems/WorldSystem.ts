import type {
  GameAreaDefinition,
  BossDefinition,
  BattleCombatant,
  AreaEncounterEntry,
} from '../models/types'
import type { GameState } from './GameStateManager'
import { weightedRandom, randomInt } from '../utils/math'
import { getSpecies, calculateMonsterStats, getLearnedAbilitiesAtLevel } from './MonsterSystem'
import { createCombatantFromEnemy } from './CombatSystem'

// ── Registry ──

const areaRegistry: Map<string, GameAreaDefinition> = new Map()
const bossRegistry: Map<string, BossDefinition> = new Map()

export function loadAreaData(areas: ReadonlyArray<GameAreaDefinition>): void {
  areaRegistry.clear()
  for (const area of areas) {
    areaRegistry.set(area.areaId, area)
  }
}

export function loadBossData(bosses: ReadonlyArray<BossDefinition>): void {
  bossRegistry.clear()
  for (const boss of bosses) {
    bossRegistry.set(boss.bossId, boss)
  }
}

export function getArea(areaId: string): GameAreaDefinition | undefined {
  return areaRegistry.get(areaId)
}

export function getBoss(bossId: string): BossDefinition | undefined {
  return bossRegistry.get(bossId)
}

export function getAllAreas(): ReadonlyArray<GameAreaDefinition> {
  return Array.from(areaRegistry.values())
}

export function getAllBosses(): ReadonlyArray<BossDefinition> {
  return Array.from(bossRegistry.values())
}

// ── Encounter Generation ──

export interface AreaEncounterResult {
  readonly combatants: ReadonlyArray<BattleCombatant>
  readonly speciesIds: ReadonlyArray<string>
}

export interface EncounterOptions {
  readonly isFirstBattle?: boolean
}

// Hand-drawn monster species (by the kids!) - guaranteed in first battle
const HAND_DRAWN_SPECIES: ReadonlyArray<string> = [
  'fireimp', 'aquawing', 'madcheeks', 'chimeradrake', 'emberwing',
  'blazecheetah', 'frostfist', 'iceboxer', 'plantosaur', 'miniflame',
  'tidalfang', 'leafblower', 'aquafang',
]

export function generateAreaEncounter(
  areaId: string,
  options?: EncounterOptions,
): AreaEncounterResult | null {
  const area = getArea(areaId)
  if (!area || area.encounters.length === 0) {
    return null
  }

  // Filter out evolution-exclusive species from encounter table
  const wildEncounters = area.encounters.filter((e) => {
    const species = getSpecies(e.speciesId)
    // Include species that are wild or both - exclude evolution-only
    return species && species.obtainableVia !== 'evolution'
  })

  if (wildEncounters.length === 0) {
    return null
  }

  // First battle: guarantee a hand-drawn monster
  // Otherwise filter to all wild encounters as normal
  const encounterPool = options?.isFirstBattle
    ? wildEncounters.filter((e) => HAND_DRAWN_SPECIES.includes(e.speciesId))
    : wildEncounters

  // Fall back to full pool if no hand-drawn monsters in this area
  const finalPool = encounterPool.length > 0 ? encounterPool : wildEncounters

  // First battle always has exactly 1 enemy for a gentler introduction
  // Normal battles have 30% chance of 2 enemies
  const enemyCount = options?.isFirstBattle ? 1 : Math.random() < 0.3 ? 2 : 1
  const enemies: BattleCombatant[] = []
  const speciesIds: string[] = []

  const items = finalPool.map((e) => e)
  const weights = finalPool.map((e) => e.weight)

  for (let i = 0; i < enemyCount; i++) {
    const picked = weightedRandom(items, weights) as AreaEncounterEntry

    const species = getSpecies(picked.speciesId)
    if (!species) continue

    const level = randomInt(picked.minLevel, picked.maxLevel)
    const stats = calculateMonsterStats(species, level)
    const abilities = getLearnedAbilitiesAtLevel(species, level)

    enemies.push(
      createCombatantFromEnemy(
        `${species.name} Lv.${level}`,
        stats,
        species.element,
        abilities,
        true,
        picked.speciesId,
      ),
    )
    speciesIds.push(picked.speciesId)
  }

  return enemies.length > 0 ? { combatants: enemies, speciesIds } : null
}

// ── Boss Encounter ──

export interface BossEncounterResult {
  readonly combatant: BattleCombatant
  readonly boss: BossDefinition
  readonly speciesId: string
}

export function createBossEncounter(bossId: string): BossEncounterResult | null {
  const boss = getBoss(bossId)
  if (!boss) return null

  const species = getSpecies(boss.speciesId)
  if (!species) return null

  const base = calculateMonsterStats(species, boss.level)
  const maxHp = Math.round(base.maxHp * (boss.healthScale ?? 1))
  const stats = { ...base, maxHp, currentHp: maxHp }
  const abilities = getLearnedAbilitiesAtLevel(species, boss.level)

  const combatant = createCombatantFromEnemy(
    `${boss.name} Lv.${boss.level}`,
    stats,
    species.element,
    abilities,
    false, // not capturable
    boss.speciesId,
  )

  return {
    combatant,
    boss,
    speciesId: boss.speciesId,
  }
}

// ── Access Validation ──

export interface AccessResult {
  readonly allowed: boolean
  readonly reason?: string
}

export function canAccessArea(areaId: string, gameState: GameState): AccessResult {
  const area = getArea(areaId)
  if (!area) {
    return { allowed: false, reason: 'Area does not exist.' }
  }

  // Check player level
  if (gameState.player.level < area.recommendedLevel) {
    return {
      allowed: false,
      reason: `Recommended level ${area.recommendedLevel}. You are level ${gameState.player.level}.`,
    }
  }

  // Find the transition zone that leads to this area
  const currentArea = getArea(gameState.currentAreaId)
  if (currentArea) {
    const transition = currentArea.transitions.find((t) => t.targetAreaId === areaId)
    if (transition) {
      // Check level requirement
      if (transition.requiredLevel && gameState.player.level < transition.requiredLevel) {
        return {
          allowed: false,
          reason: `You must be level ${transition.requiredLevel} to enter this area.`,
        }
      }

      // Check boss requirement
      if (transition.requiredBossDefeated) {
        if (!gameState.defeatedBosses.includes(transition.requiredBossDefeated)) {
          const boss = getBoss(transition.requiredBossDefeated)
          const bossName = boss?.name ?? 'the guardian'
          return {
            allowed: false,
            reason: `You must defeat ${bossName} to access this area.`,
          }
        }
      }
    }
  }

  return { allowed: true }
}

export function isBossDefeated(bossId: string, gameState: GameState): boolean {
  return gameState.defeatedBosses.includes(bossId)
}

export function isChestOpened(chestId: string, gameState: GameState): boolean {
  return gameState.openedChests.includes(chestId)
}

/** The areas where the hero has beaten a boss or opened a chest, so must have been. */
export function getProvenAreas(gameState: GameState): ReadonlyArray<string> {
  return getAllAreas()
    .filter(
      (area) =>
        area.bossIds.some((bossId) => isBossDefeated(bossId, gameState)) ||
        area.interactables.some(({ objectId }) => isChestOpened(objectId, gameState)),
    )
    .map((area) => area.areaId)
}

// ── Area Bosses ──

export function getAreaBosses(areaId: string): ReadonlyArray<BossDefinition> {
  const area = getArea(areaId)
  if (!area) return []

  return area.bossIds
    .map((id) => getBoss(id))
    .filter((boss): boss is BossDefinition => boss !== undefined)
}

export function getUndefeatedBosses(
  areaId: string,
  gameState: GameState,
): ReadonlyArray<BossDefinition> {
  const bosses = getAreaBosses(areaId)
  return bosses.filter((boss) => !isBossDefeated(boss.bossId, gameState))
}
