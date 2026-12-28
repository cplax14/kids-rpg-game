import { test, expect, type Page } from '@playwright/test'
import {
  clickBattleCommand,
  QUICK_FIGHT,
  setFightSpeed,
  startFullTeamFight,
  startNewGame,
  waitForPlayerTurn,
  withRolls,
} from './game-helpers'

/**
 * Intent: choosing a text speed changes how fast the game shows its messages, and turning Screen
 * Shake off stops the screen from shaking in battle. A player who never chose sees no change.
 * Source: a bug where the Settings page saved both choices and the game read neither.
 *
 * These tests move the game's clock on by hand, so their times hold on a computer of any speed.
 */

const STEP_MS = 10
/** The game starts and ends each wait on one of its steps. */
const ROUNDING_MS = 3 * STEP_MS

type Settings = { textSpeed?: 'slow' | 'normal' | 'fast'; screenShake?: boolean }

const save = (page: Page, settings: Settings): Promise<unknown> =>
  page.evaluate((settings) => {
    const stored = { musicVolume: 0.7, sfxVolume: 0.8, textSpeed: 'normal', screenShake: true }
    return window.__TEST_EXPORTS__!.Storage.saveToStorage('settings', { ...stored, ...settings })
  }, settings)

/** Opens a sign's message and answers how long its letters take to come. */
const readSign = (page: Page, words: string): Promise<number> =>
  page.evaluate(
    ({ words, STEP_MS }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const dialog = game.scene.getScene('DialogScene')
      game.loop.sleep()
      game.scene.getScene('WorldScene').scene.launch('DialogScene', {
        npcName: 'Sign',
        npcType: 'info',
        messages: [words],
      })
      let took = 0
      do {
        game.headlessStep(performance.now(), STEP_MS)
        took += STEP_MS
      } while (dialog.messageText.text !== words)
      dialog.scene.stop()
      game.loop.wake()
      return took
    },
    { words, STEP_MS },
  )

/** Gives a command and plays it out to the next turn. */
async function playTurn(page: Page, command: 'attack' | 'defend') {
  await waitForPlayerTurn(page)
  await setFightSpeed(page, 0)
  // The lowest rolls make an attack land as a critical hit.
  await withRolls(page, [0, 0.001], () => clickBattleCommand(page, command))
  const turn = await page.evaluate(async (STEP_MS) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const battle = game.scene.getScene('BattleScene')
    const turn = () => `${battle.battle.turnCount} ${battle.currentTurnIndex}`
    const thisTurn = turn()
    game.loop.sleep()
    battle.time.timeScale = 1
    battle.tweens.timeScale = 1
    let took = 0
    let shook = false
    while (turn() === thisTurn) {
      game.headlessStep(performance.now(), STEP_MS)
      took += STEP_MS
      shook ||= battle.cameras.main.shakeEffect.isRunning
      // Phaser moves pictures by the computer's clock, not by the step it is given.
      await new Promise((resolve) => setTimeout(resolve, STEP_MS))
    }
    game.loop.wake()
    return { took, shook, message: battle.hud.messageText.text as string }
  }, STEP_MS)
  await setFightSpeed(page, QUICK_FIGHT)
  return turn
}

// These games are drawn without a graphics card.
test.slow()

test('types a conversation at the saved text speed', async ({ page }) => {
  await startNewGame(page)
  const sign = 'Welcome to Sunlit Village!' // 26 letters
  const times = [await readSign(page, sign)]
  for (const textSpeed of ['slow', 'normal', 'fast'] as const) {
    await save(page, { textSpeed })
    times.push(await readSign(page, sign))
  }

  const expected = [26 * 30, 26 * 60, 26 * 30, 26 * 15]
  times.forEach((took, i) => expect(Math.abs(took - expected[i])).toBeLessThanOrEqual(ROUNDING_MS))
})

test('holds the fight for each message at the saved text speed', async ({ page }) => {
  await startFullTeamFight(page, 1)
  for (const [textSpeed, time] of [
    ['slow', 3000],
    ['normal', 1500],
    ['fast', 750],
  ] as const) {
    await save(page, { textSpeed })
    const { took, message } = await playTurn(page, 'defend')
    expect(message).toContain('is defending!')
    expect(Math.abs(took - time), `${textSpeed} took ${took}`).toBeLessThanOrEqual(ROUNDING_MS)
  }
})

for (const screenShake of [true, false]) {
  const does = screenShake ? 'shakes' : 'keeps still'
  test(`${does} on a critical hit with Screen Shake ${screenShake ? 'on' : 'off'}`, async ({
    page,
  }) => {
    await page.addInitScript((screenShake) => {
      const settings = { musicVolume: 0.7, sfxVolume: 0.8, textSpeed: 'normal', screenShake }
      localStorage.setItem('kids-rpg:settings', JSON.stringify(settings))
    }, screenShake)
    await startFullTeamFight(page, 1)

    const { shook, message } = await playTurn(page, 'attack')
    expect(message).toMatch(/critical/i)
    expect(shook).toBe(screenShake)
  })
}
