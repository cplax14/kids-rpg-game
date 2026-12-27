import { test, expect, type Page } from '@playwright/test'
import { waitForGameLoad, waitForScene, waitForTestExports } from './game-helpers'

// Intent: the squad page lists every attack a monster knows, up to six, without covering the
// buttons below the list.

interface Box {
  readonly text: string
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Opens the menu with one monster in the squad, and answers its name and the attacks it knows. */
async function openMenuWith(page: Page, speciesId: string, level: number) {
  await page.goto('/')
  await waitForGameLoad(page)
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  const monster = await page.evaluate(
    async ({ speciesId, level }) => {
      const data = async (file: string) => (await fetch(`/assets/data/${file}`)).json()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game, __TEST_EXPORTS__ } = window as any
      const { MonsterSystem, GameStateManager } = __TEST_EXPORTS__
      MonsterSystem.loadSpeciesData(await data('monsters.json'))
      MonsterSystem.loadAbilityData(await data('abilities.json'))
      const monster = MonsterSystem.createMonsterInstance(speciesId, level)
      GameStateManager.setGameState(game, {
        ...GameStateManager.createInitialGameState('Hero'),
        squad: [monster],
      })
      game.scene.getScene('TitleScene').scene.start('MenuScene')
      return {
        name: MonsterSystem.getSpecies(speciesId).name as string,
        attacks: monster.learnedAbilities.map(({ name }: { name: string }) => name) as string[],
      }
    },
    { speciesId, level },
  )
  await waitForScene(page, 'MenuScene')
  return monster
}

/** Every text and click area on the menu, in the game's own 1280 by 720 units. */
async function menuBoxes(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leaves = (list: any[]): any[] =>
      list.flatMap((object) => (object.list ? leaves(object.list) : [object]))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return leaves((window as any).game.scene.getScene('MenuScene').children.list)
      .filter(({ type }) => type === 'Text' || type === 'Rectangle')
      .map((object) => {
        const { left, right, top, bottom } = object.getBounds()
        return { text: object.text ?? 'click area', left, right, top, bottom }
      })
  })
}

async function clickText(page: Page, label: string): Promise<void> {
  const target = (await menuBoxes(page)).find(({ text }) => text === label)
  if (!target) throw new Error(`The menu does not show ${label}`)
  const canvas = page.locator('canvas')
  const box = (await canvas.boundingBox())!
  await canvas.click({
    position: {
      x: (((target.left + target.right) / 2) * box.width) / 1280,
      y: (((target.top + target.bottom) / 2) * box.height) / 720,
    },
  })
}

test('lists all six attacks of a monster clear of the buttons', async ({ page }) => {
  const { name, attacks } = await openMenuWith(page, 'chimeradrake', 20)
  expect(attacks).toHaveLength(6)
  await clickText(page, 'Squad')
  await clickText(page, name)
  await expect
    .poll(async () => (await menuBoxes(page)).map(({ text }) => text))
    .toEqual(expect.arrayContaining(['Remove', 'Nickname']))

  const boxes = await menuBoxes(page)
  const listed = boxes.filter(({ text }) => text.startsWith('• '))
  expect(listed.map(({ text }) => text.slice(2))).toEqual(attacks)
  for (const attack of listed) {
    expect(
      boxes.filter((other) => other !== attack && overlaps(attack, other)),
      `${attack.text} covers nothing else`,
    ).toEqual([])
  }
})
