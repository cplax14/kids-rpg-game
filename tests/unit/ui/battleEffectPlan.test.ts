import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { selectBattleEffect } from '../../../src/ui/animations/battleEffectPlan'
import type { Ability } from '../../../src/models/types'

/**
 * Intent: every attack that does damage plays a look. Bonk, Critical, Knocked Out
 * and Tidal Tiger Splash came with the first battle animations. Fire, leaf and
 * lightning are asked for by name, attack by attack, never by element.
 */

type AbilityLike = Pick<Ability, 'element' | 'type'> & Partial<Pick<Ability, 'animation'>>

const shipped: ReadonlyArray<Ability> = JSON.parse(
  readFileSync('public/assets/data/abilities.json', 'utf8'),
)

const tackle: AbilityLike = { element: 'neutral', type: 'physical' }
const ember: AbilityLike = { element: 'fire', type: 'magical' }
const waterSplash: AbilityLike = { element: 'water', type: 'magical' }
const slowFog: AbilityLike = { element: 'water', type: 'status' }

function hit(
  overrides: Partial<{
    damage: number
    isCritical: boolean
    isEffective: 'super' | 'weak' | 'normal'
  }> = {},
) {
  return { damage: 20, isCritical: false, isEffective: 'normal' as const, ...overrides }
}

describe('selectBattleEffect', () => {
  it('returns null when the action dealt no damage', () => {
    expect(selectBattleEffect(tackle, hit({ damage: 0 }), 50)).toBeNull()
    expect(selectBattleEffect(slowFog, hit({ damage: 0 }), 50)).toBeNull()
  })

  it('plays Bonk for a basic attack', () => {
    expect(selectBattleEffect(null, hit(), 50)).toEqual({
      hit: 'bonk',
      critical: false,
      superEffective: false,
      knockedOut: false,
    })
  })

  it('plays Bonk for non-water damaging abilities that name no look', () => {
    expect(selectBattleEffect(tackle, hit(), 50)?.hit).toBe('bonk')
    expect(selectBattleEffect(ember, hit(), 50)?.hit).toBe('bonk')
  })

  it('plays Tidal Tiger Splash for water damaging abilities', () => {
    expect(selectBattleEffect(waterSplash, hit(), 50)?.hit).toBe('tidal-tiger-splash')
    expect(selectBattleEffect({ element: 'water', type: 'physical' }, hit(), 50)?.hit).toBe(
      'tidal-tiger-splash',
    )
  })

  it('does not treat a non-damaging water ability as a splash', () => {
    expect(selectBattleEffect(slowFog, hit(), 50)?.hit).toBe('bonk')
  })

  it('flags critical hits', () => {
    expect(selectBattleEffect(tackle, hit({ isCritical: true }), 50)).toMatchObject({
      hit: 'bonk',
      critical: true,
    })
    expect(selectBattleEffect(waterSplash, hit({ isCritical: true }), 50)).toMatchObject({
      hit: 'tidal-tiger-splash',
      critical: true,
    })
  })

  it('shows the super effective pop on any look but Bonk', () => {
    expect(selectBattleEffect(waterSplash, hit({ isEffective: 'super' }), 50)?.superEffective).toBe(
      true,
    )
    expect(selectBattleEffect(waterSplash, hit({ isEffective: 'weak' }), 50)?.superEffective).toBe(
      false,
    )
    expect(selectBattleEffect(ember, hit({ isEffective: 'super' }), 50)?.superEffective).toBe(false)
    const namedFire: AbilityLike = { ...ember, animation: 'fire' }
    expect(selectBattleEffect(namedFire, hit({ isEffective: 'super' }), 50)?.superEffective).toBe(
      true,
    )
  })

  it('takes a named look over the element, only for attacks that do damage', () => {
    const named = { element: 'water', type: 'magical', animation: 'lightning' } as const
    expect(selectBattleEffect(named, hit(), 50)?.hit).toBe('lightning')
    expect(selectBattleEffect({ ...named, type: 'status' }, hit(), 50)?.hit).toBe('bonk')
  })

  it('gives the 8 fire, 5 leaf and 8 lightning attacks their look and no others', () => {
    const named: Record<string, string[]> = { fire: [], leaf: [], lightning: [] }
    for (const attack of shipped) {
      const look = selectBattleEffect(attack, hit(), 50)?.hit
      if (look && look !== 'bonk' && look !== 'tidal-tiger-splash') named[look].push(attack.name)
    }
    expect(named.fire.sort()).toEqual([
      'Ember',
      'Fire Wave',
      'Fireball',
      'Flame Burst',
      'Flame Sweep',
      'Inferno',
      'Lava Beam',
      'Lava Crush',
    ])
    expect(named.leaf.sort()).toEqual([
      'Plant',
      'Plant Ball',
      'Tornado',
      'Vine Blast',
      'Vine Whip',
    ])
    expect(named.lightning.sort()).toEqual([
      'Chain Lightning',
      'Energy Beam',
      'Lightning Ball',
      'Lightning Chasm',
      'Lightning Quake',
      'Lightning Sword',
      'Lightning Wave',
      'Lightning X',
    ])
  })

  it('plays Knocked Out when the target reaches 0 HP', () => {
    expect(selectBattleEffect(tackle, hit(), 0)?.knockedOut).toBe(true)
    expect(selectBattleEffect(waterSplash, hit({ isCritical: true }), 0)).toEqual({
      hit: 'tidal-tiger-splash',
      critical: true,
      superEffective: false,
      knockedOut: true,
    })
    expect(selectBattleEffect(tackle, hit(), 1)?.knockedOut).toBe(false)
  })
})
