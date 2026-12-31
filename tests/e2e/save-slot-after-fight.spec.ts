import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  clickBattleCommand,
  clickText,
  markTutorialComplete,
  QUICK_FIGHT,
  sceneBoxes,
  setFightSpeed,
  waitForPlayerTurn,
  waitForScene,
  withRolls,
} from './game-helpers'

/**
 * Intent: after a fight, won, fled or lost, the game goes on saving to the slot the player loaded.
 * Source: a bug where the map took the first slot after every fight, so the next save went over the
 * save of whoever plays from that slot.
 */

// Starting the game can take over a minute on a busy computer without a graphics card.
test.slow()

type Slots = (string | null)[]

const readSlots = (page: Page): Promise<Slots> =>
  page.evaluate(() => [0, 1, 2].map((slot) => localStorage.getItem(`kids-rpg:save-slot-${slot}`)))

/** Opens the game with Ada's save in slot 1 and Robin's in slot 2, and loads Robin's. */
async function playFromSlotTwo(page: Page): Promise<Slots> {
  const stored = JSON.parse(readFileSync('tests/e2e/fixtures/pre-roaming-save.json', 'utf8'))
  const save = JSON.parse(stored['kids-rpg:save-slot-0'])
  const saves = ['Ada', 'Robin'].map((name) =>
    JSON.stringify({ ...save, player: { ...save.player, name } }),
  )
  await page.addInitScript(
    (saves) =>
      saves.forEach((save, slot) => localStorage.setItem(`kids-rpg:save-slot-${slot}`, save)),
    saves,
  )
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await press(page, 'Continue', 'TitleScene')
  await press(page, 'Robin - Lv.1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  return [...saves, null]
}

async function press(page: Page, label: string, scene: string): Promise<void> {
  await expect
    .poll(async () => (await sceneBoxes(page, scene)).map(({ text }) => text), { timeout: 0 })
    .toContain(label)
  await clickText(page, label, scene)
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

/** Waits for the next save and answers which slots changed. */
async function slotsSavedSince(page: Page, before: Slots): Promise<number[]> {
  const changed = await page.waitForFunction((before) => {
    const now = [0, 1, 2].map((slot) => localStorage.getItem(`kids-rpg:save-slot-${slot}`))
    const slots = [1, 2, 3].filter((slot) => now[slot - 1] !== before[slot - 1])
    return slots.length > 0 && slots
  }, before)
  return (await changed.jsonValue()) as number[]
}

test('the save after a won fight goes to the slot the player loaded', async ({ page }) => {
  const before = await playFromSlotTwo(page)
  await startFight(page)
  await clickBattleCommand(page, 'attack')

  // The game saves by itself as soon as the map is back.
  expect(await slotsSavedSince(page, before)).toEqual([2])
  const saved = JSON.parse((await readSlots(page))[1]!)
  // The save that was loaded has one win.
  expect([saved.player.name, saved.achievementStats.battlesWon]).toEqual(['Robin', 2])
})

test('the save after getting away goes to the slot the player loaded', async ({ page }) => {
  const before = await playFromSlotTwo(page)
  await startFight(page)
  // Robin is faster than a Pebblit, so a roll under a half always gets away. The range is wide because
  // Phaser also names the texts it redraws here at random: rolls near one value give two texts the same
  // name, and removing one stops the game.
  await withRolls(page, [0, 0.5], () => clickBattleCommand(page, 'flee'))
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('Control+KeyS')

  expect(await slotsSavedSince(page, before)).toEqual([2])
})

test('the save after a lost fight goes to the slot the player loaded', async ({ page }) => {
  const before = await playFromSlotTwo(page)
  await startFight(page)
  await clickBattleCommand(page, 'defend')
  await waitForScene(page, 'DefeatRecoveryScene')
  await press(page, 'WAKE UP', 'DefeatRecoveryScene')
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('Control+KeyS')

  expect(await slotsSavedSince(page, before)).toEqual([2])
})
