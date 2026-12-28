import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// The port this copy's lab server started on, which playwright.config.ts reads from its output.
const LAB_URL = `http://127.0.0.1:${process.env.LAB_PORT}/lab.html`
const SAVED = path.resolve('tests/e2e/fixtures/lab-draft')
const DRAWING = path.resolve('art-evaluation/our_drawings/fire_imp.png')
const savedDraft = JSON.parse(readFileSync(path.join(SAVED, 'draft.json'), 'utf8'))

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
    ['battle', path.join(SAVED, 'battle.png')],
    ['icon', path.join(SAVED, 'icon.png')],
    ['source', DRAWING],
  ]) {
    await page.route(`**/api/lab/drafts/*/${name}?*`, (route) => route.fulfill({ path: file }))
  }
  await page.goto(LAB_URL)
  await expect(page.getByRole('heading', { name: 'Monster Lab' })).toBeVisible()
}

test('reopening a drawing changes nothing until something is edited, and can be cancelled', async ({
  page,
}) => {
  await openLab(page, { entries: [entry(savedDraft)], unreadable: [] })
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
  const { species } = savedDraft
  const outside = {
    ...savedDraft,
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

test('the panels show the real numbers and change only what is edited', async ({ page }) => {
  const { species, customAbilities } = savedDraft
  const [first, ...others] = customAbilities
  const draft = {
    ...savedDraft,
    species: {
      ...species,
      baseStats: { ...species.baseStats, maxHp: 400, currentHp: 400 },
      abilities: [{ abilityId: 'gone-attack', learnAtLevel: 1 }, ...species.abilities.slice(1)],
    },
    customAbilities: [{ ...first, mpCost: 77 }, ...others],
  }
  await openLab(page, { entries: [entry(draft)], unreadable: [] })
  const stat = (name: string) =>
    page.locator('.stat').filter({ has: page.getByRole('slider', { name, exact: true }) })
  await expect(stat('Health').locator('output')).toHaveText('400')
  await expect(stat('Health')).toContainText('Too high')
  for (const [name, key] of [
    ['Attack', 'attack'],
    ['Defense', 'defense'],
    ['Speed', 'speed'],
  ]) {
    await expect(stat(name).locator('output')).toHaveText(String(species.baseStats[key]))
  }
  await expect(page.locator('#save')).toBeDisabled()

  await page.getByRole('slider', { name: 'Speed', exact: true }).fill('0')
  await expect(stat('Health').locator('output')).toHaveText('400')
  await expect(stat('Defense').locator('output')).toHaveText(String(species.baseStats.defense))

  const rows = page.locator('.attack-list li')
  const wrongRow = rows.filter({ hasText: first.name })
  await expect(wrongRow).toContainText('magic cost is 77')
  await wrongRow.getByRole('button', { name: 'Change' }).click()
  const builder = page.locator('form.panel')
  await expect(builder).toContainText('77 magic')
  await builder.getByLabel('Name').fill('New Name')
  await builder.getByRole('button', { name: 'Change it' }).click()
  const renamed = rows.filter({ hasText: 'New Name' })
  await expect(renamed).toContainText('magic cost is 77')

  await renamed.getByRole('button', { name: 'Change' }).click()
  const power = builder.getByRole('slider')
  const before = await power.inputValue()
  await power.fill(String(Number(before) - 5))
  await power.fill(before)
  await expect(builder.locator('.problem')).toBeHidden()
  await builder.getByRole('button', { name: 'Change it' }).click()
  await expect(renamed.locator('.problem')).toHaveCount(0)

  const gone = rows.filter({ hasText: 'gone-attack' })
  await expect(gone).toContainText('does not exist')
  await gone.getByRole('button', { name: 'Remove' }).click()
  await expect(page.locator('.limits')).not.toContainText('gone-attack')
  await expect(page.locator('.limits')).toContainText('not 400')
})

// Intent: the builder offers the battle's looks, and drafts saved without one
// still open as they were.
test('a built attack keeps the look chosen for it, and an older draft keeps its own', async ({
  page,
}) => {
  await openLab(page, { entries: [entry(savedDraft)], unreadable: [] })
  const rows = page.locator('.attack-list li')
  const builder = page.locator('form.panel')
  const [first] = savedDraft.customAbilities
  await expect(rows.filter({ hasText: first.name })).toContainText('Bonk!')
  await expect(page.locator('#save')).toBeDisabled()

  await rows.filter({ hasText: first.name }).getByRole('button', { name: 'Change' }).click()
  await expect(builder.getByLabel('Look')).toHaveValue('')
  await builder.getByLabel('Look').selectOption('lightning')
  await expect(builder).toContainText('You will see: Lightning strike')
  await builder.getByRole('button', { name: 'Change it' }).click()
  await expect(rows.filter({ hasText: first.name })).toContainText('Lightning strike')

  await rows.filter({ hasText: first.name }).getByRole('button', { name: 'Change' }).click()
  await expect(builder.getByLabel('Look')).toHaveValue('lightning')
  await builder.getByRole('button', { name: 'Change it' }).click()

  const request = page.waitForRequest((r) => r.method() === 'PUT')
  await page.locator('#save').click()
  const { draft } = (await request).postDataJSON()
  expect(draft.customAbilities[0].animation).toBe('lightning')
  expect(draft.customAbilities.slice(1)).toEqual(savedDraft.customAbilities.slice(1))
})
