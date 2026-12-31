import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  answer,
  clickText,
  markTutorialComplete,
  readToTheEnd,
  sceneBoxes,
  startNewGame,
  talkTo,
  waitForScene,
} from './game-helpers'

/**
 * Intent: a villager offers a quest only when the player has finished the quests it depends on,
 * matching the marker over the villager's head.
 * Source: a bug where a new player could take all eight quests from the villagers' dialogs in a row,
 * while the marker over each villager followed the order of the quests.
 */

const QUEST_NAMES: string[] = JSON.parse(
  readFileSync('public/assets/data/quests.json', 'utf8'),
).map(({ name }: { name: string }) => name)

/** The story's quests in order: id, name, the guide's offer and the answer that takes it. */
const STORY = [
  ['slime-slayer', 'Slime Slayer', 'Slime Slayer (Lv.1)', "I'll handle it!"],
  ['forest-explorer', 'Forest Explorer', 'Forest Explorer (Lv.3)', "I'll explore it!"],
  [
    'guardians-challenge',
    "Guardian's Challenge",
    "Guardian's Challenge (Lv.5)",
    "I'll challenge it!",
  ],
  ['crystal-depths', 'Crystal Depths', 'Crystal Depths (Lv.8)', "I'll find them!"],
] as const

/**
 * Makes these the quests the player has finished, with none taken, and redraws the markers. The
 * player is level 3, which the rewards of the story's quests bring by the time the last one opens:
 * a quest more than five levels above the player waits too.
 */
async function finishQuests(page: Page, questIds: string[]): Promise<void> {
  await page.evaluate((completedQuestIds) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      player: { ...state.player, level: 3 },
      activeQuests: [],
      completedQuestIds,
    })
    game.scene.getScene('WorldScene').updateNpcQuestIndicators()
  }, questIds)
}

const markerOver = (page: Page, npcId: string): Promise<string | null> =>
  page.evaluate((npcId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { npcs } = (window as any).game.scene.getScene('WorldScene')
    const npc = npcs.find((npc: { getNpcId(): string }) => npc.getNpcId() === npcId)
    return npc.questIndicator?.text ?? null
  }, npcId)

/** Asks a villager for quests, looks through every page of them and answers the names on offer. */
async function askForQuests(page: Page, npcId: string, question: string): Promise<string[]> {
  await talkTo(page, npcId)
  await answer(page, question)
  await readToTheEnd(page)
  const onPage = async () => (await sceneBoxes(page, 'DialogScene')).map(({ text }) => text)
  const shown = await onPage()
  if (shown.includes('More quests...')) {
    await answer(page, 'More quests...')
    await readToTheEnd(page)
    shown.push(...(await onPage()))
  }
  return QUEST_NAMES.filter((name) => shown.some((text) => text.includes(name)))
}

/** Reads the villager's last words and leaves. */
async function sayGoodbye(page: Page): Promise<void> {
  await readToTheEnd(page)
  await page.keyboard.press('Space')
  await waitForScene(page, 'WorldScene')
}

/** The village goes on but is not drawn: without a graphics card each frame of it takes so long. */
const hideVillage = (page: Page): Promise<void> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).game.scene.getScene('WorldScene').scene.setVisible(false)
  })

test('the guide offers each story quest once the one before it is finished, as the marker says', async ({
  page,
}) => {
  await startNewGame(page)
  await hideVillage(page)
  // Monster Friendship waits for no other quest, so finishing it first leaves only the story.
  const finished: string[] = ['monster-friendship']
  for (const [questId, name, choice, take] of STORY) {
    await finishQuests(page, finished)
    expect(await markerOver(page, 'guide'), `with ${finished} finished`).toBe('!')
    expect(await askForQuests(page, 'guide', 'Any quests for me?')).toEqual([name])
    await answer(page, choice)
    await answer(page, take)
    await sayGoodbye(page)

    expect(await markerOver(page, 'guide'), `with ${questId} taken`).toBe('?')
    expect(await askForQuests(page, 'guide', 'Any quests for me?')).toEqual([])
    await answer(page, 'No new quests right now')
    await waitForScene(page, 'WorldScene')
    finished.push(questId)
  }

  await finishQuests(page, finished)
  expect(await markerOver(page, 'guide')).toBeNull()
  expect(await askForQuests(page, 'guide', 'Any quests for me?')).toEqual([])
  await answer(page, 'All quests completed!')
})

test('the shopkeeper keeps Fire and Water until Slime Slayer is finished', async ({ page }) => {
  await startNewGame(page)
  await hideVillage(page)
  expect(await askForQuests(page, 'shopkeeper', 'Any work available?')).toEqual(['Supply Run'])
  await answer(page, 'Maybe later')
  await sayGoodbye(page)

  await finishQuests(page, ['slime-slayer'])
  expect(await askForQuests(page, 'shopkeeper', 'Any work available?')).toEqual([
    'Fire and Water',
    'Supply Run',
  ])
})

// Source: a bug where the map kept the old marker and quest box after a quest was abandoned in
// the menu, until the next talk redrew them.
test('a quest abandoned in the menu is on offer again, as the marker says at once', async ({
  page,
}) => {
  await startNewGame(page)
  await hideVillage(page)
  await markTutorialComplete(page, 'tutorial-first-menu')
  await finishQuests(page, ['monster-friendship'])
  expect(await askForQuests(page, 'guide', 'Any quests for me?')).toEqual(['Slime Slayer'])
  await answer(page, 'Slime Slayer (Lv.1)')
  await answer(page, "I'll handle it!")
  await sayGoodbye(page)
  const onMap = async () => (await sceneBoxes(page, 'WorldScene')).map(({ text }) => text)
  expect(await markerOver(page, 'guide')).toBe('?')
  expect(await onMap()).toContain('Slime Slayer')

  await page.keyboard.press('Escape')
  await waitForScene(page, 'MenuScene')
  for (const text of ['Quests', 'Slime Slayer', 'Abandon Quest', 'Close']) {
    await clickText(page, text)
  }
  await waitForScene(page, 'WorldScene')
  expect(await markerOver(page, 'guide')).toBe('!')
  expect(await onMap()).not.toContain('Slime Slayer')
  expect(await askForQuests(page, 'guide', 'Any quests for me?')).toEqual(['Slime Slayer'])
})

// Source: a bug where a finished quest left the map's quest list before it was turned in, so only
// the marker over a villager still told of it.
test('a finished quest stays on the map list, ready to turn in, until it is turned in', async ({
  page,
}) => {
  await startNewGame(page)
  await hideVillage(page)
  for (const [choice, take] of [
    ['Monster Friendship (Lv.1)', "I'll visit her!"],
    ['Slime Slayer (Lv.1)', "I'll handle it!"],
  ]) {
    await talkTo(page, 'guide')
    await answer(page, 'Any quests for me?')
    await answer(page, choice)
    await answer(page, take)
    await sayGoodbye(page)
  }
  /** The list's quests and ready lines, from the top down. */
  const onList = async () =>
    (await sceneBoxes(page, 'WorldScene'))
      .filter(({ text }) => [...QUEST_NAMES, '✓ Ready to turn in!'].includes(text))
      .sort((a, b) => a.top - b.top)
      .map(({ text }) => text)
  expect(await onList()).toEqual(['Monster Friendship', 'Slime Slayer'])

  await talkTo(page, 'evolution-sage')
  await answer(page, 'Maybe later')
  await sayGoodbye(page)
  expect(await onList()).toEqual(['Monster Friendship', '✓ Ready to turn in!', 'Slime Slayer'])

  await talkTo(page, 'evolution-sage')
  await answer(page, 'Turn in Monster Friendship quest')
  await readToTheEnd(page)
  await page.keyboard.press('Space')
  // The reward screen takes a key only once its rewards are all shown.
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { keyboard } = (window as any).game.scene.getScene('DialogScene').input
    return keyboard.listenerCount('keydown') > 0
  })
  await sayGoodbye(page)
  expect(await onList()).toEqual(['Slime Slayer'])
})
