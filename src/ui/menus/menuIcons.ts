/** Where each picture sits in `assets/ui/menu-icons.png`, eight to a row. */
export const MENU_ICONS = [
  'potion-small', 'potion-medium', 'potion-large', 'potion-full', 'ether-small', 'ether-medium', 'ether-large', 'antidote',
  'wake-herb', 'remedy', 'power-seed', 'shield-seed', 'speed-berry', 'elixir', 'capture-capsule', 'super-capsule',
  'ultra-capsule', 'master-capsule', 'stardust-charm', 'trait-crystal', 'mutation-catalyst', 'harmony-bell', 'monster-treat', 'flame-shard',
  'aqua-shard', 'earth-shard', 'wind-shard', 'monster-bone', 'soft-fur', 'old-key', 'chest', 'sword',
  'paw', 'book', 'scroll', 'cup', 'cog', 'disk', 'coin', 'stardust',
  // Every piece of gear, by its equipmentId
  'wooden-sword', 'wooden-staff', 'wooden-bow', 'iron-sword', 'iron-staff',
  'iron-bow', 'steel-sword', 'steel-staff', 'steel-bow', 'mythril-sword',
  'mythril-staff', 'mythril-bow', 'blazeblade', 'arcane-rod', 'windcaller-bow',
  'leather-vest', 'padded-tunic', 'apprentice-robe', 'iron-chainmail', 'iron-breastplate',
  'mage-robe', 'steel-plate-armor', 'steel-brigandine', 'enchanted-robe', 'mythril-mail',
  'mythril-fortress-plate', 'mythril-arcane-vestments', 'dragonscale-armor', 'celestial-robe', 'guardian-plate',
  'cloth-cap', 'leather-headband', 'lucky-bandana', 'iron-helm', 'iron-great-helm',
  'wizards-hat', 'steel-helm', 'steel-war-helm', 'circlet-of-insight', 'mythril-helm',
  'mythril-crown', 'mythril-tiara', 'helm-of-the-phoenix', 'crown-of-stars', 'champions-helm',
  'copper-ring', 'travellers-charm', 'iron-ring', 'swift-anklet', 'amulet-of-vitality',
  'mana-crystal-pendant', 'mythril-charm', 'ring-of-fortitude', 'amulet-of-the-cosmos', 'ring-of-eternity',
] as const

export type MenuIcon = (typeof MENU_ICONS)[number]

export const MENU_ICON_SHEET = 'menu-icons'
export const MENU_ICON_SIZE = 64

/** The picture of an item or a piece of gear. A power-up's is the one the fight already loads, under the item's own id. */
export function itemPicture(itemId: string): { key: string; frame?: number } {
  if (itemId.startsWith('power-up-')) return { key: itemId }
  return { key: MENU_ICON_SHEET, frame: MENU_ICONS.indexOf(itemId as MenuIcon) }
}
