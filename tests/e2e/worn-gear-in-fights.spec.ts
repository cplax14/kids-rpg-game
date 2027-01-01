import { test, expect, type Page } from '@playwright/test'
import type { CharacterStats } from '../../src/models/types'
import { meetBoss, meetMonster, startNewGame } from './game-helpers'

/**
 * Intent: in a fight the hero has the attack, defense, HP and other bonuses of the gear they wear, as
 * the menu's Equipment page lists them.
 * Source: a bug where the hero started every fight, with a monster or a boss, as if they wore nothing.
 */

/** Starts a new game with a level 15 hero who wears these pieces. */
async function startWearing(page: Page, pieces: string[]): Promise<void> {
  await startNewGame(page)
  await page.evaluate((pieces) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { CharacterSystem, GameStateManager } = window.__TEST_EXPORTS__!
    type State = ReturnType<typeof GameStateManager.getGameState>
    const gear: State['inventory']['equipment'][number][] = game.cache.json.get('equipment-data')
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      player: {
        ...state.player,
        level: 15,
        stats: CharacterSystem.calculateStatsForLevel(15),
        equipment: pieces.reduce((worn, id) => {
          const piece = gear.find(({ equipmentId }) => equipmentId === id)!
          return { ...worn, [piece.slot]: piece }
        }, state.player.equipment),
      },
    })
  }, pieces)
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
