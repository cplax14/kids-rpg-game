import { test, expect } from '@playwright/test'
import { outside, overlaps, sceneBoxes, signIn, waitForScene } from './game-helpers'

/**
 * Intent: on the title screen a signed-in player's name and the cloud mark beside it never cover
 * each other, for a short name and for one long enough to be cut with dots.
 * Source: a bug where the cloud mark lay over the end of any name of about ten letters or more.
 */

// The game is drawn without a graphics card, and loading it takes most of the time.
test.slow()

for (const { name, shown } of [
  { name: 'Robin', shown: 'Robin' },
  { name: 'Maximilian Wolfgang', shown: 'Maximilian W...' },
]) {
  test(`shows ${name} and the cloud mark side by side`, async ({ page }) => {
    await signIn(page, (route) => route.fulfill({ json: [] }), name)
    await page.goto('/')
    await waitForScene(page, 'TitleScene')
    const boxes = () => sceneBoxes(page, 'TitleScene')
    await expect.poll(async () => (await boxes()).map(({ text }) => text)).toContain(shown)

    const texts = await boxes()
    const player = texts.find(({ text }) => text === shown)!
    const cloud = texts.find(({ text }) => text === '☁️')!
    expect(
      overlaps(player, cloud),
      `name ends at ${player.right}, cloud starts at ${cloud.left}`,
    ).toBe(false)
    const screen = { left: 0, right: 1280, top: 0, bottom: 720 }
    expect(outside(player, screen), 'the name is cut off').toBe(false)
    expect(outside(cloud, screen), 'the cloud mark is cut off').toBe(false)
  })
}
