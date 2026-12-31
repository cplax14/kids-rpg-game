import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import type { EvolutionChain, MonsterSpecies } from '../../src/models/types'
import {
  answer,
  sceneBoxes,
  startNewGame,
  talkTo,
  waitForGameLoad,
  waitForScene,
} from './game-helpers'

/**
 * Intent: monsters grow by a share of each won fight's XP and by evolving, and a monster that only
 * evolution gives is never met in the wild.
 * Source: the XP split in docs/MONSTER-PROGRESSION-PLAN.md, and the evolution chains that took the
 * place of its breeding.
 *
 * What the game's data files say is compared with what the running game does with it. The game reads
 * them only as the village opens, so each of these tests starts a new game.
 */

const MONSTERS: MonsterSpecies[] = JSON.parse(
  readFileSync('public/assets/data/monsters.json', 'utf8'),
)
const CHAINS: EvolutionChain[] = JSON.parse(
  readFileSync('public/assets/data/evolution-chains.json', 'utf8'),
)

test('game loads successfully with Phaser canvas', async ({ page }) => {
  await page.goto('/')
  await waitForGameLoad(page)

  const canvas = page.locator('canvas')
  await expect(canvas).toBeVisible()

  const box = await canvas.boundingBox()
  expect(box).toBeTruthy()
  expect(box!.width).toBeGreaterThan(0)
  expect(box!.height).toBeGreaterThan(0)
})

test('the highest level is enough for every attack and evolution', async ({ page }) => {
  await startNewGame(page)

  const atHighestLevel = await page.evaluate(() => {
    const { Constants, EvolutionSystem, MonsterSystem } = window.__TEST_EXPORTS__!
    return MonsterSystem.getAllSpecies().map(({ speciesId }) => {
      const monster = MonsterSystem.createMonsterInstance(speciesId, Constants.MAX_LEVEL)!
      const { canEvolve, nextStage } = EvolutionSystem.canEvolve(monster, Infinity)
      return {
        speciesId,
        attacks: monster.learnedAbilities.map(({ abilityId }) => abilityId),
        evolvesTo: canEvolve ? nextStage!.speciesId : null,
      }
    })
  })

  const stages = CHAINS.flatMap((chain) => chain.stages)
  expect(atHighestLevel).toEqual(
    MONSTERS.map(({ speciesId, abilities }) => ({
      speciesId,
      attacks: abilities.map(({ abilityId }) => abilityId),
      evolvesTo: stages.find((stage) => stage.speciesId === speciesId)?.evolvesTo ?? null,
    })),
  )
})

test('a won fight splits its XP evenly in the squad and gives each stored monster a tenth', async ({
  page,
}) => {
  await startNewGame(page)

  const gained = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const { GameStateManager, MonsterSystem } = window.__TEST_EXPORTS__!
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const world = (window as any).game.scene.getScene('WorldScene')
        // At this level no share here is enough to level up, which would take XP away
        const monster = (speciesId: string) => MonsterSystem.createMonsterInstance(speciesId, 5)!
        GameStateManager.setGameState(world, {
          ...GameStateManager.getGameState(world),
          squad: [monster('flamepup'), monster('bubblefin')],
          monsterStorage: [monster('pebblit')],
        })
        world.events.once('create', () => {
          const { squad, monsterStorage } = GameStateManager.getGameState(world)
          resolve({
            squad: squad.map(({ experience }) => experience),
            storage: monsterStorage.map(({ experience }) => experience),
          })
        })
        // What a won fight hands the map
        world.scene.start('WorldScene', {
          newGame: false,
          areaId: 'sunlit-village',
          battleResult: 'victory',
          rewards: { experience: 95, gold: 0, stardust: 0 },
          loot: [],
        })
      }),
  )

  expect(gained).toEqual({ squad: [47, 47], storage: [9] })
})

test('the game has an evolution page, which the Evolution Sage opens', async ({ page }) => {
  await startNewGame(page)
  const scenes = await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Object.keys((window as any).game.scene.keys),
  )
  // Asked for a scene it does not have, Phaser only warns in the browser's console, so without this
  // check the wait below would just run out
  expect(scenes).toContain('EvolutionScene')

  await talkTo(page, 'evolution-sage')
  await answer(page, 'I want to evolve a monster!')
  await waitForScene(page, 'EvolutionScene')

  const shown = (await sceneBoxes(page, 'EvolutionScene')).map(({ text }) => text)
  expect(shown).toContain('Evolution Chamber')
})

test('every monster is in the evolution chain its data names', async ({ page }) => {
  await startNewGame(page)

  const chains = await page.evaluate(() => {
    const { EvolutionSystem, MonsterSystem } = window.__TEST_EXPORTS__!
    return MonsterSystem.getAllSpecies().map(({ speciesId }) => ({
      speciesId,
      chain: EvolutionSystem.getChainForSpecies(speciesId)?.chainId ?? null,
    }))
  })

  expect(chains).toEqual(
    MONSTERS.map(({ speciesId, evolutionChainId }) => ({ speciesId, chain: evolutionChainId })),
  )
})

test('every monster can roam, but for those only evolution gives', async ({ page }) => {
  await startNewGame(page)

  const met = await page.evaluate(async () => {
    const { MonsterSystem, WorldSystem } = window.__TEST_EXPORTS__!
    const roaming = '/src/systems/RoamingMonsterSystem.ts'
    const { generateRoamingMonsters } = await import(roaming)
    const species = MonsterSystem.getAllSpecies().map(({ speciesId }) => speciesId)
    // So many places that missing one of the monsters by chance is out of the question
    const places = Array.from({ length: species.length * 50 }, () => ({ x: 0, y: 0 }))
    const area = {
      ...WorldSystem.getArea('sunlit-village'),
      encounters: species.map((speciesId) => ({ speciesId, weight: 1, minLevel: 1, maxLevel: 1 })),
    }
    const spawns: { speciesId: string }[] = generateRoamingMonsters(area, places)
    return species.filter((id) => spawns.some(({ speciesId }) => speciesId === id))
  })

  expect(met).toEqual(
    MONSTERS.filter(({ obtainableVia }) => obtainableVia !== 'evolution').map(
      ({ speciesId }) => speciesId,
    ),
  )
})
