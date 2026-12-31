/**
 * Which of the map's two quest windows are folded, and what their tabs last had to say.
 */
import { loadFromStorage, saveToStorage } from '../utils/storage'

export type QuestWindow = 'list' | 'steps'

export const QUEST_WINDOWS_STORAGE_KEY = 'quest-windows'

// Kept in memory too: a fold has to outlast a fight where the browser blocks storage
let folded: Readonly<Record<QuestWindow, boolean>> | null = null

function read(): Readonly<Record<QuestWindow, boolean>> {
  if (!folded) {
    const saved = loadFromStorage<Partial<Record<QuestWindow, unknown>>>(QUEST_WINDOWS_STORAGE_KEY)
    folded = { list: saved?.list === true, steps: saved?.steps === true }
  }
  return folded
}

export function isFolded(window: QuestWindow): boolean {
  return read()[window]
}

export function setFolded(window: QuestWindow, value: boolean): void {
  folded = { ...read(), [window]: value }
  saveToStorage(QUEST_WINDOWS_STORAGE_KEY, folded)
}

export function openQuestWindows(): void {
  folded = { list: false, steps: false }
  saveToStorage(QUEST_WINDOWS_STORAGE_KEY, folded)
}

// The map and its windows are built anew after every fight and walk, so what they showed last is
// kept here. Null until a game's first reading, which is no news.
let seenReady: ReadonlySet<string> | null = null
let seenSteps: number | null = null

/** Whether a quest is ready now that was not at the last reading. */
export function isNewReady(readyIds: ReadonlyArray<string>): boolean {
  const isNews = seenReady !== null && readyIds.some((id) => !seenReady!.has(id))
  seenReady = new Set(readyIds)
  return isNews
}

/** Whether more steps are done than at the last reading. */
export function isNewStep(doneCount: number): boolean {
  const isNews = seenSteps !== null && doneCount > seenSteps
  seenSteps = doneCount
  return isNews
}

export function forgetQuestNews(): void {
  seenReady = null
  seenSteps = null
}
