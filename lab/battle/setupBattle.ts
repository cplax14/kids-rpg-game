import type { BattleSceneData } from '../../src/scenes/BattleScene'
import { createCombatantFromEnemy, createCombatantFromPlayer } from '../../src/systems/CombatSystem'
import { createInitialGameState, type GameState } from '../../src/systems/GameStateManager'
import { calculateMonsterStats, getLearnedAbilitiesAtLevel } from '../../src/systems/MonsterSystem'
import type { Ability, Item, MonsterSpecies } from '../../src/models/types'

/**
 * Turns two monsters into the data BattleScene expects. The game state made here
 * is a throwaway: it lives only in the fight's own Phaser registry, and nothing
 * in the lab ever hands it to the save, cloud, quest or achievement systems.
 */

export interface Fighter {
  readonly species: MonsterSpecies
  /** Attacks to use as they are. Game monsters leave this out and use their own. */
  readonly attacks?: ReadonlyArray<Ability>
  /** Picture for monsters the game has no sprite for. */
  readonly image?: HTMLImageElement
}

const PRACTICE_ITEMS: Readonly<Record<string, number>> = {
  'potion-small': 3,
  'ether-small': 3,
  'capture-capsule': 5,
  'power-up-fire': 3,
  'power-up-lightning': 3,
  'power-up-plant': 3,
  'power-up-speed': 3,
  'power-up-strength': 3,
  'power-up-size': 3,
  'power-up-copy': 3,
}

export function createPracticeState(items: ReadonlyArray<Item>): GameState {
  const state = createInitialGameState('Monster Lab')
  return {
    ...state,
    inventory: {
      ...state.inventory,
      items: items
        .filter((item) => item.itemId in PRACTICE_ITEMS)
        .map((item) => ({ item, quantity: PRACTICE_ITEMS[item.itemId] })),
    },
    // The game protects enemies and guarantees the catch until a save's first
    // capture. A practice fight should follow the normal rules instead.
    achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
  }
}

export const LAB_TEXTURES = { hero: 'lab-hero', opponent: 'lab-opponent' } as const

export function createLabBattle(
  hero: Fighter,
  opponent: Fighter,
  level: number,
  onBattleExit: BattleSceneData['onBattleExit'],
): BattleSceneData {
  const attacksOf = ({ species, attacks }: Fighter) =>
    attacks ?? getLearnedAbilitiesAtLevel(species, level)

  return {
    playerCombatants: [
      createCombatantFromPlayer(
        hero.species.name,
        calculateMonsterStats(hero.species, level),
        attacksOf(hero),
        hero.species.speciesId,
      ),
    ],
    enemyCombatants: [
      createCombatantFromEnemy(
        // BattleScene reads the level back out of the name when one is captured.
        `${opponent.species.name} Lv.${level}`,
        calculateMonsterStats(opponent.species, level),
        opponent.species.element,
        attacksOf(opponent),
        true,
        opponent.species.speciesId,
      ),
    ],
    enemySpeciesIds: [opponent.species.speciesId],
    areaId: 'whispering-forest',
    battleSpriteKeys: {
      ...(opponent.image ? { [opponent.species.speciesId]: LAB_TEXTURES.opponent } : {}),
      ...(hero.image ? { [hero.species.speciesId]: LAB_TEXTURES.hero } : {}),
    },
    onBattleExit,
  }
}
