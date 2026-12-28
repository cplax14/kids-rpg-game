import Phaser from 'phaser'
import { GAME_HEIGHT, GAME_WIDTH, SCENE_KEYS } from '../../src/config'
import {
  MONSTER_ICON_NUMBERS,
  getMonsterBattleKey,
  getMonsterIconKey,
} from '../../src/config/spriteMapping'
import { BattleScene, type BattleExitResult } from '../../src/scenes/BattleScene'
import { setMusicVolume, stopMusic } from '../../src/systems/AudioSystem'
import { getGameState, setGameState } from '../../src/systems/GameStateManager'
import { loadItemData } from '../../src/systems/InventorySystem'
import { loadAbilityData, loadSpeciesData } from '../../src/systems/MonsterSystem'
import { preloadPowerUpIcons } from '../../src/systems/PowerUpSystem'
import { createBattleFxAnims, preloadBattleFx } from '../../src/ui/animations/BattleEffects'
import type { Ability, Item, MonsterSpecies } from '../../src/models/types'
import { drawWholeLetters } from '../../src/utils/wholeLetters'
import { createLabBattle, createPracticeState, LAB_TEXTURES, type Fighter } from './setupBattle'

export type FightResult = BattleExitResult | 'captured' | 'stopped'

export interface GameData {
  readonly species: ReadonlyArray<MonsterSpecies>
  readonly abilities: ReadonlyArray<Ability>
  readonly items: ReadonlyArray<Item>
}

export interface FightOptions {
  readonly parent: HTMLElement
  readonly hero: Fighter
  readonly opponent: Fighter
  readonly level: number
  readonly data: GameData
  readonly onEnd: (result: FightResult) => void
}

const LOADER_KEY = 'LabFightLoader'

const SOUNDS: Readonly<Record<string, string>> = {
  'battle-normal': 'music/battle',
  'victory-fanfare': 'music/victory',
  'attack-hit': 'sfx/attack-hit',
  'capture-throw': 'sfx/capture-throw',
  'capture-shake': 'sfx/capture-shake',
  'capture-success': 'sfx/capture-success',
  'capture-fail': 'sfx/capture-fail',
  heal: 'sfx/heal',
  'menu-select': 'sfx/menu-select',
  'menu-confirm': 'sfx/menu-confirm',
  'monster-faint': 'sfx/monster-faint',
  error: 'sfx/error',
}

/** Loads only what one fight needs, then hands over to the game's BattleScene. */
class LabFightLoader extends Phaser.Scene {
  constructor(
    private readonly options: FightOptions,
    private readonly onExit: (result: BattleExitResult) => void,
  ) {
    super({ key: LOADER_KEY })
  }

  preload(): void {
    this.add
      .text(GAME_WIDTH / 2, GAME_HEIGHT / 2, 'Getting the arena ready...', { fontSize: '28px' })
      .setOrigin(0.5)
    this.load.image('battle-bg-forest', 'assets/sprites/backgrounds/battle-bg-forest.png')
    for (const { species, image } of [this.options.hero, this.options.opponent]) {
      if (image) continue
      const icon = MONSTER_ICON_NUMBERS[species.speciesId] ?? 1
      this.load.image(
        getMonsterIconKey(species.speciesId),
        `assets/sprites/monsters/Icon${icon}.png`,
      )
      const battleKey = getMonsterBattleKey(species.speciesId)
      if (battleKey) this.load.image(battleKey, `assets/sprites/monsters/battle/Battle${icon}.png`)
    }
    preloadBattleFx(this)
    preloadPowerUpIcons(this.load)
    for (const [key, file] of Object.entries(SOUNDS)) {
      this.load.audio(key, `assets/audio/${file}.ogg`)
    }
  }

  create(): void {
    const { hero, opponent, level, data } = this.options
    if (hero.image) this.textures.addImage(LAB_TEXTURES.hero, hero.image)
    if (opponent.image) this.textures.addImage(LAB_TEXTURES.opponent, opponent.image)
    createBattleFxAnims(this)

    const labSpecies = [hero, opponent].filter((f) => f.image).map((f) => f.species)
    const labAttacks = [hero, opponent].flatMap((f) => f.attacks ?? [])
    loadSpeciesData([...labSpecies, ...data.species])
    loadAbilityData([...data.abilities, ...labAttacks])
    loadItemData(data.items)
    setGameState(this, createPracticeState(data.items))

    this.scene.start(SCENE_KEYS.BATTLE, createLabBattle(hero, opponent, level, this.onExit))
  }
}

/** Start a fight. The returned function stops it early. */
export function runFight(options: FightOptions): () => void {
  let isOver = false

  const finish = (result: FightResult) => {
    if (isOver) return
    isOver = true
    stopMusic()
    game.destroy(true)
    options.onEnd(result)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: options.parent,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    pixelArt: true,
    callbacks: { preBoot: drawWholeLetters },
    banner: false,
    physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 0 } } },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [
      new LabFightLoader(options, (result) => {
        // The game counts a capture as a win, so look for the new squad member.
        const wasCaptured = getGameState(game).squad.length > 0
        finish(result === 'victory' && wasCaptured ? 'captured' : result)
      }),
      BattleScene,
    ],
  })
  setMusicVolume(0.4)

  return () => finish('stopped')
}
