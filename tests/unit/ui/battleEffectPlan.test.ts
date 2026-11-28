import { describe, it, expect } from 'vitest'
import { selectBattleEffect } from '../../../src/ui/animations/battleEffectPlan'
import type { Ability } from '../../../src/models/types'

type AbilityLike = Pick<Ability, 'element' | 'type'>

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

  it('plays Bonk for non-water damaging abilities', () => {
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

  it('shows the super effective pop only on the water spell', () => {
    expect(selectBattleEffect(waterSplash, hit({ isEffective: 'super' }), 50)?.superEffective).toBe(
      true,
    )
    expect(selectBattleEffect(waterSplash, hit({ isEffective: 'weak' }), 50)?.superEffective).toBe(
      false,
    )
    expect(selectBattleEffect(ember, hit({ isEffective: 'super' }), 50)?.superEffective).toBe(false)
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
