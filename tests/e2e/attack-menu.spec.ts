import { test, expect, type Page } from '@playwright/test'
import { clickBattleCommand, clickCanvas, waitForScene } from './game-helpers'

/**
 * Intent: the battle attack menu shows every attack and Back fully on screen, each can be
 * clicked, and the menu closes while a monster uses an attack on itself.
 * Source: a bug where the fifth and sixth attack and Back ran off the bottom of the screen.
 */

interface Box {
  readonly text: string
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

type Fighter =
  | { readonly speciesId: string; readonly level: number }
  | { readonly heroLevel: number }

const SIX_ATTACK_MONSTER: Fighter = { speciesId: 'chimeradrake', level: 20 }

/** Starts a fight that outlasts every attack, and answers the attacks the fighter knows. */
async function startFight(page: Page, fighter: Fighter): Promise<{ id: string; name: string }[]> {
  await page.goto('/')
  // Loading every picture can outlast waitForScene's 15 seconds on a busy machine.
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game?.scene?.isActive('TitleScene') === true,
  )
  await clickCanvas(page, 640, 300) // New Game, which loads the monsters and attacks
  await waitForScene(page, 'WorldScene')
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

async function waitForPlayerTurn(page: Page): Promise<void> {
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game.scene.getScene('BattleScene').phase === 'player_input',
  )
}

/** Every text in the attack menu, or nothing while it is closed. */
async function menuTexts(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const menu = (window as any).game.scene.getScene('BattleScene').hud.elements.abilityMenu
    const parts: Phaser.GameObjects.Text[] = menu?.list ?? []
    return parts
      .filter(({ type }) => type === 'Text')
      .map((part) => {
        const { left, right, top, bottom } = part.getBounds()
        return { text: part.text, left, right, top, bottom }
      })
  })
}

async function clickMenuText(page: Page, label: string): Promise<void> {
  const target = (await menuTexts(page)).find(({ text }) => text === label)
  if (!target) throw new Error(`The attack menu does not show ${label}`)
  await clickCanvas(page, (target.left + target.right) / 2, (target.top + target.bottom) / 2)
}

/** The attack the game took the last click for, once it has acted on one. */
async function pickedAttack(page: Page): Promise<string> {
  const picked = await page.waitForFunction(
    () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const battle = (window as any).game.scene.getScene('BattleScene')
      return battle.phase !== 'player_input' && battle.lastCommandAbilityId
    },
    undefined,
    { timeout: 10000 },
  )
  return (await picked.jsonValue()) as string
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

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
      const texts = await menuTexts(page)
      expect(texts.map(({ text }) => text)).toEqual(
        expect.arrayContaining([...attacks.map(({ name }) => name), '< Back']),
      )
      for (const text of texts) {
        expect(text.left, `${text.text} left edge`).toBeGreaterThanOrEqual(0)
        expect(text.top, `${text.text} top edge`).toBeGreaterThanOrEqual(0)
        expect(text.right, `${text.text} right edge`).toBeLessThanOrEqual(1280)
        expect(text.bottom, `${text.text} bottom edge`).toBeLessThanOrEqual(720)
        expect(
          texts.filter((other) => other !== text && overlaps(text, other)),
          `${text.text} covers nothing else`,
        ).toEqual([])
      }

      await clickMenuText(page, '< Back')
      expect(await menuTexts(page)).toEqual([])

      for (const { id, name } of attacks) {
        await clickBattleCommand(page, 'ability')
        await clickMenuText(page, name)
        expect(await pickedAttack(page), `the attack picked by clicking ${name}`).toBe(id)
        // Attacks on one target wait for a choice, which Escape gives up. The rest play out.
        await page.keyboard.press('Escape')
        await waitForPlayerTurn(page)
      }
    })
  }

  test('closes while a monster uses an attack on itself', async ({ page }) => {
    await startFight(page, SIX_ATTACK_MONSTER)
    await clickBattleCommand(page, 'ability')
    await clickMenuText(page, 'War Cry')
    await page.waitForFunction(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { hud } = (window as any).game.scene.getScene('BattleScene')
      return hud.messageText.text.includes('used War Cry!')
    })
    expect(await menuTexts(page)).toEqual([])
  })
})
