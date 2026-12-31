import { test, expect, type Page } from '@playwright/test'
import {
  clickCanvas,
  enterArea,
  markTutorialComplete,
  setFightSpeed,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: each tip on Dark Dragon's marsh sign works in the fight, and the sign shows the tips in
 * the designer's words: "Dodge his POWER BALL", "Make his SPIKES crash early!", "Hit his GIANT CLAW
 * before it lands".
 */

// Where the buttons and the things to hit are on the 1280 by 720 screen
const ATTACK = { x: 97, y: 498 }
const DEFEND = { x: 97, y: 618 }
const RIGHT_SPIKES = { x: 626, y: 280 }
const CLAW = { x: 565, y: 270 }
const POWER_UPS_BUTTON = { x: 165, y: 690 }
const FIRE_IN_TRAY = { x: 376, y: 505 }

/** A fifth of the health Dark Dragon has. */
const SPIKES_CRASH = 220

async function enterMarsh(page: Page): Promise<void> {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const { GameStateManager, CharacterSystem, MonsterSystem } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(world)
    // Strong enough to last until every warning has been shown
    GameStateManager.setGameState(world, {
      ...state,
      player: { ...state.player, level: 30, stats: CharacterSystem.calculateStatsForLevel(30) },
      squad: ['fireflamer', 'plant-grower', 'thunder-wave'].map(
        (id) => MonsterSystem.createMonsterInstance(id, 30)!,
      ),
    })
  })
  await enterArea(page, 'shadow-marsh')
}

async function startFight(page: Page): Promise<void> {
  await enterMarsh(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    // A monster wandering into the player would start its own fight first
    world.roamingEncounterInProgress = true
    world.triggerBossEncounter(window.__TEST_EXPORTS__!.WorldSystem.getBoss('dark-dragon'))
  })
  await expect
    .poll(
      async () => {
        await clickCanvas(page, 640, 360) // through what he says first
        return page.evaluate(() =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).game.scene.isActive('BattleScene'),
        )
      },
      { timeout: 60000 },
    )
    .toBe(true)
  await waitForPlayerTurn(page)
  await setFightSpeed(page, 8)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const messages: string[] = []
    const show = scene.hud.showMessage.bind(scene.hud)
    scene.hud.showMessage = (text: string) => {
      messages.push(text)
      return show(text)
    }
    Object.assign(window, { fightMessages: messages })
  })
}

async function read(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const texts: string[] = scene.children.list.flatMap(
      (child: { type: string; text?: string; list?: Array<{ text?: string }> }) =>
        child.list ? child.list.flatMap((part) => part.text ?? []) : (child.text ?? []),
    )
    const { turnOrder, playerSquad, enemySquad } = scene.battle
    return {
      actor: turnOrder[scene.currentTurnIndex].name as string,
      texts,
      health: Object.fromEntries(
        playerSquad.map((p: { name: string; stats: { currentHp: number } }) => [
          p.name,
          p.stats.currentHp,
        ]),
      ) as Record<string, number>,
      dragonHealth: enemySquad[0].stats.currentHp as number,
      dragonFullHealth: enemySquad[0].stats.maxHp as number,
      messages: (window as unknown as { fightMessages: string[] }).fightMessages,
    }
  })
}

/** The name in the warning on screen, such as who the POWER BALL is aimed at. */
function aimedAt(texts: string[], attack: string): string | null {
  const warning = texts.find((text) => text.startsWith(`${attack} aimed at `))
  return warning ? warning.split('\n')[0].replace(`${attack} aimed at `, '') : null
}

/** Ends the current turn by pressing a button, and waits for the next turn of the players. */
async function takeTurn(page: Page, press: () => Promise<void>): Promise<void> {
  // The next player's turn can begin before a wait for the phase to change is first looked at, so
  // the wait is for the battle to move on from this place in the turn order
  const place = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const scene = (window as any).game.scene.getScene('BattleScene')
      return `${scene.battle.turnCount}-${scene.currentTurnIndex}`
    })
  const before = await place()
  await press()
  await expect.poll(place).not.toBe(before)
  await waitForPlayerTurn(page)
}

/**
 * Moves the fight on to the plain hit before a later big attack. Playing through the earlier ones
 * takes most of the test's time without a graphics card, and the rules tests own their order.
 */
async function skipTo(page: Page, turn: number): Promise<void> {
  await page.evaluate((turn) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    scene.dragonFight = { turn, warning: null }
  }, turn)
}

/** Defends until a player's turn comes with this attack's warning on screen. */
async function waitForWarning(page: Page, attack: string) {
  for (let turns = 0; turns < 40; turns++) {
    const fight = await read(page)
    const target = aimedAt(fight.texts, attack)
    if (target) return { ...fight, target }
    await takeTurn(page, () => clickCanvas(page, DEFEND.x, DEFEND.y))
  }
  throw new Error(`No ${attack} warning`)
}

test('the sign gives the three tips in the designer’s words', async ({ page }) => {
  await enterMarsh(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const area = window.__TEST_EXPORTS__!.WorldSystem.getArea('shadow-marsh')!
    world.handleSignInteraction(
      area.interactables.find((item) => item.objectId === 'marsh-sign-dark-dragon'),
    )
  })
  await waitForScene(page, 'DialogScene')

  const pages = new Set<string>()
  await expect
    .poll(
      async () => {
        const shown = await page.evaluate(() => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { game } = window as any
          return game.scene.isActive('DialogScene')
            ? (game.scene.getScene('DialogScene').fullText as string)
            : null
        })
        if (shown === null) return true
        pages.add(shown)
        await clickCanvas(page, 640, 360)
        return false
      },
      { timeout: 60000 },
    )
    .toBe(true)

  expect([...pages].slice(-3)).toEqual([
    'Dodge his POWER BALL',
    'Make his SPIKES crash early!',
    'Hit his GIANT CLAW before it lands',
  ])
})

test('the one the Power Ball is aimed at dodges it with Defend’s button', async ({ page }) => {
  await startFight(page)
  let fight = await waitForWarning(page, 'POWER BALL')
  while (fight.actor !== fight.target) {
    expect(fight.texts).toContain('Defend')
    await takeTurn(page, () => clickCanvas(page, DEFEND.x, DEFEND.y))
    fight = await waitForWarning(page, 'POWER BALL')
  }
  expect(fight.texts).toContain('Dodge')
  const { target } = fight
  const health = fight.health[target]

  await takeTurn(page, () => clickCanvas(page, DEFEND.x, DEFEND.y))
  let after = await read(page)
  while (aimedAt(after.texts, 'POWER BALL')) {
    await takeTurn(page, () => clickCanvas(page, DEFEND.x, DEFEND.y))
    after = await read(page)
  }

  expect(after.messages).toContain(`${target} gets ready to dodge!`)
  expect(after.messages).toContain(`${target} dodged the POWER BALL!`)
  expect(after.health[target]).toBe(health)
})

test('hitting one group of spikes crashes them into him', async ({ page }) => {
  await startFight(page)
  await skipTo(page, 2)
  const fight = await waitForWarning(page, 'SPIKES')

  await takeTurn(page, async () => {
    await clickCanvas(page, ATTACK.x, ATTACK.y)
    await clickCanvas(page, RIGHT_SPIKES.x, RIGHT_SPIKES.y)
  })
  const after = await read(page)

  expect(after.dragonHealth).toBe(fight.dragonHealth - SPIKES_CRASH)
  expect(after.messages).toContain(
    `The SPIKES crashed and bounced back! Dark Dragon lost ${SPIKES_CRASH} HP!`,
  )
  expect(aimedAt(after.texts, 'SPIKES')).toBeNull()
})

test('one hit on the giant claw stops it', async ({ page }) => {
  await startFight(page)
  await skipTo(page, 4)
  const fight = await waitForWarning(page, 'GIANT CLAW')

  await takeTurn(page, async () => {
    await clickCanvas(page, ATTACK.x, ATTACK.y)
    await clickCanvas(page, CLAW.x, CLAW.y)
  })
  let after = await read(page)
  while (!after.messages.includes("Dark Dragon's GIANT CLAW was stopped!")) {
    await takeTurn(page, () => clickCanvas(page, DEFEND.x, DEFEND.y))
    after = await read(page)
  }

  expect(after.messages).toContain(`${fight.actor} hit the GIANT CLAW and stopped it!`)
  expect(after.dragonHealth).toBe(fight.dragonHealth)
  expect(after.health).toEqual(fight.health)
})

// Intent: a power-up strike can take the spikes or the claw as its target wherever an ordinary
// attack can. Source: the ask to settle how power-ups and Dark Dragon's tips work together.
test('a Fire power-up aimed at the spikes crashes them and leaves the bag', async ({ page }) => {
  await startFight(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(scene)
    const item = scene.cache.json
      .get('items-data')
      .find((i: { itemId: string }) => i.itemId === 'power-up-fire')
    GameStateManager.setGameState(scene, {
      ...state,
      inventory: { ...state.inventory, items: [{ item, quantity: 1 }] },
    })
  })
  await skipTo(page, 2)
  let fight = await waitForWarning(page, 'SPIKES')
  // Only a pet has the Power-ups button.
  while (fight.actor === 'Hero') {
    await takeTurn(page, () => clickCanvas(page, DEFEND.x, DEFEND.y))
    fight = await waitForWarning(page, 'SPIKES')
  }

  await takeTurn(page, async () => {
    await clickCanvas(page, POWER_UPS_BUTTON.x, POWER_UPS_BUTTON.y)
    await clickCanvas(page, FIRE_IN_TRAY.x, FIRE_IN_TRAY.y)
    await clickCanvas(page, RIGHT_SPIKES.x, RIGHT_SPIKES.y)
  })
  const after = await read(page)

  expect(after.dragonHealth).toBe(fight.dragonHealth - SPIKES_CRASH)
  expect(after.messages).toContain(
    `The SPIKES crashed and bounced back! Dark Dragon lost ${SPIKES_CRASH} HP!`,
  )
  const bag = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    return window.__TEST_EXPORTS__!.GameStateManager.getGameState(game).inventory.items
  })
  expect(bag).toEqual([])
})
