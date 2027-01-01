import { test, expect, type Page } from '@playwright/test'
import type { CharacterStats } from '../../src/models/types'
import {
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  markTutorialComplete,
  meetBoss,
  meetMonster,
  QUICK_FIGHT,
  setFightSpeed,
  startNewGame,
  victoryMessage,
  waitForPlayerTurn,
  withRolls,
} from './game-helpers'

/**
 * Intent: in a fight the hero has the attack, defense, HP and other bonuses of the gear they wear, as
 * the menu's Equipment page lists them, and the special effects that the shop shows for it.
 * Source: a bug where the hero started every fight, with a monster or a boss, as if they wore nothing,
 * and one where no special effect did anything.
 */

/** Starts a new game with a level 15 hero who wears these pieces and has this much MP left. */
async function startWearing(page: Page, pieces: string[], currentMp = 96): Promise<void> {
  await startNewGame(page)
  // The tip for a first battle holds the fight until a click.
  await markTutorialComplete(page, 'tutorial-first-battle')
  await page.evaluate(
    ({ pieces, currentMp }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { CharacterSystem, GameStateManager } = window.__TEST_EXPORTS__!
      type State = ReturnType<typeof GameStateManager.getGameState>
      const gear: State['inventory']['equipment'][number][] = game.cache.json.get('equipment-data')
      const state = GameStateManager.getGameState(game)
      GameStateManager.setGameState(game, {
        ...state,
        // Until a save's first catch no monster can be knocked out.
        achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
        player: {
          ...state.player,
          level: 15,
          stats: { ...CharacterSystem.calculateStatsForLevel(15), currentMp },
          equipment: pieces.reduce((worn, id) => {
            const piece = gear.find(({ equipmentId }) => equipmentId === id)!
            return { ...worn, [piece.slot]: piece }
          }, state.player.equipment),
        },
      })
    },
    { pieces, currentMp },
  )
}

const heroInFight = (page: Page): Promise<CharacterStats> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { battle } = (window as any).game.scene.getScene('BattleScene')
    return battle.playerSquad[0].stats
  })

// One hero wears one weapon, so it takes both outfits to give all eight bonuses. Each number is the
// level 15 hero's own, then what each piece adds.

test('against a monster the hero has the bonuses of the gear they wear', async ({ page }) => {
  await startWearing(page, [
    'mythril-sword',
    'mythril-fortress-plate',
    'mythril-crown',
    'mythril-charm',
  ])
  await meetMonster(page)
  expect(await heroInFight(page)).toEqual({
    maxHp: 288 + 30 + 25 + 20,
    currentHp: 288 + 30 + 25 + 20,
    maxMp: 96 + 15,
    currentMp: 96 + 15,
    attack: 60 + 35,
    defense: 42 + 32 + 18,
    magicAttack: 40,
    magicDefense: 38 + 10,
    speed: 42 + 5,
    luck: 22,
  })
})

test('against a boss the hero has the bonuses of the gear they wear', async ({ page }) => {
  await startWearing(page, [
    'mythril-staff',
    'mythril-arcane-vestments',
    'mythril-tiara',
    'ring-of-fortitude',
  ])
  await meetBoss(page, 'thornwarden')
  expect(await heroInFight(page)).toEqual({
    maxHp: 288 + 35,
    currentHp: 288 + 35,
    maxMp: 96,
    currentMp: 96,
    attack: 60,
    defense: 42 + 22 + 16 + 8,
    magicAttack: 40 + 35,
    magicDefense: 38 + 28 + 15 + 8,
    speed: 42,
    luck: 22 + 8,
  })
})

test('against a monster the special effects of worn gear work', async ({ page }) => {
  await startWearing(page, ['arcane-rod', 'celestial-robe', 'amulet-of-the-cosmos'], 0)
  await meetMonster(page)
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  // The MP that the gear adds, and a 20th of all of it as the turn starts
  expect((await heroInFight(page)).currentMp).toBe(60 + 7)

  await clickBattleCommand(page, 'ability')
  const costs = (await battleListTexts(page)).filter(({ text }) => text.startsWith('MP: '))
  // Without the rod 0, 5, 6, 4, 10, 4, 4 and 6
  expect(costs.map(({ text }) => Number(text.slice(4)))).toEqual([0, 4, 5, 3, 9, 3, 3, 5])

  await clickBattleListText(page, '< Back')
  const plainExperience = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { battle } = (window as any).game.scene.getScene('BattleScene')
    return window.__TEST_EXPORTS__!.CombatSystem.calculateBattleRewards(battle).experience
  })
  await clickBattleCommand(page, 'attack')
  expect(await victoryMessage(page)).toContain(` ${Math.round(plainExperience * 1.2)} XP`)
})

test('against a boss the special effects of worn gear work', async ({ page }) => {
  await startWearing(page, ['windcaller-bow', 'helm-of-the-phoenix'])
  await meetBoss(page, 'thornwarden')
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  // Poison knocks the hero out as their next turn starts. The boss sleeps through its own, and has
  // the HP for one strike and not for two.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fight = (window as any).game.scene.getScene('BattleScene')
    const { battle, hud, add, enemySprites } = fight
    type Fighter = (typeof battle.playerSquad)[number]
    const status = (type: string) => [
      { effect: { id: type, name: type, type }, turnsRemaining: 3, appliedBy: '' },
    ]
    fight.battle = {
      ...battle,
      playerSquad: battle.playerSquad.slice(0, 1).map((hero: Fighter) => ({
        ...hero,
        stats: { ...hero.stats, currentHp: 1 },
        statusEffects: status('poison'),
      })),
      enemySquad: battle.enemySquad.map((boss: Fighter) => ({
        ...boss,
        stats: { ...boss.stats, currentHp: 100, defense: 50 },
        statusEffects: status('sleep'),
      })),
    }
    const told: string[] = []
    const show = hud.showMessage.bind(hud)
    hud.showMessage = (text: string) => {
      told.push(text)
      return show(text)
    }
    // Each number that pops up over the boss, with how visible the boss is then
    const hits: [string, number][] = []
    const text = add.text.bind(add)
    add.text = (x: number, y: number, words: string, style: object) => {
      if (/^-\d+$/.test(words)) hits.push([words, enemySprites[0].alpha])
      return text(x, y, words, style)
    }
    Object.assign(window, { told, hits })
  })
  const seen = () =>
    page.evaluate(() => {
      const { told, hits } = window as unknown as { told: string[]; hits: [string, number][] }
      return { told, hits }
    })
  await clickBattleCommand(page, 'defend')
  await expect
    .poll(async () => (await seen()).told, { timeout: 0 })
    .toContain('Hero rises like a phoenix with 79 HP!')
  await waitForPlayerTurn(page)
  expect((await heroInFight(page)).currentHp).toBe(79)

  // A roll for a second strike and no critical hit. Both numbers show while the rolls are held, and
  // Phaser makes the id of each text from rolls: in a narrower range the two ids would be the same.
  await withRolls(page, [0.12, 0.249], () => clickBattleCommand(page, 'attack'))
  await expect.poll(async () => (await seen()).hits.length, { timeout: 0 }).toBe(2)
  // The boss falls once, after the second strike.
  expect((await seen()).hits.map(([, visible]) => visible)).toEqual([1, 1])
})
