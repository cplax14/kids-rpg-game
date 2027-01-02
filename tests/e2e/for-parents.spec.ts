/**
 * Intent: a parent reaches the For parents page from the title screen, and can stop the counting
 * on that device there.
 */
import { test, expect } from '@playwright/test'
import { waitForScene, clickCanvas } from './game-helpers'
import { COUNTING_OFF_KEY } from '../../src/analytics/countingChoice'

test('the title screen opens the For parents page, whose switch is remembered', async ({
  page,
}) => {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')

  const opened = page.waitForEvent('popup')
  await clickCanvas(page, 640, 515) // For parents
  const parents = await opened
  const box = parents.getByRole('checkbox', { name: 'Do not count play on this device' })
  const stored = () => parents.evaluate((key) => localStorage.getItem(key), COUNTING_OFF_KEY)

  await expect(box).not.toBeChecked()
  await expect(parents.getByRole('status')).toHaveText('')
  await box.check()
  expect(await stored()).toBe('1')
  await parents.reload()
  await expect(box).toBeChecked()
  await box.uncheck()
  expect(await stored()).toBeNull()
})
