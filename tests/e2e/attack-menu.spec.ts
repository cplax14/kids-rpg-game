import { test, expect, type Page } from '@playwright/test'
import {
  battleListRows,
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  clickCanvas,
  contrasts,
  expectAllReadable,
  markTutorialComplete,
  overlaps,
  pickedFromBattleList,
  QUICK_FIGHT,
  sceneBoxes,
  setFightSpeed,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: the battle attack menu shows every attack and Back fully on screen, each can be
 * clicked, and the menu closes while a monster uses an attack on itself. A double click on an attack
 * leaves the choice of a target open.
 * Source: a bug where the fifth and sixth attack and Back ran off the bottom of the screen, and one
 * where the second click of a double click on a bottom attack landed on Cancel.
 *
 * Intent: the number of turns a resting attack has left is easy to read, at 4.5 to 1 or more.
 * Source: a bug where it was white on its orange badge, at 3.3 to 1.
 */

type Fighter =
  | { readonly speciesId: string; readonly level: number }
  | { readonly heroLevel: number }

const isChoosingTarget = async (page: Page): Promise<boolean> =>
  (await sceneBoxes(page, 'BattleScene')).some(({ text }) => text.startsWith('Select target'))

/**
 * Clicks the same place twice. A button can be clicked from the frame after it appears, so the second
 * click waits for that frame and lands on whatever the first one put there.
 */
async function clickTwice(page: Page, x: number, y: number): Promise<void> {
  await clickCanvas(page, x, y)
  await expect.poll(() => isChoosingTarget(page), 'a target is asked for').toBe(true)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  await clickCanvas(page, x, y)
}

const SIX_ATTACK_MONSTER: Fighter = { speciesId: 'chimeradrake', level: 20 }

/** Starts a fight that outlasts every attack, and answers the attacks the fighter knows. */
async function startFight(page: Page, fighter: Fighter): Promise<{ id: string; name: string }[]> {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  const attacks = await page.evaluate((fighter) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { scene, cache } = (window as any).game
    const { CharacterSystem, CombatSystem, MonsterSystem, SquadSystem } = window.__TEST_EXPORTS__!
    const attackData: ReturnType<typeof MonsterSystem.getLearnedAbilitiesAtLevel> =
      cache.json.get('abilities-data')
    const combatant =
      'heroLevel' in fighter
        ? CombatSystem.createCombatantFromPlayer(
            'Hero',
            CharacterSystem.calculateStatsForLevel(fighter.heroLevel),
            CharacterSystem.getPlayerAbilitiesAtLevel(fighter.heroLevel).map(
              (id) => attackData.find((attack) => attack.abilityId === id)!,
            ),
          )
        : SquadSystem.createSquadCombatants([
            MonsterSystem.createMonsterInstance(fighter.speciesId, fighter.level)!,
          ])[0]
    const pebblit = MonsterSystem.getSpecies('pebblit')!
    const lasting = { maxHp: 9999, currentHp: 9999, maxMp: 999, currentMp: 999 }
    scene.getScene('WorldScene').scene.start('BattleScene', {
      playerCombatants: [{ ...combatant, stats: { ...combatant.stats, ...lasting } }],
      enemyCombatants: [
        CombatSystem.createCombatantFromEnemy(
          'Pebblit Lv.1',
          { ...MonsterSystem.calculateMonsterStats(pebblit, 1), ...lasting },
          pebblit.element,
          MonsterSystem.getLearnedAbilitiesAtLevel(pebblit, 1),
          true,
          'pebblit',
        ),
      ],
      enemySpeciesIds: ['pebblit'],
      areaId: 'sunlit-village',
    })
    return combatant.abilities.map(({ abilityId, name }) => ({ id: abilityId, name }))
  }, fighter)
  await waitForScene(page, 'BattleScene')
  await waitForPlayerTurn(page)
  return attacks
}

test.describe('The battle attack menu', () => {
  const fighters: { who: string; fighter: Fighter; attackCount: number }[] = [
    { who: 'a monster with six attacks', fighter: SIX_ATTACK_MONSTER, attackCount: 6 },
    { who: 'a level 20 hero with ten attacks', fighter: { heroLevel: 20 }, attackCount: 10 },
  ]
  for (const { who, fighter, attackCount } of fighters) {
    test(`shows and takes every attack and Back for ${who}`, async ({ page }) => {
      const attacks = await startFight(page, fighter)
      expect(attacks).toHaveLength(attackCount)

      await clickBattleCommand(page, 'ability')
      const texts = await battleListTexts(page)
      expect(texts.map(({ text }) => text)).toEqual(
        expect.arrayContaining([...attacks.map(({ name }) => name), '< Back']),
      )
      expectAllReadable(texts)

      await clickBattleListText(page, '< Back')
      expect(await battleListTexts(page)).toEqual([])

      for (const { id, name } of attacks) {
        await clickBattleCommand(page, 'ability')
        await clickBattleListText(page, name)
        expect(await pickedFromBattleList(page), `the attack picked by clicking ${name}`).toBe(id)
        // Attacks on one target wait for a choice, which Escape gives up. The rest play out.
        await page.keyboard.press('Escape')
        await waitForPlayerTurn(page)
      }
    })
  }

  // These lists reach the bottom of the screen, and the last attack of each asks for a target.
  const doubleClicked: { who: string; fighter: Fighter; attackCount: number }[] = [
    { who: 'a monster with four', fighter: { speciesId: 'flamepup', level: 20 }, attackCount: 4 },
    { who: 'a level 15 hero with eight', fighter: { heroLevel: 15 }, attackCount: 8 },
    { who: 'a level 20 hero with ten', fighter: { heroLevel: 20 }, attackCount: 10 },
  ]
  for (const { who, fighter, attackCount } of doubleClicked) {
    test(`asks for a target after a double click on an attack of ${who}`, async ({ page }) => {
      await startFight(page, fighter)
      await clickBattleCommand(page, 'ability')
      const rows = await battleListRows(page)
      expect(rows).toHaveLength(attackCount)

      const { left, right, top, bottom } = rows[attackCount - 1]
      await clickTwice(page, left + (right - left) * 0.75, (top + bottom) / 2)
      expect(await isChoosingTarget(page), 'still choosing a target').toBe(true)

      // A second click anywhere on any attack is safe while nothing to click lies over its row.
      const clickable = (await sceneBoxes(page, 'BattleScene')).filter(
        ({ text }) => text === 'click area',
      )
      expect(clickable, 'Cancel and the one target').toHaveLength(2)
      expect(rows.filter((row) => clickable.some((area) => overlaps(row, area)))).toEqual([])
    })
  }

  test('closes while a monster uses an attack on itself', async ({ page }) => {
    await startFight(page, SIX_ATTACK_MONSTER)
    await clickBattleCommand(page, 'ability')
    await clickBattleListText(page, 'War Cry')
    await page.waitForFunction(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { hud } = (window as any).game.scene.getScene('BattleScene')
      return hud.messageText.text.includes('used War Cry!')
    })
    expect(await battleListTexts(page)).toEqual([])
  })

  test('shows the turns a resting attack has left in an easy to read number', async ({ page }) => {
    await startFight(page, { speciesId: 'flamepup', level: 20 })
    await setFightSpeed(page, QUICK_FIGHT)
    await clickBattleCommand(page, 'ability')
    await clickBattleListText(page, 'Inferno')
    await expect.poll(() => isChoosingTarget(page), 'a target is asked for').toBe(true)
    await page.keyboard.press('Enter')
    await waitForPlayerTurn(page)

    await clickBattleCommand(page, 'ability')
    // Inferno rests for 4 turns, and the one that just began is the first.
    const turnsLeft = (await battleListTexts(page)).filter(({ text }) => text === '3')
    expect(turnsLeft).toHaveLength(1)
    const [contrast] = await contrasts(page, turnsLeft)
    expect(contrast).toBeGreaterThanOrEqual(4.5)
  })
})
