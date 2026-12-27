import { test, expect } from '@playwright/test'
import {
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  expectAllReadable,
  pickedFromBattleList,
  QUICK_FIGHT,
  setFightSpeed,
  startFullTeamFight,
  waitForPlayerTurn,
  withRolls,
} from './game-helpers'

/**
 * Intent: the battle Capture list shows every capsule and Back, throws the capsule that is
 * clicked, and closes as soon as one is picked.
 * Source: a bug where the list stayed open, over the team, while the capsule flew.
 */

test('The battle Capture list throws the capsule that is clicked and closes at once', async ({
  page,
}) => {
  // This fight is drawn without a graphics card.
  test.slow()

  const { capsules } = await startFullTeamFight(page, 1)
  expect(capsules.length).toBeGreaterThan(1)

  for (const { id, name } of capsules) {
    await clickBattleCommand(page, 'capture')
    const texts = await battleListTexts(page)
    expect(texts.map(({ text }) => text)).toEqual(
      expect.arrayContaining([...capsules.map((capsule) => capsule.name), '< Back']),
    )
    expectAllReadable(texts)

    // Held, since the next turn would close the list in any case.
    await setFightSpeed(page, 0)
    // No capsule catches on a roll this high, so the fight goes on for the next one.
    await withRolls(page, [0.99, 0.99], () => clickBattleListText(page, name))
    expect(await pickedFromBattleList(page), `the capsule picked by clicking ${name}`).toBe(id)
    expect(await battleListTexts(page), `the list after picking ${name}`).toEqual([])
    await setFightSpeed(page, QUICK_FIGHT)
    await waitForPlayerTurn(page)
  }
})
