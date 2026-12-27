import { test, expect, type Page } from '@playwright/test'
import {
  type Area,
  type Box,
  clickBattleCommand,
  longestNamedMonster,
  markTutorialComplete,
  outside,
  overlaps,
  sceneBoxes,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: in battle the longest monster name stays inside its label, for a monster in the squad and
 * for a wild one whose label also shows its level, and its turn tag stays clear of the Item list.
 * Source: a bug where the name ran out of its label into the next one, and the tag met the list.
 */

const labelBox = (centerX: number, top: number, width: number, height: number): Area => ({
  left: centerX - width / 2,
  right: centerX + width / 2,
  top,
  bottom: top + height,
})

const LABELS = {
  'top middle': labelBox(950, 337, 145, 65),
  'top right': labelBox(1130, 337, 145, 65),
  'bottom left': labelBox(860, 625, 145, 65),
  'bottom right': labelBox(1040, 625, 145, 65),
  wild: labelBox(192, 356, 160, 55),
}

const { speciesId, name } = longestNamedMonster()

/**
 * Starts a fight in which every monster has the longest name, with every kind of usable item in the
 * bag. The one at the bottom left, nearest the Item list, takes the first turn.
 */
async function startFight(page: Page): Promise<void> {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  await page.evaluate((speciesId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { scene, cache } = (window as any).game
    const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem, SquadSystem } =
      window.__TEST_EXPORTS__!
    type Inventory = ReturnType<typeof GameStateManager.getGameState>['inventory']
    const world = scene.getScene('WorldScene')
    const state = GameStateManager.getGameState(world)
    const usable = (cache.json.get('items-data') as Inventory['items'][number]['item'][]).filter(
      ({ category }) => category === 'consumable',
    )
    GameStateManager.setGameState(world, {
      ...state,
      inventory: { ...state.inventory, items: usable.map((item) => ({ item, quantity: 1 })) },
    })
    const species = MonsterSystem.getSpecies(speciesId)!
    const squad = SquadSystem.createSquadCombatants(
      [1, 2, 3, 4].map(() => MonsterSystem.createMonsterInstance(speciesId, 20)!),
    )
    world.scene.start('BattleScene', {
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer(
          'Hero',
          CharacterSystem.calculateStatsForLevel(20),
          [],
        ),
        ...squad.map((monster, index) =>
          index === 2 ? { ...monster, stats: { ...monster.stats, speed: 999 } } : monster,
        ),
      ],
      enemyCombatants: [
        CombatSystem.createCombatantFromEnemy(
          `${species.name} Lv.20`,
          MonsterSystem.calculateMonsterStats(species, 20),
          species.element,
          MonsterSystem.getLearnedAbilitiesAtLevel(species, 20),
          true,
          speciesId,
        ),
      ],
      enemySpeciesIds: [speciesId],
      areaId: 'sunlit-village',
    })
  }, speciesId)
  await waitForScene(page, 'BattleScene')
  await waitForPlayerTurn(page)
}

/** The panel of the open list, which reaches 10 past its rows on every side. */
async function listPanel(page: Page): Promise<Area> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = (window as any).game.scene.getScene('BattleScene').hud.elements.abilityMenu
    const { left, right, top, bottom } = list.getBounds()
    return { left: left - 10, right: right + 10, top: top - 10, bottom: bottom + 10 }
  })
}

const battleTexts = async (page: Page): Promise<Box[]> =>
  (await sceneBoxes(page, 'BattleScene')).filter(({ text }) => text !== 'click area')

test.describe('The longest monster name in battle', () => {
  // These fights play in real time, drawn without a graphics card.
  test.slow()

  test('stays inside its label in every place, and in the wild with its level', async ({
    page,
  }) => {
    await startFight(page)
    const texts = await battleTexts(page)
    const inSquad = texts.filter(({ text }) => text === name)
    const inTheWild = texts.filter(({ text }) => text === `${name} Lv.20`)
    expect([inSquad.length, inTheWild.length]).toEqual([4, 1])

    const names = [...inSquad, ...inTheWild]
    for (const [place, label] of Object.entries(LABELS)) {
      expect(
        names.filter((drawn) => !outside(drawn, label)),
        `the ${place} label holds its name: ${JSON.stringify(names)}`,
      ).toHaveLength(1)
    }
    for (const drawn of names) {
      expect(texts.filter((other) => other !== drawn && overlaps(drawn, other))).toEqual([])
    }
  })

  test('leaves its turn tag clear of the full Item list', async ({ page }) => {
    await startFight(page)
    await clickBattleCommand(page, 'item')
    const panel = await listPanel(page)
    const tags = (await battleTexts(page)).filter(({ text }) => text === `${name}'s turn`)
    expect(tags).toHaveLength(1)
    expect(overlaps(tags[0], panel), JSON.stringify({ tag: tags[0], panel })).toBe(false)
  })
})
