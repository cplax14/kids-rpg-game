import { test, expect, Page } from '@playwright/test'
import { waitForScene, clickCanvas, clickBattleCommand } from './game-helpers'

/**
 * Intent: in a fight with two monsters, the monster that joins is the one the
 * capsule was thrown at, with its own species, level and catch difficulty.
 * Source: a bug where catching the second monster added another of the first.
 */

interface Enemy {
  readonly speciesId: string
  readonly level: number
  /** Share of full health the monster starts the fight with. */
  readonly health: number
}

const ENEMY_SPRITES = [
  { x: 192, y: 180 },
  { x: 452, y: 180 },
]
const FIRST_CAPSULE = { x: 640, y: 529 }

async function startFight(page: Page, enemies: ReadonlyArray<Enemy>): Promise<void> {
  await page.goto('/')
  // Every test loads all the game's pictures afresh, which can outlast
  // waitForScene's 15 seconds on a busy machine. The test's own limit applies here.
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game?.scene?.isActive('TitleScene') === true,
  )
  await clickCanvas(page, 640, 300) // New Game
  await waitForScene(page, 'WorldScene')

  await page.evaluate((enemies) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem } =
      window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(world)
    // Before a save's first catch every enemy is kept alive and every throw
    // succeeds, so this save has to have caught something already.
    GameStateManager.setGameState(world, {
      ...state,
      achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
    })
    world.scene.start('BattleScene', {
      // The hero fights alone, since a catch depends on the luck of whoever throws and
      // a squad monster would take throws of its own. Level 10, since Mega Plant Roar
      // knocks out a new hero in a few turns.
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer(
          'Hero',
          CharacterSystem.calculateStatsForLevel(10),
          [],
        ),
      ],
      enemyCombatants: enemies.map(({ speciesId, level, health }) => {
        const species = MonsterSystem.getSpecies(speciesId)!
        const stats = MonsterSystem.calculateMonsterStats(species, level)
        return CombatSystem.createCombatantFromEnemy(
          `${species.name} Lv.${level}`,
          { ...stats, currentHp: Math.max(1, Math.round(stats.maxHp * health)) },
          species.element,
          MonsterSystem.getLearnedAbilitiesAtLevel(species, level),
          true,
          speciesId,
        )
      }),
      enemySpeciesIds: enemies.map((e) => e.speciesId),
      areaId: 'sunlit-village',
    })
  }, enemies)
  await waitForScene(page, 'BattleScene')
}

async function waitForPlayerTurn(page: Page): Promise<void> {
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game.scene.getScene('BattleScene').phase === 'player_input',
  )
}

async function knockOutFirstEnemy(page: Page): Promise<void> {
  const isStanding = () =>
    page.evaluate(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).game.scene.getScene('BattleScene').battle.enemySquad[0].stats.currentHp > 0,
    )
  await waitForPlayerTurn(page)
  while (await isStanding()) {
    await clickBattleCommand(page, 'attack')
    await clickCanvas(page, ENEMY_SPRITES[0].x, ENEMY_SPRITES[0].y)
    await waitForPlayerTurn(page)
  }
}

/** Throws a capsule with the catch roll fixed, and returns what the game says happened. */
async function throwCapsule(page: Page, roll: number): Promise<string> {
  await waitForPlayerTurn(page)
  await clickBattleCommand(page, 'capture')
  await page.evaluate((roll) => {
    const random = Math.random
    Object.assign(window, { restoreRandom: () => (Math.random = random) })
    Math.random = () => roll
  }, roll)
  await clickCanvas(page, FIRST_CAPSULE.x, FIRST_CAPSULE.y)
  // The roll is made during the click. Phaser names textures with Math.random, so
  // a fixed value left in place makes the next texts it draws collide.
  await page.evaluate(() => (window as unknown as { restoreRandom: () => void }).restoreRandom())
  const outcome = await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text: string = (window as any).game.scene.getScene('BattleScene').hud.messageText.text
    return /^Caught|broke free/.test(text) && text
  })
  return (await outcome.jsonValue()) as string
}

/** Monsters that joined since the new game, whose squad starts with one. */
async function joinedMonsters(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { GameStateManager } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = GameStateManager.getGameState((window as any).game)
    return state.squad.slice(1).map((m) => `${m.speciesId} Lv.${m.level}`)
  })
}

test.describe('Catching monsters in a fight with two of them', () => {
  // At a tenth of its health a basic capsule catches Pebblit about 8 times in 10
  // and Mega Plant Roar about 4 in 10, so a roll of one half tells them apart.
  const HALF = 0.5

  // These fights play in real time, drawn without a graphics card.
  test.slow()

  test('the second monster joins as itself when it is the easier one to catch', async ({
    page,
  }) => {
    await startFight(page, [
      { speciesId: 'plantosaur', level: 1, health: 0.01 },
      { speciesId: 'pebblit', level: 3, health: 0.1 },
    ])
    await knockOutFirstEnemy(page)

    expect(await throwCapsule(page, HALF)).toContain('Caught Pebblit Lv.3!')
    expect(await joinedMonsters(page)).toEqual(['pebblit Lv.3'])
  })

  test('the second monster breaks free when it is the harder one to catch', async ({ page }) => {
    await startFight(page, [
      { speciesId: 'pebblit', level: 1, health: 0.01 },
      { speciesId: 'plantosaur', level: 3, health: 0.1 },
    ])
    await knockOutFirstEnemy(page)

    expect(await throwCapsule(page, HALF)).toBe('Mega Plant Roar Lv.3 broke free!')
    expect(await joinedMonsters(page)).toEqual([])
  })

  test('catching both monsters adds one of each', async ({ page }) => {
    await startFight(page, [
      { speciesId: 'pebblit', level: 1, health: 0.1 },
      { speciesId: 'miniflame', level: 3, health: 0.1 },
    ])

    expect(await throwCapsule(page, 0)).toContain('Caught Pebblit Lv.1!')
    expect(await throwCapsule(page, 0)).toContain('Caught Mini X-Fire Lv.3!')
    expect(await joinedMonsters(page)).toEqual(['pebblit Lv.1', 'miniflame Lv.3'])
  })
})
