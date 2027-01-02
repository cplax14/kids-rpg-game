/**
 * Intent: a visit is told as the listed events, with play time counted only while the page shows
 * and the player has pressed or tapped in the last minute.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadQuestData } from '../../../src/systems/QuestSystem'
import { createInitialGameState } from '../../../src/systems/GameStateManager'
import quests from '../../../public/assets/data/quests.json'

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn(), on: vi.fn() } }))

type Sent = [string, Record<string, unknown>]

async function visit() {
  vi.resetModules()
  const tracker = await import('../../../src/analytics/tracker')
  // The registry is per module instance, as the tracker is
  const questSystem = await import('../../../src/systems/QuestSystem')
  questSystem.loadQuestData(quests as never)
  const sent: Sent[] = []
  tracker.sendEventsTo((event, properties) => sent.push([event, properties]))
  tracker.setSceneSource(() => 'WorldScene')
  return { tracker, sent }
}

const named = (sent: Sent[], name: string) => sent.filter(([event]) => event === name)

describe('tracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    loadQuestData(quests as never)
  })
  afterEach(() => vi.useRealTimers())

  it('counts no time before an input, after a minute without one, or while hidden', async () => {
    const { tracker, sent } = await visit()
    const seconds = (count: number, visible: boolean) => {
      for (let i = 0; i < count; i++) {
        tracker.tick(visible)
        vi.advanceTimersByTime(1000)
      }
    }
    seconds(30, true)
    tracker.noteInput()
    seconds(200, true)
    tracker.noteInput()
    seconds(200, false)
    tracker.pause()

    const total = named(sent, 'play_time').reduce(
      (sum, [, { active_seconds }]) => sum + (active_seconds as number),
      0,
    )
    expect(total).toBe(60)
  })

  it('tells a quest accepted, done and turned in, and nothing for a loaded save', async () => {
    const { tracker, sent } = await visit()
    const empty = createInitialGameState('Hero')
    const quest = {
      questId: 'slime-slayer',
      status: 'active' as const,
      objectiveProgress: { 'defeat-slimes': 0 },
      acceptedAt: '',
      completedAt: null,
    }
    const done = {
      ...quest,
      status: 'completed' as const,
      objectiveProgress: { 'defeat-slimes': 5 },
    }

    tracker.gameStarted('continued', { ...empty, activeQuests: [quest] })
    tracker.gameStateChanged({ ...empty, activeQuests: [quest] })
    expect(named(sent, 'quest_step')).toEqual([])

    tracker.gameStarted('new', empty)
    tracker.gameStateChanged({ ...empty, activeQuests: [quest] })
    tracker.gameStateChanged({ ...empty, activeQuests: [done] })
    tracker.gameStateChanged({ ...empty, completedQuestIds: ['slime-slayer'] })

    // A repeat of the finished quest, given up before it is done
    const completedQuestIds = ['slime-slayer']
    tracker.gameStateChanged({ ...empty, completedQuestIds, activeQuests: [quest] })
    tracker.gameStateChanged({ ...empty, completedQuestIds })

    expect(named(sent, 'quest_step').map(([, properties]) => properties)).toEqual([
      { quest: 'slime-slayer', step: 'start', state: 'accepted' },
      { quest: 'slime-slayer', step: 'defeat-slimes', state: 'done' },
      { quest: 'slime-slayer', step: 'turn-in', state: 'turned_in' },
      { quest: 'slime-slayer', step: 'start', state: 'accepted' },
    ])
  })

  it('numbers the tries at a boss, and sends an area once until another is entered', async () => {
    const { tracker, sent } = await visit()
    tracker.gameStarted('new', createInitialGameState('Hero'))
    tracker.areaEntered('sunlit-village', false, 1)
    tracker.areaEntered('sunlit-village', false, 1)
    tracker.fightEnded({ bossId: 'a-boss', areaId: 'cave', outcome: 'lost', level: 3 })
    tracker.fightEnded({ bossId: 'a-boss', areaId: 'cave', outcome: 'won', level: 3 })

    expect(named(sent, 'area_entered')).toEqual([
      ['area_entered', { area: 'sunlit-village', first_time: true, level: 1 }],
    ])
    expect(named(sent, 'fight_ended').map(([, properties]) => properties.try_number)).toEqual([
      1, 2,
    ])
  })

  it('counts only played seconds as time without progress', async () => {
    const { tracker, sent } = await visit()
    tracker.gameStarted('new', createInitialGameState('Hero'))
    tracker.noteInput()
    tracker.tick(true)
    tracker.tick(false)
    vi.advanceTimersByTime(60 * 60 * 1000)
    tracker.noteInput()
    tracker.tick(true)
    tracker.pause()

    expect(named(sent, 'play_paused')[0][1].seconds_since_progress).toBe(2)
  })

  it('never lets a failure in counting reach the game', async () => {
    const { tracker } = await visit()
    tracker.sendEventsTo(() => {
      throw new Error('send failed')
    })

    expect(() => tracker.fightEnded({ areaId: 'cave', outcome: 'won', level: 3 })).not.toThrow()
    expect(() => tracker.errorLogged('SaveSystem: Failed to save game', 'abc1234')).not.toThrow()
  })

  it('names the script and line of an error and never its message', async () => {
    const { tracker, sent } = await visit()
    const error = new TypeError('Bad save at /Robin.js:1:1')
    error.stack = `TypeError: ${error.message}\n    at load (https://host/assets/index-abc.js:10:5)`
    tracker.errorThrown(error, 'abc1234')
    tracker.errorThrown(error, 'abc1234')
    tracker.errorLogged('SaveSystem: Failed to save game', 'abc1234')

    expect(named(sent, '$exception').map(([, properties]) => properties)).toEqual([
      {
        type: 'TypeError',
        file: 'index-abc.js',
        line: 10,
        scene: 'WorldScene',
        area: undefined,
        version: 'abc1234',
      },
      {
        type: 'Error',
        kind: 'save_failed',
        scene: 'WorldScene',
        area: undefined,
        version: 'abc1234',
      },
    ])
  })
})
