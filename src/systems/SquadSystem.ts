import type {
  MonsterInstance,
  BattleCombatant,
  CharacterStats,
} from '../models/types'
import { MAX_SQUAD_SIZE } from '../config'
import {
  BOND_PER_BATTLE,
  BOND_PER_WIN,
  BOND_STAT_BONUS_MAX,
  BOND_MAX,
} from '../models/constants'
import { clamp } from '../utils/math'
import { setMonsterInSquad, increaseBondLevel, getSpecies } from './MonsterSystem'
import { generateId } from '../utils/id'
import { applyGearStats } from './MonsterGearSystem'

// ── Squad Queries ──

export function isSquadFull(squad: ReadonlyArray<MonsterInstance>): boolean {
  return squad.length >= MAX_SQUAD_SIZE
}

export function getSquadCount(squad: ReadonlyArray<MonsterInstance>): number {
  return squad.length
}

export function findSquadMonster(
  squad: ReadonlyArray<MonsterInstance>,
  instanceId: string,
): MonsterInstance | undefined {
  return squad.find((m) => m.instanceId === instanceId)
}

// ── Squad Mutations (Immutable) ──

export function addToSquad(
  squad: ReadonlyArray<MonsterInstance>,
  monster: MonsterInstance,
): ReadonlyArray<MonsterInstance> | null {
  if (isSquadFull(squad)) {
    return null
  }

  const updatedMonster = setMonsterInSquad(monster, true)
  return [...squad, updatedMonster]
}

export function removeFromSquad(
  squad: ReadonlyArray<MonsterInstance>,
  instanceId: string,
): ReadonlyArray<MonsterInstance> {
  return squad
    .filter((m) => m.instanceId !== instanceId)
    .map((m) => setMonsterInSquad(m, true)) // Keep remaining monsters in squad
}

export function swapSquadPositions(
  squad: ReadonlyArray<MonsterInstance>,
  indexA: number,
  indexB: number,
): ReadonlyArray<MonsterInstance> {
  if (
    indexA < 0 ||
    indexA >= squad.length ||
    indexB < 0 ||
    indexB >= squad.length ||
    indexA === indexB
  ) {
    return squad
  }

  const result = [...squad]
  const temp = result[indexA]
  result[indexA] = result[indexB]
  result[indexB] = temp
  return result
}

// ── Storage Transfer ──

export function moveToStorage(
  squad: ReadonlyArray<MonsterInstance>,
  storage: ReadonlyArray<MonsterInstance>,
  instanceId: string,
): { squad: ReadonlyArray<MonsterInstance>; storage: ReadonlyArray<MonsterInstance> } | null {
  const monster = squad.find((m) => m.instanceId === instanceId)
  if (!monster) {
    return null
  }

  const updatedMonster = setMonsterInSquad(monster, false)
  const newSquad = squad.filter((m) => m.instanceId !== instanceId)
  const newStorage = [...storage, updatedMonster]

  return { squad: newSquad, storage: newStorage }
}

export function moveToSquad(
  squad: ReadonlyArray<MonsterInstance>,
  storage: ReadonlyArray<MonsterInstance>,
  instanceId: string,
): { squad: ReadonlyArray<MonsterInstance>; storage: ReadonlyArray<MonsterInstance> } | null {
  if (isSquadFull(squad)) {
    return null
  }

  const monster = storage.find((m) => m.instanceId === instanceId)
  if (!monster) {
    return null
  }

  const updatedMonster = setMonsterInSquad(monster, true)
  const newStorage = storage.filter((m) => m.instanceId !== instanceId)
  const newSquad = [...squad, updatedMonster]

  return { squad: newSquad, storage: newStorage }
}

/** Sends a monster to rest, first in the storage. The squad's last monster stays. */
export function sendToRest(
  squad: ReadonlyArray<MonsterInstance>,
  storage: ReadonlyArray<MonsterInstance>,
  instanceId: string,
): { squad: ReadonlyArray<MonsterInstance>; storage: ReadonlyArray<MonsterInstance> } | null {
  const monster = squad.find((m) => m.instanceId === instanceId)
  if (!monster || squad.length <= 1) {
    return null
  }

  return {
    squad: squad.filter((m) => m !== monster),
    storage: [setMonsterInSquad(monster, false), ...storage],
  }
}

/** A squad monster and a resting one change places, each taking the other's. */
export function swapWithStorage(
  squad: ReadonlyArray<MonsterInstance>,
  storage: ReadonlyArray<MonsterInstance>,
  squadId: string,
  storageId: string,
): { squad: ReadonlyArray<MonsterInstance>; storage: ReadonlyArray<MonsterInstance> } | null {
  const leaving = squad.findIndex((m) => m.instanceId === squadId)
  const joining = storage.findIndex((m) => m.instanceId === storageId)
  if (leaving < 0 || joining < 0) {
    return null
  }

  const newSquad = [...squad]
  const newStorage = [...storage]
  newSquad[leaving] = setMonsterInSquad(storage[joining], true)
  newStorage[joining] = setMonsterInSquad(squad[leaving], false)
  return { squad: newSquad, storage: newStorage }
}

// ── Bond System ──

export function applyBondBonus(monster: MonsterInstance): CharacterStats {
  const bondPercent = monster.bondLevel / BOND_MAX
  const bonusMultiplier = 1 + bondPercent * BOND_STAT_BONUS_MAX

  return {
    maxHp: Math.floor(monster.stats.maxHp * bonusMultiplier),
    currentHp: Math.floor(monster.stats.currentHp * bonusMultiplier),
    maxMp: Math.floor(monster.stats.maxMp * bonusMultiplier),
    currentMp: Math.floor(monster.stats.currentMp * bonusMultiplier),
    attack: Math.floor(monster.stats.attack * bonusMultiplier),
    defense: Math.floor(monster.stats.defense * bonusMultiplier),
    magicAttack: Math.floor(monster.stats.magicAttack * bonusMultiplier),
    magicDefense: Math.floor(monster.stats.magicDefense * bonusMultiplier),
    speed: Math.floor(monster.stats.speed * bonusMultiplier),
    luck: monster.stats.luck, // Luck doesn't get bond bonus
  }
}

export function applyPostBattleBond(
  squad: ReadonlyArray<MonsterInstance>,
  won: boolean,
): ReadonlyArray<MonsterInstance> {
  const bondAmount = BOND_PER_BATTLE + (won ? BOND_PER_WIN : 0)

  return squad.map((monster) => increaseBondLevel(monster, bondAmount))
}

// ── Combat Integration ──

export function createSquadCombatants(
  squad: ReadonlyArray<MonsterInstance>,
): ReadonlyArray<BattleCombatant> {
  return squad
    .filter((monster) => monster.stats.currentHp > 0)
    .map((monster) => {
      const species = getSpecies(monster.speciesId)
      // Apply bond bonus first, then gear stats
      const bondedStats = applyBondBonus(monster)
      const finalStats = applyGearStats(bondedStats, monster.equippedGear)

      return {
        combatantId: `squad-${monster.instanceId}`,
        name: monster.nickname ?? species?.name ?? 'Monster',
        isPlayer: true,
        isMonster: true,
        speciesId: monster.speciesId,
        stats: finalStats,
        abilities: monster.learnedAbilities,
        statusEffects: [],
        cooldowns: [],
        capturable: false, // Player's monsters cannot be captured
      }
    })
}

export function createCombatantFromMonster(
  monster: MonsterInstance,
  useBondBonus: boolean = true,
): BattleCombatant {
  const species = getSpecies(monster.speciesId)
  // Apply bond bonus first, then gear stats
  const baseStats = useBondBonus ? applyBondBonus(monster) : monster.stats
  const finalStats = applyGearStats(baseStats, monster.equippedGear)

  return {
    combatantId: `squad-${monster.instanceId}`,
    name: monster.nickname ?? species?.name ?? 'Monster',
    isPlayer: true,
    isMonster: true,
    stats: finalStats,
    abilities: monster.learnedAbilities,
    statusEffects: [],
    cooldowns: [],
    capturable: false,
  }
}

// ── Nickname ──

export function setMonsterNickname(
  squad: ReadonlyArray<MonsterInstance>,
  instanceId: string,
  nickname: string | null,
): ReadonlyArray<MonsterInstance> {
  return squad.map((m) =>
    m.instanceId === instanceId
      ? { ...m, nickname }
      : m
  )
}

export function setStorageMonsterNickname(
  storage: ReadonlyArray<MonsterInstance>,
  instanceId: string,
  nickname: string | null,
): ReadonlyArray<MonsterInstance> {
  return storage.map((m) =>
    m.instanceId === instanceId
      ? { ...m, nickname }
      : m
  )
}

// ── Update Monster in Squad (after battle healing, etc.) ──

export function updateSquadMonster(
  squad: ReadonlyArray<MonsterInstance>,
  updatedMonster: MonsterInstance,
): ReadonlyArray<MonsterInstance> {
  return squad.map((m) =>
    m.instanceId === updatedMonster.instanceId ? updatedMonster : m
  )
}

// ── Get alive monsters ──

export function getAliveSquadMonsters(
  squad: ReadonlyArray<MonsterInstance>,
): ReadonlyArray<MonsterInstance> {
  return squad.filter((m) => m.stats.currentHp > 0)
}
