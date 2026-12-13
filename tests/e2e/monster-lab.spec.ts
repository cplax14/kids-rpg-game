import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const STARTER = path.resolve('lab/starters/fireflamer')
const DRAWING = path.resolve('art-evaluation/our_drawings/fire_imp.png')
const starterDraft = JSON.parse(readFileSync(path.join(STARTER, 'draft.json'), 'utf8'))

const entry = (draft: unknown) => ({
  draft,
  origin: 'personal',
  hasStarter: false,
  hasSource: true,
  updatedAt: 1,
})

/** Answers for the lab's file endpoint, so no test reads or writes real drafts. */
async function openLab(page: Page, list: { entries: unknown[]; unreadable: unknown[] }) {
  await page.route('**/api/lab/drafts**', (route) => route.fulfill({ json: list }))
  for (const [name, file] of [
    ['battle', path.join(STARTER, 'battle.png')],
    ['icon', path.join(STARTER, 'icon.png')],
    ['source', DRAWING],
  ]) {
    await page.route(`**/api/lab/drafts/*/${name}?*`, (route) => route.fulfill({ path: file }))
  }
  await page.goto('http://127.0.0.1:3100/lab.html')
  await expect(page.getByRole('heading', { name: 'Monster Lab' })).toBeVisible()
}

test('reopening a drawing changes nothing until something is edited, and can be cancelled', async ({
  page,
}) => {
  await openLab(page, { entries: [entry(starterDraft)], unreadable: [] })
  const portrait = page.locator('.portrait img')
  const save = page.locator('#save')
  const reopen = page.getByRole('button', { name: 'Clean up the drawing again' })
  const saved = (await portrait.getAttribute('src')) ?? ''
  expect(saved).toContain('/battle')

  await reopen.click()
  await expect(page.locator('canvas.workbench')).toBeVisible()
  await expect(portrait).toHaveAttribute('src', saved)
  await expect(save).toBeDisabled()
  await page.getByRole('button', { name: 'Done with the drawing' }).click()
  await expect(portrait).toHaveAttribute('src', saved)
  await expect(save).toBeDisabled()

  await reopen.click()
  const flip = page.getByLabel('Flip it to look right')
  await flip.check()
  await expect(portrait).toHaveAttribute('src', /^data:/)
  await expect(save).toBeEnabled()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(portrait).toHaveAttribute('src', saved)
  await expect(save).toBeDisabled()

  await flip.check()
  await expect(portrait).toHaveAttribute('src', /^data:/)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(portrait).toHaveAttribute('src', saved)
  await expect(save).toBeDisabled()
  await expect(page.locator('canvas.workbench')).toHaveCount(0)

  await reopen.click()
  await flip.check()
  await page.locator('#monster-name').fill('Blaze')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(portrait).toHaveAttribute('src', saved)
  await expect(page.locator('#monster-name')).toHaveValue('Blaze')
  await expect(save).toBeEnabled()
})

test('shows what no longer fits and which drafts cannot be opened', async ({ page }) => {
  const { species } = starterDraft
  const outside = {
    ...starterDraft,
    species: { ...species, baseStats: { ...species.baseStats, attack: 999 } },
  }
  await openLab(page, {
    entries: [entry(outside)],
    unreadable: [{ id: 'lost-blob', problem: 'The saved file for "lost-blob" cannot be read' }],
  })
  await expect(page.getByRole('button', { name: /Fireflamer.*needs a fix/ })).toBeVisible()
  await expect(page.locator('.limits')).toContainText(/Attack must be between \d+ and \d+, not 999/)
  await expect(page.getByRole('alert')).toContainText('lost-blob')
  await expect(page.getByRole('alert')).toContainText('cannot be read')

  await page.getByRole('slider', { name: 'Attack', exact: true }).fill('0')
  await expect(page.locator('.limits')).toHaveCount(0)
})

test('naming a monster after building an attack keeps the attack editable', async ({ page }) => {
  await openLab(page, { entries: [], unreadable: [] })
  await page.getByRole('button', { name: 'Build a new one' }).click()
  const builder = page.locator('form.panel')
  await builder.getByLabel('Name').fill('Strike')
  await builder.getByRole('button', { name: 'Add it' }).click()
  await page.locator('#monster-name').fill('Shadow')

  const rows = page.locator('.attack-list li')
  await rows.filter({ hasText: 'Strike' }).getByRole('button', { name: 'Change' }).click()
  await builder.getByLabel('Name').fill('Big Strike')
  await builder.getByRole('button', { name: 'Change it' }).click()
  await rows.filter({ hasText: 'Tackle' }).getByRole('button', { name: 'Remove' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Big Strike')
  await expect(rows.getByRole('button', { name: 'Change' })).toBeVisible()

  const request = page.waitForRequest((r) => r.method() === 'PUT')
  await page.locator('#save').click()
  const { draft } = (await request).postDataJSON()
  expect(draft.species.speciesId).toBe('shadow')
  expect(draft.customAbilities).toMatchObject([
    { abilityId: 'shadow-strike-2', name: 'Big Strike' },
  ])
})
