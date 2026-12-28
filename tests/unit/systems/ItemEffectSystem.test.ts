import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { createNewPlayer } from '../../../src/systems/CharacterSystem'
import {
  describeItemEffect,
  useItemOnCombatant,
  useItemOnPlayer,
} from '../../../src/systems/ItemEffectSystem'
import type {
  Item,
  BattleCombatant,
  PlayerCharacter,
  CharacterStats,
  ActiveStatusEffect,
} from '../../../src/models/types'

// Intent: items heal, cure and boost in battle and heal the hero in the menu.
// Source: the item phase of docs/PLAN.md.
// Intent: an item's details name what it restores, and an item that would do nothing in the menu says
// why and is kept.
// Source: a bug where every potion read +0 HP, battle items did nothing without a word, and a potion
// at full HP was spent for nothing.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const ITEMS: Item[] = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../public/assets/data/items.json'), 'utf8'),
)

// ── Helpers ──

const item = (itemId: string): Item => ITEMS.find((entry) => entry.itemId === itemId)!

/** A new hero, who has 120 HP and 40 MP at most. */
function makePlayer(stats?: Partial<CharacterStats>): PlayerCharacter {
  const player = createNewPlayer('Hero')
  return { ...player, stats: { ...player.stats, ...stats } }
}

function makeCombatant(overrides?: Partial<BattleCombatant>): BattleCombatant {
  return {
    combatantId: 'combatant-1',
    name: 'Hero',
    isPlayer: true,
    isMonster: false,
    stats: makePlayer().stats,
    abilities: [],
    statusEffects: [],
    capturable: false,
    ...overrides,
  }
}

// ── useItemOnCombatant ──

describe('useItemOnCombatant', () => {
  describe('no effect', () => {
    it('should return failure when item has no useEffect', () => {
      const target = makeCombatant()

      const { combatant, result } = useItemOnCombatant(item('monster-treat'), target)

      expect(result.success).toBe(false)
      expect(result.message).toBe('Monster Treat has no effect.')
      expect(combatant).toBe(target)
    })

    it('should return failure for an unknown effect type', () => {
      const { result } = useItemOnCombatant(item('capture-capsule'), makeCombatant())

      expect(result.success).toBe(false)
      expect(result.message).toContain('cannot be used in battle')
    })
  })

  describe('heal_hp', () => {
    it('should heal the combatant HP up to max', () => {
      const target = makeCombatant({ stats: makePlayer({ currentHp: 60 }).stats })

      const { combatant, result } = useItemOnCombatant(item('potion-small'), target)

      expect(result.success).toBe(true)
      expect(result.healAmount).toBe(30)
      expect(combatant.stats.currentHp).toBe(90)
      expect(result.message).toBe('Hero recovered 30 HP!')
    })

    it('should cap healing at maxHp', () => {
      const target = makeCombatant({ stats: makePlayer({ currentHp: 100 }).stats })

      const { combatant, result } = useItemOnCombatant(item('potion-small'), target)

      expect(combatant.stats.currentHp).toBe(120)
      expect(result.healAmount).toBe(20)
    })

    it('should not mutate the original combatant', () => {
      const target = makeCombatant({ stats: makePlayer({ currentHp: 50 }).stats })

      const { combatant } = useItemOnCombatant(item('potion-small'), target)

      expect(target.stats.currentHp).toBe(50)
      expect(combatant.stats.currentHp).toBe(80)
    })
  })

  describe('heal_mp', () => {
    it('should heal the combatant MP up to max', () => {
      const target = makeCombatant({ stats: makePlayer({ currentMp: 10 }).stats })

      const { combatant, result } = useItemOnCombatant(item('ether-small'), target)

      expect(result.success).toBe(true)
      expect(result.healAmount).toBe(15)
      expect(combatant.stats.currentMp).toBe(25)
    })

    it('should cap MP healing at maxMp', () => {
      const target = makeCombatant({ stats: makePlayer({ currentMp: 30 }).stats })

      const { combatant, result } = useItemOnCombatant(item('ether-small'), target)

      expect(combatant.stats.currentMp).toBe(40)
      expect(result.healAmount).toBe(10)
    })
  })

  describe('cure_status', () => {
    const poisonEffect: ActiveStatusEffect = {
      effect: { id: 'poison', name: 'Poison', type: 'poison', duration: 3, magnitude: 5 },
      turnsRemaining: 3,
      appliedBy: 'enemy-1',
    }

    const sleepEffect: ActiveStatusEffect = {
      effect: { id: 'sleep', name: 'Sleep', type: 'sleep', duration: 2, magnitude: 0 },
      turnsRemaining: 2,
      appliedBy: 'enemy-1',
    }

    it('should return failure when combatant has no status effects', () => {
      const { result } = useItemOnCombatant(item('antidote'), makeCombatant({ statusEffects: [] }))

      expect(result.success).toBe(false)
      expect(result.message).toContain('no status effects to cure')
    })

    it('should cure poison specifically with magnitude 0', () => {
      const target = makeCombatant({ statusEffects: [poisonEffect, sleepEffect] })

      const { combatant, result } = useItemOnCombatant(item('antidote'), target)

      expect(result.success).toBe(true)
      expect(result.statusCured).toBe('Poison')
      expect(combatant.statusEffects).toHaveLength(1)
      expect(combatant.statusEffects[0].effect.type).toBe('sleep')
    })

    it('should cure sleep specifically with magnitude 1', () => {
      const target = makeCombatant({ statusEffects: [poisonEffect, sleepEffect] })

      const { combatant, result } = useItemOnCombatant(item('wake-herb'), target)

      expect(result.success).toBe(true)
      expect(result.statusCured).toBe('Sleep')
      expect(combatant.statusEffects).toHaveLength(1)
      expect(combatant.statusEffects[0].effect.type).toBe('poison')
    })

    it('should cure all status effects with magnitude >= 99', () => {
      const target = makeCombatant({ statusEffects: [poisonEffect, sleepEffect] })

      const { combatant, result } = useItemOnCombatant(item('remedy'), target)

      expect(result.success).toBe(true)
      expect(result.statusCured).toBe('all status effects')
      expect(combatant.statusEffects).toHaveLength(0)
    })
  })

  describe('buff', () => {
    it('should apply attack_up buff by default', () => {
      const { combatant, result } = useItemOnCombatant(item('power-seed'), makeCombatant())

      expect(result.success).toBe(true)
      expect(result.buffApplied).toBe('Attack Up')
      expect(combatant.statusEffects).toHaveLength(1)
      expect(combatant.statusEffects[0].effect.type).toBe('attack_up')
      expect(combatant.statusEffects[0].turnsRemaining).toBe(5)
    })

    it('should apply defense_up buff for shield/defense items', () => {
      const { combatant, result } = useItemOnCombatant(item('shield-seed'), makeCombatant())

      expect(result.success).toBe(true)
      expect(result.buffApplied).toBe('Defense Up')
      expect(combatant.statusEffects[0].effect.type).toBe('defense_up')
    })

    it('should apply haste buff for speed/haste items', () => {
      const { combatant, result } = useItemOnCombatant(item('speed-berry'), makeCombatant())

      expect(result.success).toBe(true)
      expect(result.buffApplied).toBe('Haste')
      expect(combatant.statusEffects[0].effect.type).toBe('haste')
    })

    it('should not mutate existing status effects array', () => {
      const target = makeCombatant({ statusEffects: [] })

      const { combatant } = useItemOnCombatant(item('power-seed'), target)

      expect(target.statusEffects).toHaveLength(0)
      expect(combatant.statusEffects).toHaveLength(1)
    })
  })
})

// ── describeItemEffect ──

describe('describeItemEffect', () => {
  it.each([
    ['potion-small', '+30 HP'],
    ['potion-medium', '+80 HP'],
    ['potion-large', '+200 HP'],
    ['potion-full', 'Full HP'],
    ['elixir', '+100 HP'],
    ['ether-small', '+15 MP'],
    ['ether-medium', '+40 MP'],
    ['ether-large', '+80 MP'],
    ['antidote', 'Cures status in battle'],
    ['power-seed', 'Boost in battle'],
  ])('should say what %s does', (itemId, effect) => {
    expect(describeItemEffect(item(itemId).useEffect!)).toBe(effect)
  })
})

// ── useItemOnPlayer ──

describe('useItemOnPlayer', () => {
  describe('no effect', () => {
    it('should return failure when item has no useEffect', () => {
      const player = makePlayer()

      const { player: updatedPlayer, result } = useItemOnPlayer(item('monster-treat'), player)

      expect(result.success).toBe(false)
      expect(result.message).toBe('Monster Treat has no effect.')
      expect(updatedPlayer).toBe(player)
    })
  })

  describe('non-applicable effect', () => {
    it('should return failure for buff effect type outside battle', () => {
      const { result } = useItemOnPlayer(item('power-seed'), makePlayer())

      expect(result.success).toBe(false)
      expect(result.message).toBe('Power Seed works only in battle.')
    })

    it('should return failure for cure_status effect type outside battle', () => {
      const { result } = useItemOnPlayer(item('antidote'), makePlayer())

      expect(result.success).toBe(false)
      expect(result.message).toBe('Antidote works only in battle.')
    })
  })

  describe('heal_hp', () => {
    it('should heal the player HP', () => {
      const { player: updatedPlayer, result } = useItemOnPlayer(
        item('potion-small'),
        makePlayer({ currentHp: 50 }),
      )

      expect(result.success).toBe(true)
      expect(result.healAmount).toBe(30)
      expect(updatedPlayer.stats.currentHp).toBe(80)
      expect(result.message).toBe('Hero recovered 30 HP!')
    })

    it('should cap healing at maxHp', () => {
      const { player: updatedPlayer, result } = useItemOnPlayer(
        item('potion-large'),
        makePlayer({ currentHp: 100 }),
      )

      expect(updatedPlayer.stats.currentHp).toBe(120)
      expect(result.healAmount).toBe(20)
    })

    it('should not mutate the original player', () => {
      const player = makePlayer({ currentHp: 50 })

      const { player: updatedPlayer } = useItemOnPlayer(item('potion-small'), player)

      expect(player.stats.currentHp).toBe(50)
      expect(updatedPlayer.stats.currentHp).toBe(80)
    })

    it('should refuse at full HP, even with MP missing', () => {
      const { result } = useItemOnPlayer(item('potion-small'), makePlayer({ currentMp: 10 }))

      expect(result.success).toBe(false)
      expect(result.message).toBe("Hero's HP is already full.")
    })
  })

  describe('heal_mp', () => {
    it('should heal the player MP', () => {
      const { player: updatedPlayer, result } = useItemOnPlayer(
        item('ether-small'),
        makePlayer({ currentMp: 20 }),
      )

      expect(result.success).toBe(true)
      expect(result.healAmount).toBe(15)
      expect(updatedPlayer.stats.currentMp).toBe(35)
    })

    it('should cap MP healing at maxMp', () => {
      const { player: updatedPlayer, result } = useItemOnPlayer(
        item('ether-large'),
        makePlayer({ currentMp: 35 }),
      )

      expect(updatedPlayer.stats.currentMp).toBe(40)
      expect(result.healAmount).toBe(5)
    })

    it('should refuse at full MP, even with HP missing', () => {
      const { result } = useItemOnPlayer(item('ether-small'), makePlayer({ currentHp: 10 }))

      expect(result.success).toBe(false)
      expect(result.message).toBe("Hero's MP is already full.")
    })
  })
})
