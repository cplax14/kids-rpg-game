import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Item } from '../../../src/models/types'
import { getShopInventory } from '../../../src/systems/ShopSystem'

// Intent: each power-up can be found in a chest, bought in a shop and won from a boss.
// Source: the answer on where power-ups come from: chests, shops and bosses, carried in the bag.
// The list is the seven the tray holds, with Size and Copy from the ask that added them.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../public/assets/data', file), 'utf8'))

interface Drop {
  itemId: string
}

const EVERY_POWER_UP = [
  'power-up-copy',
  'power-up-fire',
  'power-up-lightning',
  'power-up-plant',
  'power-up-size',
  'power-up-speed',
  'power-up-strength',
]

const powerUpsIn = (drops: Drop[]) =>
  [...new Set(drops.map(({ itemId }) => itemId).filter((id) => id.startsWith('power-up-')))].sort()

describe('where power-ups come from', () => {
  it('are bag items of their own kind', () => {
    const items = read<Item[]>('items.json').filter(({ category }) => category === 'power_up')
    expect(items.map(({ itemId }) => itemId).sort()).toEqual(EVERY_POWER_UP)
  })

  it('are all in chests', () => {
    const areas =
      read<{ interactables: { type: string; contents?: { items?: Drop[] } }[] }[]>('areas.json')
    const drops = areas
      .flatMap((area) => area.interactables)
      .filter(({ type }) => type === 'chest')
      .flatMap(({ contents }) => contents?.items ?? [])
    expect(powerUpsIn(drops)).toEqual(EVERY_POWER_UP)
  })

  it('are all sold in the village shop', () => {
    const stock = getShopInventory('village-shop')!.items
    expect(powerUpsIn(stock.map(({ id }) => ({ itemId: id })))).toEqual(EVERY_POWER_UP)
  })

  it('are all boss rewards', () => {
    const bosses = read<{ rewards: { guaranteedItems: Drop[] } }[]>('bosses.json')
    expect(powerUpsIn(bosses.flatMap((boss) => boss.rewards.guaranteedItems))).toEqual(
      EVERY_POWER_UP,
    )
  })
})
