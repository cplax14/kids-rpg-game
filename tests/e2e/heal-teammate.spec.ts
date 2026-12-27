import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  QUICK_FIGHT,
  clickBattleCommand,
  clickBattleListText,
  clickCanvas,
  pictureBoxes,
  setFightSpeed,
  startFullTeamFight,
  waitForPlayerTurn,
} from './game-helpers'

/**
 * Intent: after picking Heal or Regenerate in battle, each living teammate is marked and can be
 * clicked, and the one clicked is healed.
 * Source: a bug where no teammate was marked or could be clicked, and where a tap on a tablet chose
 * the first target whichever one was tapped.
 */

/** The middle of each teammate's picture, below the turn tag, where its mark is drawn. */
async function teammatePlaces(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { battle, playerSprites } = (window as any).game.scene.getScene('BattleScene')
    return (playerSprites as Phaser.GameObjects.Sprite[]).map(({ x, y }, index) => ({
      text: battle.playerSquad[index].name,
      left: x - 60,
      right: x + 60,
      top: y - 60,
      bottom: y + 60,
    }))
  })
}

async function healthByName(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { battle } = (window as any).game.scene.getScene('BattleScene')
    return Object.fromEntries(
      (battle.playerSquad as { name: string; stats: { currentHp: number } }[]).map(
        ({ name, stats }) => [name, stats.currentHp],
      ),
    )
  })
}

/** Picks an attack for whoever's turn it is, and answers which teammates' pictures it marked. */
async function pickAndSeeMarks(page: Page, attack: string): Promise<string[]> {
  const places = await teammatePlaces(page)
  const before = await pictureBoxes(page, places)
  await clickBattleCommand(page, 'ability')
  await clickBattleListText(page, attack)
  await waitForPhase(page, 'targeting')
  const after = await pictureBoxes(page, places)
  return places.map(({ text }) => text).filter((name) => after[name] !== before[name])
}

async function waitForPhase(page: Page, phase: 'targeting' | 'executing'): Promise<void> {
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (phase) => (window as any).game.scene.getScene('BattleScene').phase === phase,
    phase,
  )
}

const middle = ({ left, right, top, bottom }: Box) =>
  [(left + right) / 2, (top + bottom) / 2] as const

/**
 * Clicks or taps a teammate and holds the fight once the choice is made. The fight runs so fast that
 * the next turn, an enemy's among them, could otherwise change things before they are read.
 */
async function choose(page: Page, place: Box, press: 'click' | 'tap' = 'click'): Promise<void> {
  await setFightSpeed(page, 0)
  if (press === 'tap') await page.touchscreen.tap(...middle(place))
  else await clickCanvas(page, ...middle(place))
  await waitForPhase(page, 'executing')
}

const HEALERS = ['glowmoth', 'mossbun', 'emberbun', 'glowjelly']

test.describe('Choosing a teammate to heal', () => {
  // These fights are drawn without a graphics card.
  test.slow()

  test('Heal marks each living teammate and heals the one clicked', async ({ page }) => {
    await startFullTeamFight(page, 1, { monsters: HEALERS, knockedOut: 'mossbun' })
    const places = await teammatePlaces(page)
    const living = ['Hero', 'Glowmoth', 'Emberbun', 'Glowjelly']

    // Everyone knows Heal, so each turn heals a different teammate.
    for (const name of living) {
      expect(await pickAndSeeMarks(page, 'Heal'), 'teammates marked').toEqual(living)

      const before = await healthByName(page)
      await clickCanvas(page, ...middle(places.find(({ text }) => text === 'Mossbun')!))
      await choose(page, places.find(({ text }) => text === name)!)
      expect(await healthByName(page), `health after clicking ${name}`).toEqual({
        ...before,
        [name]: before[name] + 40,
      })
      await setFightSpeed(page, QUICK_FIGHT)
      await waitForPlayerTurn(page)
    }
  })

  test('Regenerate marks each teammate and goes to the one clicked', async ({ page }) => {
    await startFullTeamFight(page, 1, { monsters: ['sunstag', 'elderwood', ...HEALERS.slice(2)] })
    const places = await teammatePlaces(page)
    // The hero, Sunstag and Elderwood know Regenerate. Anyone else lets the turn pass.
    const canRegenerate = () =>
      page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { battle, currentTurnIndex } = (window as any).game.scene.getScene('BattleScene')
        return (battle.turnOrder[currentTurnIndex].abilities as { abilityId: string }[]).some(
          ({ abilityId }) => abilityId === 'regen',
        )
      })
    while (!(await canRegenerate())) {
      await clickBattleCommand(page, 'defend')
      await waitForPlayerTurn(page)
    }

    expect(await pickAndSeeMarks(page, 'Regenerate')).toEqual(places.map(({ text }) => text))
    await choose(page, places[3])
    const regenerating = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { battle } = (window as any).game.scene.getScene('BattleScene')
      return (battle.playerSquad as { name: string; statusEffects: { effect: { id: string } }[] }[])
        .filter(({ statusEffects }) => statusEffects.some(({ effect }) => effect.id === 'regen'))
        .map(({ name }) => name)
    })
    expect(regenerating).toEqual([places[3].text])
  })

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true })

    test('Heal goes to the teammate tapped, not the first one', async ({ page }) => {
      await startFullTeamFight(page, 1, { monsters: HEALERS })
      const places = await teammatePlaces(page)
      await pickAndSeeMarks(page, 'Heal')

      const before = await healthByName(page)
      await choose(page, places[4], 'tap')
      expect(await healthByName(page)).toEqual({
        ...before,
        [places[4].text]: before[places[4].text] + 40,
      })
    })
  })
})
