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

  it("adds each area's gear, priced as in the equipment data, with five of level 20 from Shadow Marsh", () => {
    const shop = getShopInventory('village-shop')!
    const gear = read<Equipment>('equipment.json')
    // The gear sold before areas brought more, at the shop's own prices
    const first = 'wooden-sword wooden-staff wooden-bow leather-vest cloth-cap copper-ring'
    const added = {
      'sunlit-village': 'leather-headband',
      'whispering-forest': 'iron-sword iron-staff iron-bow iron-chainmail iron-helm iron-ring',
      'crystal-caves':
        'steel-sword steel-staff steel-bow steel-plate-armor steel-helm amulet-of-vitality',
      'volcanic-peak': 'mythril-sword mythril-staff mythril-bow mythril-mail mythril-helm',
      'shadow-marsh': 'blazeblade arcane-rod windcaller-bow helm-of-the-phoenix ring-of-eternity',
    }

    const areas: string[] = []
    const sold = first.split(' ')
    for (const [area, ids] of Object.entries(added)) {
      areas.push(area)
      sold.push(...ids.split(' '))
      const stock = getShopStock(shop, areas).filter(({ type }) => type === 'equipment')
      expect(stock.map(({ id }) => id).sort(), area).toEqual([...sold].sort())
    }

    for (const id of Object.values(added).join(' ').split(' ')) {
      const piece = gear.find(({ equipmentId }) => equipmentId === id)!
      expect([id, shop.items.find((item) => item.id === id)!.buyPrice]).toEqual([
        id,
        piece.buyPrice,
      ])
      const isLast = added['shadow-marsh'].split(' ').includes(id)
      expect(piece.levelRequirement === 20, id).toBe(isLast)
    }
  })
})
