import { test, expect, Page } from '@playwright/test'
import {
  waitForScene,
  clickCanvas,
  clickBattleCommand,
  startNewGame,
  waitForPlayerTurn,
  throwCapsule,
} from './game-helpers'

/**
 * Intent: in a fight with two monsters, the monster that joins is the one the
 * capsule was thrown at, with its own species, level and catch difficulty.
 * Source: a bug where catching the second monster added another of the first.
 *
 * Intent: a caught monster's picture goes, and the other one keeps its own picture,
 * name, health bar and place, with capsules, hits and target marks landing on it.
 * Source: a bug where the caught monster's picture stayed and was used for the other.
 *
 * Intent: when a monster is caught or knocked out, everyone still in the fight keeps
 * their turn that round.
 * Source: a bug where the next in line was skipped when the one who left had already acted.
 *
 * Intent: a monster that poison knocks out leaves the screen the way one knocked out by a hit
 * does, before the fight goes on or ends.
 * Source: a bug where its name and health bar went and its picture stayed.
 */

interface Enemy {
  readonly speciesId: string
  readonly level: number
  /** Share of full health the monster starts the fight with. */
  readonly health: number
  readonly poisoned?: boolean
}

const ENEMY_SPRITES = [
  { x: 192, y: 180 },
  { x: 452, y: 180 },
]
/** The top row of the ability menu. */
const FIRST_ABILITY = { x: 640, y: 529 }

async function startFight(page: Page, enemies: ReadonlyArray<Enemy>): Promise<void> {
  await startNewGame(page)
  await page.evaluate((enemies) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem, TutorialSystem } =
      window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(world)
    // Before a save's first catch every enemy is kept alive and every throw
    // succeeds, and the fight waits after it until a popup is closed, so this
    // save has to have caught something already.
    TutorialSystem.markTutorialComplete(TutorialSystem.getTutorialByTrigger('first_capture')!.id)
    GameStateManager.setGameState(world, {
      ...state,
      achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
    })
    world.scene.start('BattleScene', {
      // The hero fights alone, since a catch depends on the luck of whoever throws and
      // a squad monster would take throws of its own. Level 10, since Mega Plant Roar
      // knocks out a new hero in a few turns.
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer('Hero', CharacterSystem.calculateStatsForLevel(10), [
          MonsterSystem.getAbility('tackle')!,
        ]),
      ],
      enemyCombatants: enemies.map(({ speciesId, level, health, poisoned }) => {
        const species = MonsterSystem.getSpecies(speciesId)!
        const stats = MonsterSystem.calculateMonsterStats(species, level)
        const poison = MonsterSystem.getAbility('poison-sting')!.statusEffect!
        return {
          ...CombatSystem.createCombatantFromEnemy(
            `${species.name} Lv.${level}`,
            { ...stats, currentHp: Math.max(1, Math.round(stats.maxHp * health)) },
            species.element,
            MonsterSystem.getLearnedAbilitiesAtLevel(species, level),
            true,
            speciesId,
          ),
          statusEffects: poisoned ? [{ effect: poison, turnsRemaining: poison.duration }] : [],
        }
      }),
      enemySpeciesIds: enemies.map((e) => e.speciesId),
      areaId: 'sunlit-village',
    })
  }, enemies)
  await waitForScene(page, 'BattleScene')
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

interface Drawn {
  readonly text: string
  readonly x: number
}

/**
 * The monster pictures, names and health figures drawn on the enemies' side, left to right.
 * Read from what the scene draws: the fight's list of enemies can be right while the screen is not.
 * The smoke of a knockout is still clearing as the next turn starts, so effects are left out.
 */
async function drawnEnemies(page: Page): Promise<{ pictures: Drawn[]; labels: Drawn[] }> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { children, hud } = (window as any).game.scene.getScene('BattleScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shown = (objects: any[], type: string) =>
      objects
        .filter((o) => o.type === type && o.visible && o.alpha > 0 && o.x < 640)
        .map((o) => ({ text: type === 'Text' ? o.text : o.texture.key, x: Math.round(o.x) }))
        .filter(({ text }) => !text.startsWith('battle-fx-'))
        .sort((a, b) => a.x - b.x)
    return {
      pictures: shown(children.list, 'Sprite'),
      labels: shown(hud.elements.enemyPanel.list, 'Text'),
    }
  })
}

/** Where the next damage number on the enemies' side appears. */
async function damageNumberX(page: Page): Promise<number> {
  const number = await page.waitForFunction(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).game.scene
      .getScene('BattleScene')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .children.list.find((o: any) => o.type === 'Text' && /^-\d+$/.test(o.text) && o.x < 640),
  )
  return number.evaluate((o) => o.x)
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

test.describe('After the first of two monsters is caught', () => {
  const [, SECOND] = ENEMY_SPRITES

  test.slow()

  test.beforeEach(async ({ page }) => {
    await startFight(page, [
      { speciesId: 'miniflame', level: 1, health: 0.1 },
      // Tough enough to be hit and still be there to catch.
      { speciesId: 'pebblit', level: 8, health: 1 },
    ])
  })

  test('its picture goes and the second keeps its picture, name, health bar and place', async ({
    page,
  }) => {
    await waitForPlayerTurn(page)
    const before = await drawnEnemies(page)
    const secondPicture = before.pictures[1]
    const secondLabels = before.labels.filter((label) => label.x === SECOND.x)
    expect(secondPicture.x).toBe(SECOND.x)
    expect(secondLabels.map((label) => label.text)).toEqual([
      'Pebblit Lv.8',
      expect.stringMatching(/^\d+\/\d+$/),
    ])

    expect(await throwCapsule(page, 0)).toContain('Caught Mini X-Fire Lv.1!')
    await waitForPlayerTurn(page)

    expect(await drawnEnemies(page)).toEqual({ pictures: [secondPicture], labels: secondLabels })
  })

  test('the target mark is on the second monster, so a click on its picture picks it', async ({
    page,
  }) => {
    const phase = () =>
      page.evaluate(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        () => (window as any).game.scene.getScene('BattleScene').phase as string,
      )
    await throwCapsule(page, 0)
    await waitForPlayerTurn(page)
    await clickBattleCommand(page, 'ability')
    await clickCanvas(page, FIRST_ABILITY.x, FIRST_ABILITY.y)
    expect(await phase()).toBe('targeting')

    await clickCanvas(page, SECOND.x, SECOND.y)
    expect(await phase()).toBe('executing')
  })

  test('a hit and a capsule land on the second monster, and catching it takes its picture too', async ({
    page,
  }) => {
    await throwCapsule(page, 0)
    await waitForPlayerTurn(page)
    await clickBattleCommand(page, 'attack')
    expect.soft(await damageNumberX(page)).toBe(SECOND.x)

    const capsule = page.waitForFunction(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).game.scene.getScene('BattleScene').children.list.find(
        // The capsule is the only group drawn as a single shape while it flies.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (o: any) => o.type === 'Container' && o.list.length === 1 && o.list[0].type === 'Graphics',
      ),
    )
    expect(await throwCapsule(page, 0)).toContain('Caught Pebblit Lv.8!')
    expect.soft(await (await capsule).evaluate((o) => Math.round(o.x))).toBe(SECOND.x)
    expect(await drawnEnemies(page)).toEqual({ pictures: [], labels: [] })
  })
})

test.describe('After the fastest fighter leaves, the others keep their turns', () => {
  // The hero is at level 10, faster than the Pebblit and slower than the Fire Imp.
  const FASTEST = { speciesId: 'fireimp', level: 6, health: 0.01 }
  const SLOWEST = { speciesId: 'pebblit', level: 5, health: 1 }

  /** The last thing the message box said when the hero's turn comes. */
  const saidBeforeHeroTurn = async (page: Page): Promise<string> => {
    await waitForPlayerTurn(page)
    return page.evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => (window as any).game.scene.getScene('BattleScene').hud.messageText.text,
    )
  }

  test.slow()

  test('the slowest monster acts after the hero catches the fastest', async ({ page }) => {
    await startFight(page, [FASTEST, SLOWEST])
    expect(await saidBeforeHeroTurn(page)).toMatch(/^Fire Imp Lv\.6 (attacks|used) /)

    expect(await throwCapsule(page, 0)).toContain('Caught Fire Imp Lv.6!')
    expect(await saidBeforeHeroTurn(page)).toMatch(/^Pebblit Lv\.5 (attacks|used) /)
  })

  test('the slowest monster acts after the hero knocks out the fastest', async ({ page }) => {
    await startFight(page, [FASTEST, SLOWEST])
    expect(await saidBeforeHeroTurn(page)).toMatch(/^Fire Imp Lv\.6 (attacks|used) /)

    await knockOutFirstEnemy(page)
    expect(await saidBeforeHeroTurn(page)).toMatch(/^Pebblit Lv\.5 (attacks|used) /)
  })

  test('the hero acts first after poison knocks out the fastest', async ({ page }) => {
    await startFight(page, [{ ...FASTEST, poisoned: true }, SLOWEST])

    expect(await saidBeforeHeroTurn(page)).toBe('A wild monster appeared!')
  })
})

test.describe('When poison knocks a monster out as its turn starts', () => {
  const POISONED = { speciesId: 'fireimp', level: 6, health: 0.01, poisoned: true }

  test.slow()

  test('it tips over away from the hero and goes, and the other one stays', async ({ page }) => {
    const [, SECOND] = ENEMY_SPRITES
    await startFight(page, [POISONED, { speciesId: 'pebblit', level: 5, health: 1 }])
    await waitForPlayerTurn(page)

    const { pictures, labels } = await drawnEnemies(page)
    expect.soft(pictures.map(({ x }) => x)).toEqual([SECOND.x])
    expect
      .soft(labels.map(({ text }) => text))
      .toEqual(['Pebblit Lv.5', expect.stringMatching(/^\d+\/\d+$/)])
    const tilt = await page.evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => (window as any).game.scene.getScene('BattleScene').enemySprites[0].angle as number,
    )
    expect(tilt).toBeLessThan(-45)
  })

  test('the last one is gone when the victory message shows', async ({ page }) => {
    await startFight(page, [POISONED])

    // Read in the frame the message shows, since the fight clears its pictures soon after.
    const faded = await page.waitForFunction(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { hud, enemySprites } = (window as any).game.scene.getScene('BattleScene')
      if (!hud.messageText.text.startsWith('Victory!')) return null
      return enemySprites.map(({ alpha }: { alpha: number }) => alpha === 0)
    })
    expect(await faded.jsonValue()).toEqual([true])
  })
})
