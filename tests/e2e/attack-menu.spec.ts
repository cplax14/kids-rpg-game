import { test, expect, type Page } from '@playwright/test'
import {
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  expectAllReadable,
  pickedFromBattleList,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: the battle attack menu shows every attack and Back fully on screen, each can be
 * clicked, and the menu closes while a monster uses an attack on itself.
 * Source: a bug where the fifth and sixth attack and Back ran off the bottom of the screen.
 */

type Fighter =
  | { readonly speciesId: string; readonly level: number }
  | { readonly heroLevel: number }

const SIX_ATTACK_MONSTER: Fighter = { speciesId: 'chimeradrake', level: 20 }

/** Starts a fight that outlasts every attack, and answers the attacks the fighter knows. */
async function startFight(page: Page, fighter: Fighter): Promise<{ id: string; name: string }[]> {
  await startNewGame(page)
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
  // These fights play in real time, drawn without a graphics card.
  test.slow()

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
})
