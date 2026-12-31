import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Events: {
      EventEmitter: class {
        emit() {}
      },
    },
  },
}))

import { getMonsterBattleKey } from '../../../src/config/spriteMapping'
import { BattleScene, type BattleSceneData } from '../../../src/scenes/BattleScene'
import type { Item, MonsterSpecies } from '../../../src/models/types'
import { createBattle } from '../../../src/systems/CombatSystem'
import { createInitialGameState, type GameState } from '../../../src/systems/GameStateManager'
import { loadAbilityData, loadSpeciesData } from '../../../src/systems/MonsterSystem'
import { createLabBattle, createPracticeState, LAB_TEXTURES } from '../../../lab/battle/setupBattle'
import { createDraft, draftAttacks } from '../../../lab/shared/draft'
import { PROJECT_ROOT, rules } from './fixtures'

const readData = <T>(file: string): T[] =>
  JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'public/assets/data', file), 'utf8'))
const species = readData<MonsterSpecies>('monsters.json')
const items = readData<Item>('items.json')
const flamepup = species.find((s) => s.speciesId === 'flamepup') as MonsterSpecies

const SAVES = { 'kids-rpg:save-slot-0': '{"playerName":"Real save"}' }
const saved = new Map<string, string>()
const storage = {
  getItem: vi.fn((key: string) => saved.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => void saved.set(key, value)),
  removeItem: vi.fn((key: string) => void saved.delete(key)),
  clear: vi.fn(() => saved.clear()),
}
const network = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  saved.clear()
  Object.entries(SAVES).forEach(([key, value]) => saved.set(key, value))
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('fetch', network)
  loadSpeciesData(species)
  loadAbilityData(readData('abilities.json'))
})

afterEach(() => vi.unstubAllGlobals())

function labBattle(onBattleExit?: BattleSceneData['onBattleExit']): BattleSceneData {
  const draft = createDraft(rules, 'Blob', () => false)
  const hero = {
    species: draft.species,
    attacks: draftAttacks(rules, draft),
    image: {} as HTMLImageElement,
  }
  return createLabBattle(hero, { species: flamepup }, 10, onBattleExit)
}

/** The real scene, with drawing, sound and waiting replaced by stand-ins. */
function sceneFor(data: BattleSceneData, state: GameState) {
  const registry = new Map<string, unknown>()
  const start = vi.fn()
  const hud = {
    hideCommandMenu: vi.fn(),
    showMessage: vi.fn(() => Promise.resolve()),
    updatePlayerStats: vi.fn(),
    updateEnemyStats: vi.fn(),
    destroy: vi.fn(),
  }
  const scene = Object.assign(Object.create(BattleScene.prototype), {
    sceneData: data,
    battle: createBattle(data.playerCombatants, data.enemyCombatants),
    hud,
    areaId: data.areaId,
    // Nothing is on screen here, so there is no picture for Size to redraw.
    drawnSizes: new Map(),
    playerSprites: [],
    enemySprites: [],
    enemyPositions: [],
    registry: {
      get: (key: string) => registry.get(key),
      set: (key: string, value: unknown) => registry.set(key, value),
    },
    cameras: {
      main: {
        flash: vi.fn(),
        shake: vi.fn(),
        fadeOut: vi.fn(),
        once: (_event: string, done: () => void) => done(),
      },
    },
    time: { delayedCall: (_ms: number, done: () => void) => done() },
    scene: { start },
  })
  registry.set('gameState', state)
  return { scene, start }
}

// Intent: a practice fight goes back to the lab and never touches a saved game, while a normal fight
// moves on in the game. Source: the Monster Lab section of README.md.
const endings = [
  ['victory', 'handleVictory', 'WorldScene'],
  ['defeat', 'handleDefeat', 'DefeatRecoveryScene'],
  ['fled', 'handleFlee', 'WorldScene'],
] as const

describe('a lab fight', () => {
  it.each(endings)(
    'that ends in %s goes back to the lab and touches no save',
    async (result, end) => {
      const onBattleExit = vi.fn()
      const { scene, start } = sceneFor(labBattle(onBattleExit), createPracticeState(items))
      scene[end]()
      await vi.waitFor(() => expect(onBattleExit).toHaveBeenCalledExactlyOnceWith(result))

      expect(start).not.toHaveBeenCalled()
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(storage.removeItem).not.toHaveBeenCalled()
      expect(storage.clear).not.toHaveBeenCalled()
      expect(Object.fromEntries(saved)).toEqual(SAVES)
      expect(network).not.toHaveBeenCalled()
    },
  )

  it('uses the drafted monster, its attacks and its picture', () => {
    const data = labBattle()
    expect(data.playerCombatants[0]).toMatchObject({ name: 'Blob', speciesId: 'blob' })
    expect(data.playerCombatants[0].abilities.map((a) => a.name)).toEqual(['Tackle'])
    expect(data.enemyCombatants[0].name).toBe('Flamepup Lv.10')
    expect(data.battleSpriteKeys).toEqual({ blob: LAB_TEXTURES.hero })

    const { scene } = sceneFor(data, createPracticeState(items))
    expect(scene.getBattleSpriteKey('blob')).toBe(LAB_TEXTURES.hero)
  })

  it('starts from a throwaway game that follows the normal capture rules', () => {
    const state = createPracticeState(items)
    expect(state.squad).toEqual([])
    expect(state.achievementStats.monstersCaptured).toBe(1)
    expect(state.inventory.items.map((slot) => slot.item.itemId).sort()).toEqual([
      'capture-capsule',
      'ether-small',
      'potion-small',
      'power-up-copy',
      'power-up-fire',
      'power-up-lightning',
      'power-up-plant',
      'power-up-size',
      'power-up-speed',
      'power-up-strength',
    ])
  })
})

describe('a normal battle', () => {
  it.each(endings)(
    'that ends in %s still moves on in the game',
    async (_result, end, nextScene) => {
      const data: BattleSceneData = { ...labBattle(), battleSpriteKeys: undefined }
      const { scene, start } = sceneFor(data, createInitialGameState('Player'))
      scene[end]()
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
      expect(start.mock.calls[0][0]).toBe(nextScene)
      expect(scene.getBattleSpriteKey('flamepup')).toBe(getMonsterBattleKey('flamepup'))
    },
  )

  // Intent: a player who runs away is told so once, then is back on the map.
  // Source: a bug where Got away safely! came up twice in a row.
  it('says Got away safely! once when the player runs away', async () => {
    const data: BattleSceneData = { ...labBattle(), battleSpriteKeys: undefined }
    const { scene, start } = sceneFor(data, createInitialGameState('Player'))
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0)
    scene.executeActionAndAnimate({
      type: 'flee',
      actorId: data.playerCombatants[0].combatantId,
      targetId: null,
      targetIds: [],
      abilityId: null,
      itemId: null,
    })
    roll.mockRestore()

    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    expect(start.mock.calls[0][0]).toBe('WorldScene')
    expect(scene.hud.showMessage.mock.calls).toEqual([['Got away safely!']])
  })
})
