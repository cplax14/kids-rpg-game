import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * Intent: a folded quest window stays folded, also where the browser blocks storage, and stored
 * data that cannot be read leaves both windows open.
 * Source: the accepted plan for folding the map's quest windows.
 */

const stored: Record<string, string> = {}
let isBlocked = false
const storage = {
  getItem: (key: string) => {
    if (isBlocked) throw new Error('SecurityError')
    return stored[key] ?? null
  },
  setItem: (key: string, value: string) => {
    if (isBlocked) throw new Error('SecurityError')
    stored[key] = value
  },
}
vi.stubGlobal('localStorage', storage)

/** The module as a freshly loaded page has it. */
async function freshPage() {
  vi.resetModules()
  return import('../../../src/systems/QuestWindowFolds')
}

beforeEach(() => {
  isBlocked = false
  for (const key of Object.keys(stored)) delete stored[key]
})

describe('a fold', () => {
  it('is still there when the page loads again', async () => {
    ;(await freshPage()).setFolded('list', true)

    const { isFolded } = await freshPage()

    expect(isFolded('list')).toBe(true)
    expect(isFolded('steps')).toBe(false)
  })

  it('lasts while the page does where storage is blocked', async () => {
    isBlocked = true
    const { isFolded, setFolded } = await freshPage()

    setFolded('steps', true)

    expect(isFolded('steps')).toBe(true)
  })

  it.each(['{oops', 'null', '7', '{"list":"yes","steps":1}'])(
    'is not read out of %s',
    async (data) => {
      stored['kids-rpg:quest-windows'] = data

      const { isFolded } = await freshPage()

      expect([isFolded('list'), isFolded('steps')]).toEqual([false, false])
    },
  )
})
