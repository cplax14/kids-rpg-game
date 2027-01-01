/** Where each picture sits in `assets/ui/menu-icons.png`, eight to a row. */
export const MENU_ICONS = [
  'potion-small', 'potion-medium', 'potion-large', 'potion-full', 'ether-small', 'ether-medium', 'ether-large', 'antidote',
  'wake-herb', 'remedy', 'power-seed', 'shield-seed', 'speed-berry', 'elixir', 'capture-capsule', 'super-capsule',
  'ultra-capsule', 'master-capsule', 'stardust-charm', 'trait-crystal', 'mutation-catalyst', 'harmony-bell', 'monster-treat', 'flame-shard',
  'aqua-shard', 'earth-shard', 'wind-shard', 'monster-bone', 'soft-fur', 'old-key', 'chest', 'sword',
  'paw', 'book', 'scroll', 'cup', 'cog', 'disk', 'coin', 'stardust',
] as const

export type MenuIcon = (typeof MENU_ICONS)[number]

export const MENU_ICON_SHEET = 'menu-icons'
export const MENU_ICON_SIZE = 64

/** An item's picture. A power-up's is the one the fight already loads, under the item's own id. */
export function itemPicture(itemId: string): { key: string; frame?: number } {
  if (itemId.startsWith('power-up-')) return { key: itemId }
  return { key: MENU_ICON_SHEET, frame: MENU_ICONS.indexOf(itemId as MenuIcon) }
}
