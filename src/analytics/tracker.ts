/**
 * What happens in one visit, as the listed events. Nothing here knows who plays or talks to
 * PostHog: events go to whatever send was given, and nowhere until one is.
 */
import { ERROR_KINDS, has, OTHER_ERROR_KIND } from './allowList'
import type { GameState } from '../systems/GameStateManager'
import { getQuest } from '../systems/QuestSystem'

export type Send = (event: string, properties: Record<string, unknown>) => void

/** A key, tap or click counts as playing for this long. */
const ACTIVE_FOR_MS = 60_000
const PLAY_TIME_EVERY_SECONDS = 60
const MAX_ERRORS_PER_VISIT = 20

interface Place {
  readonly scene: string
  readonly area?: string
}

let send: Send | null = null
let currentScene: () => string = () => 'BootScene'
/** Events from before PostHog has loaded, held for it. Null once nobody will ever take them. */
let waiting: Array<[string, Record<string, unknown>]> | null = []

let lastInput = -Infinity
let activeSeconds = 0
/** Seconds actively played since the player last got further. */
let sinceProgress = 0
let area: string | undefined
let state: GameState | null = null
let newGameArea = false
const bossTries = new Map<string, number>()
const errorsSent = new Set<string>()

function emit(event: string, properties: Record<string, unknown>): void {
  if (send) send(event, properties)
  else if (waiting && waiting.length < 200) waiting.push([event, properties])
}

/** Where events go from now on. Null drops them, the held ones too. */
export function sendEventsTo(target: Send | null): void {
  send = target
  const held = waiting ?? []
  waiting = null
  if (target) held.forEach(([event, properties]) => target(event, properties))
}

export function setSceneSource(source: () => string): void {
  currentScene = source
}

function place(): Place {
  const scene = currentScene()
  // The title screen is in no area, even after a game was played
  return { scene, area: scene === 'TitleScene' ? undefined : area }
}

/** The game calls in from a fight's rewards and from saving: a failure in counting stays here. */
function safely<A extends unknown[]>(count: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    try {
      count(...args)
    } catch {
      // Only this one count is lost
    }
  }
}

// ── Play time ──

export function noteInput(): void {
  lastInput = Date.now()
}

/** Called once a second. A hidden page and one left alone add nothing. */
export function tick(visible: boolean): void {
  if (!visible || Date.now() - lastInput >= ACTIVE_FOR_MS) return
  activeSeconds++
  sinceProgress++
  if (activeSeconds >= PLAY_TIME_EVERY_SECONDS) sendPlayTime()
}

function sendPlayTime(): void {
  if (activeSeconds === 0) return
  emit('play_time', { active_seconds: activeSeconds, ...place() })
  activeSeconds = 0
}

/** The tab is hidden or closing. The last of these in a visit is where the player left. */
export const pause = safely(() => {
  sendPlayTime()
  const open = openQuestStep()
  emit('play_paused', {
    ...place(),
    ...open,
    seconds_since_progress: sinceProgress,
  })
})

// ── The game ──

/** A save or a new game is about to be set up: what it sets is not something the player just did. */
export const gameLoading = safely(() => {
  state = null
})

export const gameStarted = safely((kind: 'new' | 'continued', started: GameState) => {
  state = started
  area = undefined
  newGameArea = kind === 'new'
  sinceProgress = 0
  emit('game_started', { kind, level: started.player.level })
})

/** Told each time a map is built, which is also after every fight. Only a new area is sent. */
export const areaEntered = safely((areaId: string, firstTime: boolean, level: number) => {
  if (areaId === area) return
  area = areaId
  const first = firstTime || newGameArea
  newGameArea = false
  if (first) sinceProgress = 0
  emit('area_entered', { area: areaId, first_time: first, level })
})

export const fightEnded = safely(
  (fight: {
    readonly bossId?: string
    readonly areaId: string
    readonly outcome: 'won' | 'lost' | 'fled'
    readonly level: number
  }) => {
    const { bossId, areaId, outcome, level } = fight
    let boss: Record<string, unknown> = { fight: 'ordinary' }
    if (bossId) {
      const tries = (bossTries.get(bossId) ?? 0) + 1
      bossTries.set(bossId, tries)
      boss = { fight: 'boss', boss_id: bossId, try_number: tries }
      if (outcome === 'won') sinceProgress = 0
    }
    emit('fight_ended', { ...boss, area: areaId, outcome, level })
  },
)

function questStep(
  quest: string,
  step: string,
  stepState: 'accepted' | 'done' | 'turned_in',
): void {
  sinceProgress = 0
  emit('quest_step', { quest, step, state: stepState })
}

/** Finds the quest steps and level ups between the game as it was and as it is now. */
export const gameStateChanged = safely((next: GameState) => {
  const previous = state
  if (!previous) return
  state = next

  if (next.player.level > previous.player.level) sinceProgress = 0

  for (const progress of next.activeQuests) {
    const before = previous.activeQuests.find((quest) => quest.questId === progress.questId)
    if (!before) questStep(progress.questId, 'start', 'accepted')

    for (const objective of getQuest(progress.questId)?.objectives ?? []) {
      const done = (of: typeof progress | undefined): boolean =>
        (of?.objectiveProgress[objective.objectiveId] ?? 0) >= objective.requiredCount
      if (done(progress) && !done(before)) {
        questStep(progress.questId, objective.objectiveId, 'done')
      }
    }
  }

  for (const quest of previous.activeQuests) {
    // Giving up a quest finished once before leaves its id among the completed ones
    const finished = quest.status === 'completed'
    const stillActive = next.activeQuests.some((other) => other.questId === quest.questId)
    if (!stillActive && finished && next.completedQuestIds.includes(quest.questId)) {
      questStep(quest.questId, 'turn-in', 'turned_in')
    }
  }
})

function openQuestStep(): { quest?: string; step?: string } {
  const progress = state?.activeQuests[0]
  if (!progress) return {}
  const objective = getQuest(progress.questId)?.objectives.find(
    (each) => (progress.objectiveProgress[each.objectiveId] ?? 0) < each.requiredCount,
  )
  return { quest: progress.questId, step: objective?.objectiveId ?? 'turn-in' }
}

// ── What breaks ──

function errorEvent(properties: Record<string, unknown>, version: string): void {
  const event = { ...properties, ...place(), version }
  // An error thrown every frame would fill the month's allowance
  const seen = JSON.stringify([properties, event.scene])
  if (errorsSent.has(seen) || errorsSent.size >= MAX_ERRORS_PER_VISIT) return
  errorsSent.add(seen)
  emit('$exception', event)
}

/** The script and line an error was thrown at. Its message, which the stack opens with, is cut off. */
function thrownAt(error: Error): { file?: string; line?: number } {
  const stack = (error.stack ?? '').replace(String(error.message), '')
  for (const frame of stack.split('\n')) {
    if (!/^\s*at |@/.test(frame)) continue
    const found = /\/([A-Za-z0-9_.-]+\.(?:js|ts))(?:\?[^:]*)?:(\d+):\d+/.exec(frame)
    if (found) return { file: found[1], line: Number(found[2]) }
  }
  return {}
}

export const errorThrown = safely((error: unknown, version: string) => {
  if (error instanceof Error) {
    errorEvent({ type: error.name, ...thrownAt(error) }, version)
  } else {
    errorEvent({ type: 'UnhandledRejection' }, version)
  }
})

/** For logger.error: only which known failure it was. */
export const errorLogged = safely((message: string, version: string) => {
  const kind = has(ERROR_KINDS, message) ? ERROR_KINDS[message] : OTHER_ERROR_KIND
  errorEvent({ type: 'Error', kind }, version)
})
