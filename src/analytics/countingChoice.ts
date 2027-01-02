/**
 * A parent's choice to stop counting on this device, made on the For parents page
 * (public/for-parents.html, which writes this same key). It is all that counting stores.
 */
export const COUNTING_OFF_KEY = 'monster-quest-counting-off'

export function isCountingOff(): boolean {
  try {
    return localStorage.getItem(COUNTING_OFF_KEY) === '1'
  } catch {
    // A browser that refuses storage cannot hold the choice, and none was made
    return false
  }
}
