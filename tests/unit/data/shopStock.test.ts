import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Equipment, Item } from '../../../src/models/types'
import { loadEquipmentData } from '../../../src/systems/EquipmentSystem'
import { loadItemData } from '../../../src/systems/InventorySystem'
import {
  getAvailableShops,
  getShopInventory,
  getShopItemDetails,
  getShopStock,
} from '../../../src/systems/ShopSystem'

// Intent: everything in a shop's stock shows in its Buy list and can be bought.
// Source: a bug where the village shop's stock named a cap the game has no data for. The Buy list
// leaves such an entry out without a word, so the shop sold no helmet.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const DATA = path.resolve(__dirname, '../../../public/assets/data')
const read = <T>(file: string): T[] => JSON.parse(readFileSync(path.join(DATA, file), 'utf8'))

describe('shop stock', () => {
  beforeAll(() => {
    loadItemData(read<Item>('items.json'))
    loadEquipmentData(read<Equipment>('equipment.json'))
  })

  it('names only items and gear the game has', () => {
    const stock = getAvailableShops().flatMap((shopId) => getShopInventory(shopId)!.items)
    expect(stock).not.toEqual([])
    expect(stock.filter((entry) => !getShopItemDetails(entry)).map(({ id }) => id)).toEqual([])
  })

  it("adds each area's gear, priced as in the equipment data, and none of level 20", () => {
    const shop = getShopInventory('village-shop')!
    const gear = read<Equipment>('equipment.json')
    const areas = ['sunlit-village', 'whispering-forest', 'crystal-caves', 'volcanic-peak']
    const counts = areas.map(
      (_, index) =>
        getShopStock(shop, areas.slice(0, index + 1)).filter(({ type }) => type === 'equipment')
          .length,
    )
    expect(counts).toEqual([7, 13, 19, 24])

    const opened = shop.items.filter(({ areaId }) => areaId)
    for (const { id, buyPrice } of opened) {
      const piece = gear.find(({ equipmentId }) => equipmentId === id)!
      expect([id, buyPrice]).toEqual([id, piece.buyPrice])
      expect(piece.levelRequirement, id).toBeLessThan(20)
    }
  })
})
