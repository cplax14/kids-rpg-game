import { describe, it, expect } from 'vitest'
import {
  FIRST_CAPTURE_ENEMY_MIN_HP,
  getFirstCaptureEnemyMinHp,
  isFirstCapturePending,
} from '../../../src/systems/CaptureSystem'
import type { AchievementStats, MonsterInstance } from '../../../src/models/types'

type SaveSlice = Parameters<typeof isFirstCapturePending>[0]

const EMPTY_STATS: AchievementStats = {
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
}

function makeMonster(instanceId: string): MonsterInstance {
  return { instanceId, speciesId: 'mossbun' } as unknown as MonsterInstance
}

// A new game: only the starter monster, no captures
function newSave(): SaveSlice {
  return { achievementStats: EMPTY_STATS, squad: [makeMonster('starter')], monsterStorage: [] }
}

describe('first-capture safety net', () => {
  it('applies the enemy HP floor for a new save with no captures', () => {
    const save = newSave()
    expect(isFirstCapturePending(save)).toBe(true)
    expect(getFirstCaptureEnemyMinHp(save, false)).toBe(5)
    expect(FIRST_CAPTURE_ENEMY_MIN_HP).toBe(5)
  })

  it('applies for a brand-new save before the starter is granted', () => {
    const save: SaveSlice = { achievementStats: EMPTY_STATS, squad: [], monsterStorage: [] }
    expect(getFirstCaptureEnemyMinHp(save, false)).toBe(5)
  })

  // The condition reads only the save, so a save with captures loaded into a
  // browser with empty tutorial storage (new origin or device) gets no floor.
  it('does not apply for a save with captures, regardless of tutorial storage', () => {
    const save: SaveSlice = {
      ...newSave(),
      achievementStats: { ...EMPTY_STATS, monstersCaptured: 3 },
    }
    expect(isFirstCapturePending(save)).toBe(false)
    expect(getFirstCaptureEnemyMinHp(save, false)).toBeUndefined()
  })

  it('does not apply for an older save with a zero capture stat that owns captured monsters', () => {
    const save: SaveSlice = { ...newSave(), monsterStorage: [makeMonster('caught-1')] }
    expect(isFirstCapturePending(save)).toBe(false)
    expect(getFirstCaptureEnemyMinHp(save, false)).toBeUndefined()
  })

  it('never applies in a boss battle, even before the first capture', () => {
    expect(getFirstCaptureEnemyMinHp(newSave(), true)).toBeUndefined()
  })
})
