import type { Item, Equipment, Inventory, PlayerCharacter } from '../models/types'
import { getItem } from './InventorySystem'
import { getEquipment } from './EquipmentSystem'

// ── Shop Types ──

export interface ShopItem {
  readonly id: string
  readonly type: 'item' | 'equipment'
  readonly buyPrice: number
  readonly sellPrice: number
  /** The area a player must have visited for the shop to stock this. Without one it always does. */
  readonly areaId?: string
}

export interface ShopInventory {
  readonly shopId: string
  readonly items: ReadonlyArray<ShopItem>
  readonly buyMultiplier: number
  readonly sellMultiplier: number
}

// ── Shop Definitions ──

const SHOP_INVENTORIES: Readonly<Record<string, ShopInventory>> = {
  'village-shop': {
    shopId: 'village-shop',
    items: [
      // Consumables
      { id: 'potion-small', type: 'item', buyPrice: 50, sellPrice: 25 },
      { id: 'potion-medium', type: 'item', buyPrice: 150, sellPrice: 75 },
      { id: 'ether-small', type: 'item', buyPrice: 80, sellPrice: 40 },
      { id: 'antidote', type: 'item', buyPrice: 40, sellPrice: 20 },
      { id: 'wake-herb', type: 'item', buyPrice: 40, sellPrice: 20 },
      { id: 'capture-capsule', type: 'item', buyPrice: 100, sellPrice: 50 },
      { id: 'super-capsule', type: 'item', buyPrice: 300, sellPrice: 150 },
      // Power-ups
      { id: 'power-up-fire', type: 'item', buyPrice: 150, sellPrice: 75 },
      { id: 'power-up-lightning', type: 'item', buyPrice: 150, sellPrice: 75 },
      { id: 'power-up-plant', type: 'item', buyPrice: 150, sellPrice: 75 },
      { id: 'power-up-speed', type: 'item', buyPrice: 120, sellPrice: 60 },
      { id: 'power-up-strength', type: 'item', buyPrice: 120, sellPrice: 60 },
      { id: 'power-up-size', type: 'item', buyPrice: 150, sellPrice: 75 },
      { id: 'power-up-copy', type: 'item', buyPrice: 150, sellPrice: 75 },
      // Starter equipment
      { id: 'wooden-sword', type: 'equipment', buyPrice: 120, sellPrice: 60 },
      { id: 'wooden-staff', type: 'equipment', buyPrice: 120, sellPrice: 60 },
      { id: 'wooden-bow', type: 'equipment', buyPrice: 150, sellPrice: 75 },
      { id: 'leather-vest', type: 'equipment', buyPrice: 100, sellPrice: 50 },
      { id: 'cloth-cap', type: 'equipment', buyPrice: 80, sellPrice: 40 },
      { id: 'copper-ring', type: 'equipment', buyPrice: 200, sellPrice: 100 },
      { id: 'leather-headband', type: 'equipment', buyPrice: 100, sellPrice: 50 },
      // Gear the shop gets in as the player reaches new areas, at the prices in equipment.json
      {
        id: 'iron-sword',
        type: 'equipment',
        buyPrice: 400,
        sellPrice: 200,
        areaId: 'whispering-forest',
      },
      {
        id: 'iron-staff',
        type: 'equipment',
        buyPrice: 450,
        sellPrice: 225,
        areaId: 'whispering-forest',
      },
      {
        id: 'iron-bow',
        type: 'equipment',
        buyPrice: 500,
        sellPrice: 250,
        areaId: 'whispering-forest',
      },
      {
        id: 'iron-chainmail',
        type: 'equipment',
        buyPrice: 450,
        sellPrice: 225,
        areaId: 'whispering-forest',
      },
      {
        id: 'iron-helm',
        type: 'equipment',
        buyPrice: 350,
        sellPrice: 175,
        areaId: 'whispering-forest',
      },
      {
        id: 'iron-ring',
        type: 'equipment',
        buyPrice: 400,
        sellPrice: 200,
        areaId: 'whispering-forest',
      },
      {
        id: 'steel-sword',
        type: 'equipment',
        buyPrice: 1000,
        sellPrice: 500,
        areaId: 'crystal-caves',
      },
      {
        id: 'steel-staff',
        type: 'equipment',
        buyPrice: 1100,
        sellPrice: 550,
        areaId: 'crystal-caves',
      },
      {
        id: 'steel-bow',
        type: 'equipment',
        buyPrice: 1200,
        sellPrice: 600,
        areaId: 'crystal-caves',
      },
      {
        id: 'steel-plate-armor',
        type: 'equipment',
        buyPrice: 1200,
        sellPrice: 600,
        areaId: 'crystal-caves',
      },
      {
        id: 'steel-helm',
        type: 'equipment',
        buyPrice: 900,
        sellPrice: 450,
        areaId: 'crystal-caves',
      },
      {
        id: 'amulet-of-vitality',
        type: 'equipment',
        buyPrice: 1200,
        sellPrice: 600,
        areaId: 'crystal-caves',
      },
      {
        id: 'mythril-sword',
        type: 'equipment',
        buyPrice: 2800,
        sellPrice: 1400,
        areaId: 'volcanic-peak',
      },
      {
        id: 'mythril-staff',
        type: 'equipment',
        buyPrice: 3000,
        sellPrice: 1500,
        areaId: 'volcanic-peak',
      },
      {
        id: 'mythril-bow',
        type: 'equipment',
        buyPrice: 3200,
        sellPrice: 1600,
        areaId: 'volcanic-peak',
      },
      {
        id: 'mythril-mail',
        type: 'equipment',
        buyPrice: 3000,
        sellPrice: 1500,
        areaId: 'volcanic-peak',
      },
      {
        id: 'mythril-helm',
        type: 'equipment',
        buyPrice: 2500,
        sellPrice: 1250,
        areaId: 'volcanic-peak',
      },
      {
        id: 'blazeblade',
        type: 'equipment',
        buyPrice: 7500,
        sellPrice: 3750,
        areaId: 'shadow-marsh',
      },
      {
        id: 'arcane-rod',
        type: 'equipment',
        buyPrice: 8000,
        sellPrice: 4000,
        areaId: 'shadow-marsh',
      },
      {
        id: 'windcaller-bow',
        type: 'equipment',
        buyPrice: 7000,
        sellPrice: 3500,
        areaId: 'shadow-marsh',
      },
      {
        id: 'helm-of-the-phoenix',
        type: 'equipment',
        buyPrice: 6000,
        sellPrice: 3000,
        areaId: 'shadow-marsh',
      },
      {
        id: 'ring-of-eternity',
        type: 'equipment',
        buyPrice: 8000,
        sellPrice: 4000,
        areaId: 'shadow-marsh',
      },
    ],
    buyMultiplier: 1.0,
    sellMultiplier: 0.5,
  },
}

// ── Shop Queries ──

export function getShopInventory(shopId: string): ShopInventory | undefined {
  return SHOP_INVENTORIES[shopId]
}

/** What a shop has in for a player who has visited these areas. */
export function getShopStock(
  shop: ShopInventory,
  visitedAreas: ReadonlyArray<string>,
): ReadonlyArray<ShopItem> {
  return shop.items.filter(({ areaId }) => !areaId || visitedAreas.includes(areaId))
}

/** Whether a first visit to this area brings new stock to a shop. */
export function opensNewStock(shop: ShopInventory, areaId: string): boolean {
  return shop.items.some((item) => item.areaId === areaId)
}

export function calculateBuyPrice(shopItem: ShopItem, shop: ShopInventory): number {
  return Math.floor(shopItem.buyPrice * shop.buyMultiplier)
}

export function calculateSellPrice(shopItem: ShopItem, shop: ShopInventory): number {
  return Math.floor(shopItem.sellPrice * shop.sellMultiplier)
}

export function calculateItemSellPrice(item: Item, shop: ShopInventory): number {
  return Math.floor(item.sellPrice * shop.sellMultiplier)
}

export function calculateEquipmentSellPrice(equipment: Equipment, shop: ShopInventory): number {
  return Math.floor(equipment.sellPrice * shop.sellMultiplier)
}

export function canAfford(player: PlayerCharacter, price: number): boolean {
  return player.gold >= price
}

export function hasInventorySpace(inventory: Inventory): boolean {
  return inventory.items.length < inventory.maxSlots
}

// ── Shop Item Details ──

export function getShopItemDetails(
  shopItem: ShopItem,
): { readonly name: string; readonly description: string } | null {
  if (shopItem.type === 'item') {
    const item = getItem(shopItem.id)
    if (!item) return null
    return { name: item.name, description: item.description }
  } else {
    const equipment = getEquipment(shopItem.id)
    if (!equipment) return null
    return { name: equipment.name, description: equipment.description }
  }
}

export function getAvailableShops(): ReadonlyArray<string> {
  return Object.keys(SHOP_INVENTORIES)
}
