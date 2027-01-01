import { test, expect, type Page } from '@playwright/test'
import {
  clickBattleCommand,
  markTutorialComplete,
  press,
  pressContinue,
  QUICK_FIGHT,
  readSlots,
  sceneBoxes,
  setFightSpeed,
  type Slots,
  slotsSavedSince,
  storeSaves,
  waitForPlayerTurn,
  waitForScene,
  withRolls,
} from './game-helpers'

/**
 * Intent: after a fight, won, fled or lost, the game goes on saving to the slot the player loaded, and
 * its play time goes on from what it was, on the save slots and in the menu.
 * Source: two bugs. The map took the first slot after every fight, so the next save went over the save
 * of whoever plays from that slot. It also counted the play time from 0 again.
 */

const PLAYED_BEFORE = 2 * 60 * 60

/** The slots as they were, and the moments around the start of the loaded game's map. */
interface LoadedGame {
  readonly before: Slots
  readonly pressedAt: number
  readonly onMapAt: number
}

/** Opens the game with Ada's save in slot 1 and Robin's in slot 2, and loads Robin's. */
async function playFromSlotTwo(page: Page): Promise<LoadedGame> {
  const before = await storeSaves(page, ['Ada', 'Robin', null], { playTime: PLAYED_BEFORE })
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await pressContinue(page)
  const pressedAt = Date.now()
  await press(page, 'Robin - Lv.1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  return { before, pressedAt, onMapAt: Date.now() }
}

/** Starts a fight that one turn can win, flee or lose. */
async function startFight(page: Page): Promise<void> {
  await markTutorialComplete(page, 'tutorial-first-battle')
  await page.evaluate(() => {
    const { CharacterSystem, CombatSystem, MonsterSystem } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { scene } = (window as any).game
    const species = MonsterSystem.getSpecies('pebblit')!
    scene.getScene('WorldScene').scene.start('BattleScene', {
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer(
          'Robin',
          { ...CharacterSystem.calculateStatsForLevel(20), currentHp: 1 },
          [],
        ),
      ],
      enemyCombatants: [
        CombatSystem.createCombatantFromEnemy(
          `${species.name} Lv.1`,
          { ...MonsterSystem.calculateMonsterStats(species, 1), currentHp: 1 },
          species.element,
          [],
          true,
          species.speciesId,
        ),
      ],
      enemySpeciesIds: [species.speciesId],
      areaId: 'sunlit-village',
    })
  })
  await waitForScene(page, 'BattleScene')
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
}

/** Checks that Robin's save counts the time played before it was loaded and all the time since. */
async function expectWholePlayTime(page: Page, { pressedAt, onMapAt }: LoadedGame): Promise<void> {
  const { playTime, timestamp } = JSON.parse((await readSlots(page))[1]!)
  const secondsSince = (moment: number) => Math.floor((Date.parse(timestamp) - moment) / 1000)
  expect(playTime).toBeGreaterThanOrEqual(PLAYED_BEFORE + secondsSince(onMapAt))
  expect(playTime).toBeLessThanOrEqual(PLAYED_BEFORE + secondsSince(pressedAt))
}

test('the save after a won fight keeps the loaded slot and its play time', async ({ page }) => {
  const game = await playFromSlotTwo(page)
  await startFight(page)
  await clickBattleCommand(page, 'attack')

  // The game saves by itself as soon as the map is back.
  expect(await slotsSavedSince(page, game.before)).toEqual([2])
  const saved = JSON.parse((await readSlots(page))[1]!)
  // The save that was loaded has one win.
  expect([saved.player.name, saved.achievementStats.battlesWon]).toEqual(['Robin', 2])
  await expectWholePlayTime(page, game)
})

test('the save and the Save page after getting away keep the loaded slot and its play time', async ({
  page,
}) => {
  const game = await playFromSlotTwo(page)
  await startFight(page)
  // Robin is faster than a Pebblit, so a roll under a half always gets away. The range is wide because
  // Phaser also names the texts it redraws here at random: rolls near one value give two texts the same
  // name, and removing one stops the game.
  await withRolls(page, [0, 0.5], () => clickBattleCommand(page, 'flee'))
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('Control+KeyS')

  expect(await slotsSavedSince(page, game.before)).toEqual([2])
  await expectWholePlayTime(page, game)

  await page.keyboard.press('Escape')
  await waitForScene(page, 'MenuScene')
  await press(page, 'Save', 'MenuScene')
  await expect
    .poll(async () => (await sceneBoxes(page, 'MenuScene')).map(({ text }) => text))
    .toContainEqual(expect.stringMatching(/^Play time: 2h \d+m$/))
})

test('the save after a lost fight keeps the loaded slot and its play time', async ({ page }) => {
  const game = await playFromSlotTwo(page)
  await startFight(page)
  await clickBattleCommand(page, 'defend')
  await waitForScene(page, 'DefeatRecoveryScene')
  await press(page, 'WAKE UP', 'DefeatRecoveryScene')
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('Control+KeyS')

  expect(await slotsSavedSince(page, game.before)).toEqual([2])
  await expectWholePlayTime(page, game)
})
