import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  BossDefinition,
  Equipment,
  GameAreaDefinition,
  QuestDefinition,
} from '../../../src/models/types'
import { loadEquipmentData } from '../../../src/systems/EquipmentSystem'
import { giveEarnedGear } from '../../../src/systems/GearRewardSystem'
import { createInitialGameState } from '../../../src/systems/GameStateManager'
import { getShopInventory } from '../../../src/systems/ShopSystem'
import { loadQuestData } from '../../../src/systems/QuestSystem'
import { loadAreaData, loadBossData } from '../../../src/systems/WorldSystem'

// Intent: these twenty-six quests, bosses and chests each give their own piece of gear, once.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const DATA = path.resolve(__dirname, '../../../public/assets/data')
const read = <T>(file: string): T[] => JSON.parse(readFileSync(path.join(DATA, file), 'utf8'))

const QUESTS = {
  'slime-slayer': 'padded-tunic',
  'herbal-helper': 'travellers-charm',
  'monster-friendship': 'apprentice-robe',
  'forest-explorer': 'lucky-bandana',
  'fire-and-water': 'swift-anklet',
  'guardians-challenge': 'iron-great-helm',
  'crystal-depths': 'mage-robe',
}
const BOSSES = {
  thornwarden: 'iron-breastplate',
  elderwood: 'circlet-of-insight',
  dragonrockking: 'steel-war-helm',
  crystallix: 'steel-brigandine',
  emberlord: 'mythril-fortress-plate',
  pearlqueen: 'mythril-tiara',
  'dark-dragon': 'dragonscale-armor',
  umbralsovereign: 'crown-of-stars',
}
const CHESTS = {
  'forest-chest-1': 'wizards-hat',
  'caves-chest-1': 'enchanted-robe',
  'caves-chest-2': 'mana-crystal-pendant',
  'volcano-chest-1': 'mythril-charm',
  'volcano-chest-2': 'mythril-crown',
  'grotto-chest-1': 'mythril-arcane-vestments',
  'grotto-chest-2': 'ring-of-fortitude',
  'marsh-chest-1': 'champions-helm',
  'marsh-chest-2': 'guardian-plate',
  'marsh-chest-3': 'celestial-robe',
  'marsh-chest-4': 'amulet-of-the-cosmos',
}

describe('gear from quests, bosses and chests', () => {
  const quests = read<QuestDefinition>('quests.json')
  const bosses = read<BossDefinition>('bosses.json')
  const areas = read<GameAreaDefinition>('areas.json')

  beforeAll(() => {
    loadEquipmentData(read<Equipment>('equipment.json'))
    loadQuestData(quests)
    loadBossData(bosses)
    loadAreaData(areas)
  })

  const everything = () => ({
    ...createInitialGameState('Hero'),
    completedQuestIds: quests.map(({ questId }) => questId),
    defeatedBosses: bosses.map(({ bossId }) => bossId),
    openedChests: areas.flatMap(({ interactables }) => interactables.map((i) => i.objectId)),
  })

  it('gives each its own piece to a game that has done them all, and nothing the second time', () => {
    const { state, pieces } = giveEarnedGear(everything())
    const expected = [...Object.values(QUESTS), ...Object.values(BOSSES), ...Object.values(CHESTS)]
    expect(pieces.map(({ equipmentId }) => equipmentId).sort()).toEqual(expected.sort())
    expect(state.inventory.equipment).toEqual(pieces)
    expect(giveEarnedGear(state).pieces).toEqual([])
  })

  it.each([
    ['completedQuestIds', QUESTS],
    ['defeatedBosses', BOSSES],
    ['openedChests', CHESTS],
  ] as const)('matches each of %s to its piece', (done, table) => {
    for (const [id, piece] of Object.entries(table)) {
      const { pieces } = giveEarnedGear({ ...createInitialGameState('Hero'), [done]: [id] })
      expect(pieces.map(({ equipmentId }) => equipmentId)).toEqual([piece])
    }
  })

  it('leaves no piece of gear that neither the shop sells nor the game gives', () => {
    const sold = getShopInventory('village-shop')!
      .items.filter(({ type }) => type === 'equipment')
      .map(({ id }) => id)
    const given = giveEarnedGear(everything()).pieces.map(({ equipmentId }) => equipmentId)
    const all = read<Equipment>('equipment.json').map(({ equipmentId }) => equipmentId)
    expect([...sold, ...given].sort()).toEqual(all.sort())
  })

  it('gives no second copy of a piece the hero wears', () => {
    const start = createInitialGameState('Hero')
    const tunic = read<Equipment>('equipment.json').find((e) => e.equipmentId === 'padded-tunic')!
    const { pieces } = giveEarnedGear({
      ...start,
      completedQuestIds: ['slime-slayer'],
      player: { ...start.player, equipment: { ...start.player.equipment, armor: tunic } },
    })
    expect(pieces).toEqual([])
  })
})
