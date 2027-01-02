import Phaser from 'phaser'
import { SCENE_KEYS, GAME_WIDTH, GAME_HEIGHT, COLORS, DEPTH, TEXT_STYLES } from '../config'
import { getMonsterFrame, getMonsterIconKey, getMonsterBattleKey } from '../config/spriteMapping'
import type { Ability, Battle, BattleCombatant, BattleAction, MonsterElement, MonsterInstance, BossDefinition } from '../models/types'
import { initAudioSystem, playMusic, crossfadeMusic, playSfx, stopMusic, MUSIC_KEYS, SFX_KEYS } from '../systems/AudioSystem'
import { loadSettings } from '../systems/SettingsManager'
import { checkAndShowTutorial, isTutorialComplete } from '../systems/TutorialSystem'
import { BattleTooltip } from '../ui/components/BattleTooltip'
import {
  createBattle,
  executeAction,
  processStatusEffects,
  recoverFromGear,
  describeRevival,
  addGearExperience,
  getEnemyAction,
  isSleeping,
  calculateBattleRewards,
  checkBattleEnd,
  calculateTurnOrder,
  getCurrentCombatant,
  incrementBattleSpirit,
  tickCombatantCooldowns,
  type ActionResult,
  type ActionOptions,
} from '../systems/CombatSystem'
import { BattleHUD, type CommandChoice } from '../ui/hud/BattleHUD'
import { EventBus } from '../events/EventBus'
import { GAME_EVENTS } from '../events/GameEvents'
import { generateBattleLoot } from '../systems/LootSystem'
import { addFightFinds, describeFinds, type SortedFinds } from '../systems/FightFindsSystem'
import { giveGear } from '../systems/GearRewardSystem'
import {
  getGameState,
  setGameState,
  updateInventory,
  updateSquad,
  updateMonsterStorage,
  updateDiscoveredSpecies,
  addDefeatedBoss,
  updateActiveQuests,
  updateAchievementStats,
  hasGameState,
} from '../systems/GameStateManager'
import { fightEnded } from '../analytics/tracker'
import { incrementStat } from '../systems/AchievementSystem'
import { trackDefeat, trackBossDefeat } from '../systems/QuestSystem'
import { useItem, getConsumableItems, getCaptureDevices, getItem, getItemQuantity } from '../systems/InventorySystem'
import { useItemOnCombatant } from '../systems/ItemEffectSystem'
import { getAbility, getSpecies } from '../systems/MonsterSystem'
import {
  attemptCapture,
  calculateShakeCount,
  createCapturedMonster,
  isFirstCapturePending,
  getFirstCaptureEnemyMinHp,
} from '../systems/CaptureSystem'
import { addToSquad, applyPostBattleBond, isSquadFull } from '../systems/SquadSystem'
import { discoverSpecies, discoverMultipleSpecies } from '../systems/BestiarySystem'
import { getSquadMonsterAction } from '../systems/SquadAI'
import { playCaptureAnimation } from '../ui/animations/CaptureAnimation'
import { playBattleEffect, playCopy, playKnockout } from '../ui/animations/BattleEffects'
import { selectBattleEffect, selectPowerUpEffects } from '../ui/animations/battleEffectPlan'
import {
  POWER_UPS,
  findPowerUp,
  isMatchingPet,
  powerUpNeedsTarget,
  getSizeFactor,
  type PowerUpId,
} from '../systems/PowerUpSystem'
import { requiresTargetSelection, getValidTargets } from '../systems/TargetingSystem'
import type { TargetArea, TargetPosition } from '../ui/hud/TargetSelector'
import {
  DARK_DRAGON_BOSS_ID,
  canDodge,
  canStrikeHazards,
  createDragonFight,
  dodge,
  hazardsOf,
  noteTurn,
  strikeHazard,
  takeDragonTurn,
  warningText,
  type DragonFight,
  type Hazard,
} from '../systems/DarkDragonFight'
import { DarkDragonArt, HAZARD_PLACES } from '../ui/animations/DarkDragonArt'

export interface BattleSceneData {
  readonly playerCombatants: ReadonlyArray<BattleCombatant>
  readonly enemyCombatants: ReadonlyArray<BattleCombatant>
  readonly backgroundKey?: string
  readonly enemySpeciesIds?: ReadonlyArray<string>
  readonly isBossBattle?: boolean
  readonly bossData?: BossDefinition
  readonly playerPosition?: { x: number; y: number }
  readonly areaId?: string
  /** Battle sprite textures for species the game does not ship, by species id */
  readonly battleSpriteKeys?: Readonly<Record<string, string>>
  /** Called when the battle is over, instead of moving on to the next game scene */
  readonly onBattleExit?: (result: BattleExitResult) => void
}

export type BattleExitResult = 'victory' | 'defeat' | 'fled'

type AreaType = 'village' | 'forest' | 'cave' | 'volcano' | 'grotto' | 'swamp'

type BattlePhase = 'intro' | 'player_input' | 'targeting' | 'executing' | 'enemy_turn' | 'victory' | 'defeat' | 'fled'

interface PendingAction {
  readonly choice: CommandChoice
  readonly abilityId: string | null
}

type BattleSprite = Phaser.GameObjects.Rectangle | Phaser.GameObjects.Sprite

interface DrawnSize {
  readonly factor: number
  /** The picture's scale without Size. */
  readonly base: number
  readonly tween: Phaser.Tweens.Tween
}

const SIZE_CHANGE_MS = 350

// Time window for detecting double-clicks (ms)
const DOUBLE_CLICK_THRESHOLD = 400

export class BattleScene extends Phaser.Scene {
  private battle!: Battle
  private hud!: BattleHUD
  private phase: BattlePhase = 'intro'
  private playerSprites: BattleSprite[] = []
  private enemySprites: BattleSprite[] = []
  /**
   * Where each enemy stands, in the same order as enemySprites. A caught monster leaves
   * battle.enemySquad, so an enemy's order there does not say which picture or place is its own.
   */
  private enemyPositions: ReadonlyArray<TargetPosition> = []
  private sceneData!: BattleSceneData
  private currentTurnIndex: number = 0
  private isBossBattle: boolean = false
  private bossData: BossDefinition | null = null
  private playerPosition: { x: number; y: number } | null = null
  private areaId: string = 'sunlit-village'
  private pendingAction: PendingAction | null = null
  private lastTargetedEnemyId: string | null = null
  private lastCommandTime: number = 0
  private lastCommandChoice: CommandChoice | null = null
  private lastCommandAbilityId: string | null = null
  private captureHintShown: boolean = false
  private activeTooltip: BattleTooltip | null = null
  private lastRoundNumber: number = 1
  /** Set only while the players fight Dark Dragon */
  private dragonFight: DragonFight | null = null
  private dragonArt: DarkDragonArt | null = null
  /** The fighters drawn bigger or smaller by Size, or changing back. */
  private readonly drawnSizes = new Map<BattleSprite, DrawnSize>()

  constructor() {
    super({ key: SCENE_KEYS.BATTLE })
  }

  create(data: BattleSceneData): void {
    this.sceneData = data
    this.phase = 'intro'
    this.isBossBattle = data.isBossBattle ?? false
    this.bossData = data.bossData ?? null
    this.playerPosition = data.playerPosition ?? null
    this.areaId = data.areaId ?? 'sunlit-village'
    this.captureHintShown = false
    this.activeTooltip = null
    this.drawnSizes.clear()
    const isDarkDragon = this.isBossBattle && this.bossData?.bossId === DARK_DRAGON_BOSS_ID
    this.dragonFight = isDarkDragon ? createDragonFight() : null
    this.dragonArt = isDarkDragon ? new DarkDragonArt(this) : null

    // Initialize audio system
    initAudioSystem(this)

    // Play battle music
    if (this.isBossBattle) {
      playMusic(MUSIC_KEYS.BATTLE_BOSS, { fadeIn: 500 })
    } else {
      playMusic(MUSIC_KEYS.BATTLE_NORMAL, { fadeIn: 500 })
    }

    this.battle = createBattle(
      data.playerCombatants,
      data.enemyCombatants,
      data.backgroundKey,
    )

    this.createBackground()
    this.createCombatantSprites()

    this.hud = new BattleHUD(this)
    this.hud.setCommandCallback((choice, targetId, abilityId) => {
      this.handlePlayerCommand(choice, targetId, abilityId)
    })

    this.hud.updatePlayerStats(this.battle.playerSquad)
    this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)
    this.hud.updateBattleSpirit(this.battle.battleSpirit, false)
    this.lastRoundNumber = this.battle.turnCount

    // Stopped at the camera, so no attack's look can shake the screen past the player's choice.
    if (!loadSettings().screenShake) {
      this.cameras.main.on(
        Phaser.Cameras.Scene2D.Events.SHAKE_START,
        (_camera: Phaser.Cameras.Scene2D.Camera, shake: Phaser.Cameras.Scene2D.Effects.Shake) =>
          shake.reset(),
      )
    }

    // Intro sequence
    this.cameras.main.fadeIn(300)
    this.time.delayedCall(500, () => {
      const introMessage = this.isBossBattle && this.bossData
        ? `${this.bossData.name}, ${this.bossData.title}, appears!`
        : 'A wild monster appeared!'

      // The tip covers the fight, so a turn taken behind it would go unseen. Settled, not fulfilled: a
      // tip that cannot load must not leave the player stuck in the fight.
      const tipClosed = checkAndShowTutorial(this, 'first_battle')
      Promise.allSettled([tipClosed, this.hud.showMessage(introMessage)]).then(() => {
        this.startNextTurn()
      })
    })
  }

  private createBackground(): void {
    const areaType = this.getAreaType()
    const bg = this.add.graphics()

    if (areaType === 'volcano') {
      this.createVolcanoBackground(bg)
    } else if (areaType === 'grotto') {
      this.createGrottoBackground(bg)
    } else if (areaType === 'swamp') {
      this.createSwampBackground(bg)
    } else if (areaType === 'cave') {
      this.createCaveBackground(bg)
    } else if (areaType === 'forest') {
      this.createForestBackground(bg)
    } else {
      this.createVillageBackground(bg)
    }

    bg.setDepth(DEPTH.GROUND)
  }

  private getAreaType(): AreaType {
    if (this.areaId.includes('volcanic') || this.areaId.includes('volcano')) {
      return 'volcano'
    } else if (this.areaId.includes('grotto') || this.areaId.includes('seaside')) {
      return 'grotto'
    } else if (this.areaId.includes('marsh') || this.areaId.includes('shadow') || this.areaId.includes('swamp')) {
      return 'swamp'
    } else if (this.areaId.includes('cave') || this.areaId.includes('crystal')) {
      return 'cave'
    } else if (this.areaId.includes('forest') || this.areaId.includes('whispering')) {
      return 'forest'
    }
    return 'village'
  }

  private createVillageBackground(bg: Phaser.GameObjects.Graphics): void {
    // Use image background if available
    if (this.textures.exists('battle-bg-village')) {
      const bgImage = this.add.image(0, 0, 'battle-bg-village')
      bgImage.setOrigin(0, 0)
      bgImage.setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      bgImage.setDepth(DEPTH.GROUND - 1)

      // Semi-transparent battle platforms over the image
      bg.fillStyle(0xa1887f, 0.4)
      bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.40, 380, 70)
      bg.fillStyle(0x8d6e63, 0.3)
      bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.38, 350, 55)

      bg.fillStyle(0xa1887f, 0.4)
      bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.54, 420, 70)
      bg.fillStyle(0x8d6e63, 0.3)
      bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.52, 380, 55)
      return
    }

    // Fallback: procedural village background
    bg.fillGradientStyle(0x87ceeb, 0x87ceeb, 0xadd8e6, 0xadd8e6)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.6)

    bg.fillStyle(0x7cb342, 1)
    bg.fillRect(0, GAME_HEIGHT * 0.6, GAME_WIDTH, GAME_HEIGHT * 0.4)

    bg.fillStyle(0x689f38, 0.5)
    for (let i = 0; i < 20; i++) {
      const x = (i * 73) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.65 + (i * 17) % (GAME_HEIGHT * 0.3)
      bg.fillCircle(x, y, 15 + (i % 10))
    }

    bg.fillStyle(0xa1887f, 0.8)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.40, 380, 70)
    bg.fillStyle(0x8d6e63, 0.6)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.38, 350, 55)

    bg.fillStyle(0xa1887f, 0.8)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.54, 420, 70)
    bg.fillStyle(0x8d6e63, 0.6)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.52, 380, 55)
  }

  private createForestBackground(bg: Phaser.GameObjects.Graphics): void {
    // Use image background if available
    if (this.textures.exists('battle-bg-forest')) {
      const bgImage = this.add.image(0, 0, 'battle-bg-forest')
      bgImage.setOrigin(0, 0)
      bgImage.setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      bgImage.setDepth(DEPTH.GROUND - 1)

      // Semi-transparent battle platforms over the image
      bg.fillStyle(0x5d4e37, 0.5)
      bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.40, 380, 70)
      bg.fillStyle(0x4a6741, 0.3)
      bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.38, 340, 50)

      bg.fillStyle(0x5d4e37, 0.5)
      bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.54, 420, 70)
      bg.fillStyle(0x4a6741, 0.3)
      bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.52, 370, 50)
      return
    }

    // Fallback: procedural forest background
    bg.fillGradientStyle(0x4a6741, 0x5d8a54, 0x2d5a27, 0x1a3d12)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.6)

    bg.fillStyle(0x2d4a27, 1)
    bg.fillRect(0, GAME_HEIGHT * 0.6, GAME_WIDTH, GAME_HEIGHT * 0.4)

    bg.fillStyle(0x3d6b37, 0.7)
    for (let i = 0; i < 25; i++) {
      const x = (i * 61) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.62 + (i * 23) % (GAME_HEIGHT * 0.35)
      bg.fillCircle(x, y, 20 + (i % 15))
    }

    bg.fillStyle(0x1a3d12, 0.8)
    for (let i = 0; i < 8; i++) {
      const x = i * 180 + 50
      const treeHeight = 150 + (i % 3) * 40
      bg.fillRect(x - 8, GAME_HEIGHT * 0.6 - treeHeight + 80, 16, treeHeight - 80)
      bg.fillTriangle(x, GAME_HEIGHT * 0.6 - treeHeight, x - 50, GAME_HEIGHT * 0.6 - 50, x + 50, GAME_HEIGHT * 0.6 - 50)
    }

    bg.fillStyle(0x5d4e37, 0.9)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.40, 380, 70)
    bg.fillStyle(0x4a6741, 0.5)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.38, 340, 50)

    bg.fillStyle(0x5d4e37, 0.9)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.54, 420, 70)
    bg.fillStyle(0x4a6741, 0.5)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.52, 370, 50)
  }

  private createCaveBackground(bg: Phaser.GameObjects.Graphics): void {
    // Use image background if available
    if (this.textures.exists('battle-bg-cave')) {
      const bgImage = this.add.image(0, 0, 'battle-bg-cave')
      bgImage.setOrigin(0, 0)
      bgImage.setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      bgImage.setDepth(DEPTH.GROUND - 1)

      // Semi-transparent battle platforms over the image
      bg.fillStyle(0x5d5d7e, 0.5)
      bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.40, 380, 70)
      bg.fillStyle(0x00bcd4, 0.2)
      bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.38, 320, 45)

      bg.fillStyle(0x5d5d7e, 0.5)
      bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.54, 420, 70)
      bg.fillStyle(0x7c4dff, 0.2)
      bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.52, 360, 45)
      return
    }

    // Fallback: procedural cave background
    // Dark cave ceiling
    bg.fillGradientStyle(0x1a1a2e, 0x1a1a2e, 0x2d2d44, 0x2d2d44)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.5)

    // Cave walls gradient
    bg.fillGradientStyle(0x2d2d44, 0x2d2d44, 0x3d3d5c, 0x3d3d5c)
    bg.fillRect(0, GAME_HEIGHT * 0.5, GAME_WIDTH, GAME_HEIGHT * 0.2)

    // Cave floor
    bg.fillStyle(0x4d4d6e, 1)
    bg.fillRect(0, GAME_HEIGHT * 0.7, GAME_WIDTH, GAME_HEIGHT * 0.3)

    // Add glowing crystals
    const crystalColors = [0x00bcd4, 0x7c4dff, 0xe040fb, 0x00e5ff]
    for (let i = 0; i < 12; i++) {
      const x = (i * 120 + 30) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.3 + (i * 47) % (GAME_HEIGHT * 0.35)
      const color = crystalColors[i % crystalColors.length]
      bg.fillStyle(color, 0.6)
      bg.fillTriangle(x, y - 25, x - 10, y + 10, x + 10, y + 10)
      // Crystal glow
      bg.fillStyle(color, 0.2)
      bg.fillCircle(x, y, 20)
    }

    // Stalactites from ceiling
    bg.fillStyle(0x3d3d5c, 1)
    for (let i = 0; i < 15; i++) {
      const x = (i * 97 + 20) % GAME_WIDTH
      const height = 40 + (i * 13) % 60
      bg.fillTriangle(x, 0, x - 12, height, x + 12, height)
    }

    // Battle platform for enemies (crystal-infused stone)
    bg.fillStyle(0x5d5d7e, 0.9)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.48, 380, 70)
    bg.fillStyle(0x00bcd4, 0.3)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.46, 320, 45)

    // Battle platform for player
    bg.fillStyle(0x5d5d7e, 0.9)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.68, 420, 70)
    bg.fillStyle(0x7c4dff, 0.3)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.66, 360, 45)
  }

  private createVolcanoBackground(bg: Phaser.GameObjects.Graphics): void {
    // Fiery red-orange sky with smoke
    bg.fillGradientStyle(0x8b0000, 0xb22222, 0xff4500, 0xff6347)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.5)

    // Darker smoky upper area
    bg.fillStyle(0x2d1f1f, 0.6)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.2)

    // Volcanic rocky ground
    bg.fillGradientStyle(0x3d2817, 0x4a3222, 0x2d1f1a, 0x1a1210)
    bg.fillRect(0, GAME_HEIGHT * 0.5, GAME_WIDTH, GAME_HEIGHT * 0.5)

    // Lava rivers and pools
    bg.fillStyle(0xff4500, 0.9)
    for (let i = 0; i < 8; i++) {
      const x = (i * 180 + 40) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.75 + (i * 31) % (GAME_HEIGHT * 0.2)
      const width = 60 + (i % 4) * 20
      bg.fillEllipse(x, y, width, 15)
      // Lava glow
      bg.fillStyle(0xff6347, 0.4)
      bg.fillEllipse(x, y, width + 20, 25)
      bg.fillStyle(0xff4500, 0.9)
    }

    // Embers floating in the air
    bg.fillStyle(0xffa500, 0.8)
    for (let i = 0; i < 20; i++) {
      const x = (i * 73 + 10) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.15 + (i * 41) % (GAME_HEIGHT * 0.5)
      const size = 2 + (i % 4)
      bg.fillCircle(x, y, size)
    }

    // Distant volcanic mountains/peaks
    bg.fillStyle(0x1a0f0a, 0.9)
    bg.fillTriangle(100, GAME_HEIGHT * 0.5, 0, GAME_HEIGHT * 0.5, 50, GAME_HEIGHT * 0.25)
    bg.fillTriangle(300, GAME_HEIGHT * 0.5, 180, GAME_HEIGHT * 0.5, 240, GAME_HEIGHT * 0.15)
    bg.fillTriangle(550, GAME_HEIGHT * 0.5, 400, GAME_HEIGHT * 0.5, 475, GAME_HEIGHT * 0.2)
    // Lava glow at peaks
    bg.fillStyle(0xff4500, 0.5)
    bg.fillCircle(240, GAME_HEIGHT * 0.18, 15)
    bg.fillCircle(475, GAME_HEIGHT * 0.23, 12)

    // Battle platform for enemies (obsidian with lava cracks)
    bg.fillStyle(0x2d2d2d, 0.95)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.48, 380, 70)
    bg.fillStyle(0xff4500, 0.4)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.48, 300, 40)
    bg.fillStyle(0x1a1a1a, 0.8)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.46, 340, 50)

    // Battle platform for player
    bg.fillStyle(0x2d2d2d, 0.95)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.68, 420, 70)
    bg.fillStyle(0xff4500, 0.4)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.68, 340, 40)
    bg.fillStyle(0x1a1a1a, 0.8)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.66, 370, 50)
  }

  private createGrottoBackground(bg: Phaser.GameObjects.Graphics): void {
    // Underwater blue-green gradient sky (cave ceiling with light filtering through)
    bg.fillGradientStyle(0x006994, 0x0099b3, 0x40e0d0, 0x7fffd4)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.55)

    // Light rays from above
    bg.fillStyle(0x7fffd4, 0.15)
    for (let i = 0; i < 6; i++) {
      const x = 100 + i * 200
      bg.fillTriangle(x, 0, x - 60, GAME_HEIGHT * 0.55, x + 60, GAME_HEIGHT * 0.55)
    }

    // Sandy/coral floor
    bg.fillGradientStyle(0xdeb887, 0xd4a76a, 0xc4956a, 0xb08050)
    bg.fillRect(0, GAME_HEIGHT * 0.55, GAME_WIDTH, GAME_HEIGHT * 0.45)

    // Shallow water pools
    bg.fillStyle(0x40e0d0, 0.5)
    for (let i = 0; i < 10; i++) {
      const x = (i * 140 + 30) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.7 + (i * 23) % (GAME_HEIGHT * 0.25)
      bg.fillEllipse(x, y, 50 + (i % 3) * 20, 12)
    }

    // Coral and seaweed decorations
    const coralColors = [0xff6b6b, 0xff8e72, 0xffa07a, 0xe75480]
    for (let i = 0; i < 12; i++) {
      const x = (i * 110 + 20) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.55
      const color = coralColors[i % coralColors.length]
      bg.fillStyle(color, 0.8)
      // Coral branches
      bg.fillRect(x - 3, y - 30 - (i % 20), 6, 30 + (i % 20))
      bg.fillCircle(x, y - 35 - (i % 20), 10)
      bg.fillCircle(x - 8, y - 25 - (i % 15), 7)
      bg.fillCircle(x + 8, y - 28 - (i % 15), 8)
    }

    // Seaweed
    bg.fillStyle(0x2e8b57, 0.7)
    for (let i = 0; i < 8; i++) {
      const x = (i * 170 + 80) % GAME_WIDTH
      const height = 40 + (i % 3) * 15
      bg.fillRect(x, GAME_HEIGHT * 0.55 - height, 4, height)
      bg.fillRect(x + 8, GAME_HEIGHT * 0.55 - height + 10, 4, height - 10)
    }

    // Bubbles
    bg.fillStyle(0xffffff, 0.4)
    for (let i = 0; i < 15; i++) {
      const x = (i * 89 + 25) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.2 + (i * 37) % (GAME_HEIGHT * 0.4)
      bg.fillCircle(x, y, 3 + (i % 4))
    }

    // Battle platform for enemies (coral-encrusted rock)
    bg.fillStyle(0xc4956a, 0.95)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.48, 380, 70)
    bg.fillStyle(0x40e0d0, 0.4)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.46, 320, 45)

    // Battle platform for player
    bg.fillStyle(0xc4956a, 0.95)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.68, 420, 70)
    bg.fillStyle(0x7fffd4, 0.3)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.66, 360, 45)
  }

  private createSwampBackground(bg: Phaser.GameObjects.Graphics): void {
    // Dark, murky greenish-purple sky (foggy twilight)
    bg.fillGradientStyle(0x2d2d3d, 0x3d3d4d, 0x4a4a5a, 0x3d4a3d)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT * 0.5)

    // Fog layers
    bg.fillStyle(0x6b6b7b, 0.3)
    bg.fillRect(0, GAME_HEIGHT * 0.35, GAME_WIDTH, GAME_HEIGHT * 0.15)
    bg.fillStyle(0x5a5a6a, 0.2)
    bg.fillRect(0, GAME_HEIGHT * 0.25, GAME_WIDTH, GAME_HEIGHT * 0.1)

    // Murky swamp ground
    bg.fillGradientStyle(0x3d2817, 0x2d3d27, 0x2a3a2a, 0x1a2a1a)
    bg.fillRect(0, GAME_HEIGHT * 0.5, GAME_WIDTH, GAME_HEIGHT * 0.5)

    // Murky water pools
    bg.fillStyle(0x2f4f2f, 0.7)
    for (let i = 0; i < 12; i++) {
      const x = (i * 120 + 20) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.65 + (i * 29) % (GAME_HEIGHT * 0.3)
      bg.fillEllipse(x, y, 70 + (i % 4) * 15, 18)
      // Murky reflection
      bg.fillStyle(0x4a6a4a, 0.3)
      bg.fillEllipse(x, y - 3, 50 + (i % 4) * 10, 10)
      bg.fillStyle(0x2f4f2f, 0.7)
    }

    // Dead trees silhouettes
    bg.fillStyle(0x1a1a1a, 0.9)
    for (let i = 0; i < 6; i++) {
      const x = i * 220 + 80
      const height = 120 + (i % 3) * 30
      // Gnarled trunk
      bg.fillRect(x - 6, GAME_HEIGHT * 0.5 - height, 12, height)
      // Dead branches
      bg.fillTriangle(x, GAME_HEIGHT * 0.5 - height, x - 40, GAME_HEIGHT * 0.5 - height + 30, x, GAME_HEIGHT * 0.5 - height + 20)
      bg.fillTriangle(x, GAME_HEIGHT * 0.5 - height + 10, x + 35, GAME_HEIGHT * 0.5 - height + 35, x, GAME_HEIGHT * 0.5 - height + 25)
    }

    // Glowing mushrooms
    const mushroomColors = [0x9370db, 0x8a2be2, 0x7b68ee, 0x6a5acd]
    for (let i = 0; i < 10; i++) {
      const x = (i * 137 + 50) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.75 + (i * 19) % (GAME_HEIGHT * 0.2)
      const color = mushroomColors[i % mushroomColors.length]
      // Mushroom glow
      bg.fillStyle(color, 0.3)
      bg.fillCircle(x, y - 5, 15)
      // Mushroom cap
      bg.fillStyle(color, 0.8)
      bg.fillEllipse(x, y - 8, 12, 6)
      // Stem
      bg.fillStyle(0xdcdcdc, 0.7)
      bg.fillRect(x - 2, y - 5, 4, 10)
    }

    // Wisps / will-o-wisps
    bg.fillStyle(0x98fb98, 0.5)
    for (let i = 0; i < 8; i++) {
      const x = (i * 167 + 100) % GAME_WIDTH
      const y = GAME_HEIGHT * 0.3 + (i * 43) % (GAME_HEIGHT * 0.25)
      bg.fillCircle(x, y, 5)
      bg.fillStyle(0x98fb98, 0.2)
      bg.fillCircle(x, y, 12)
      bg.fillStyle(0x98fb98, 0.5)
    }

    // Battle platform for enemies (rotting log/mud mound)
    bg.fillStyle(0x4a3a2a, 0.95)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.40, 380, 70)
    bg.fillStyle(0x3d4d3d, 0.5)
    bg.fillEllipse(GAME_WIDTH * 0.25, GAME_HEIGHT * 0.38, 320, 45)

    // Battle platform for player
    bg.fillStyle(0x4a3a2a, 0.95)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.54, 420, 70)
    bg.fillStyle(0x2f4f2f, 0.4)
    bg.fillEllipse(GAME_WIDTH * 0.72, GAME_HEIGHT * 0.52, 360, 45)
  }

  private createCombatantSprites(): void {
    const hasCharacters32 = this.textures.exists('characters-32')

    // Scale depends on whether the monster has a high-res battle sprite
    // Hand-drawn monsters with 128x128 battle sprites get larger display
    // Old 32x32-only sprites use original smaller scale to avoid pixelation
    const smallEnemyScale = this.isBossBattle ? 6 : 4   // For 32x32 icons
    const largeEnemyScale = this.isBossBattle ? 12 : 8  // For 128x128 battle sprites
    const smallPlayerScale = 2.5  // For 32x32 icons/characters
    const largePlayerScale = 5    // For 128x128 battle sprites

    // Enemy sprites (left side) - centered for boss battles
    this.enemyPositions = this.battle.enemySquad.map((enemy, index) => ({
      combatantId: enemy.combatantId,
      x: this.isBossBattle ? GAME_WIDTH * 0.22 : GAME_WIDTH * 0.15 + index * 260,
      y: this.isBossBattle ? GAME_HEIGHT * 0.28 : GAME_HEIGHT * 0.30,
    }))
    this.enemySprites = this.battle.enemySquad.map((enemy, index) => {
      const { x, y } = this.enemyPositions[index]

      let sprite: BattleSprite

      // Track the final scale for the entry animation
      let finalScale = smallEnemyScale

      if (enemy.speciesId) {
        // Try 128x128 battle sprite first for maximum detail
        const battleKey = this.getBattleSpriteKey(enemy.speciesId)
        if (battleKey && this.textures.exists(battleKey)) {
          const creatureSprite = this.add.sprite(x, y, battleKey)
          // 128x128 at largeScale/4 gives same display size as 32x32 at largeScale
          finalScale = largeEnemyScale * 0.25
          creatureSprite.setScale(finalScale)
          creatureSprite.setDepth(DEPTH.PLAYER)
          sprite = creatureSprite
        } else {
          // Fall back to 32x32 monster icon at smaller scale
          const iconKey = getMonsterIconKey(enemy.speciesId)
          if (this.textures.exists(iconKey)) {
            const creatureSprite = this.add.sprite(x, y, iconKey)
            finalScale = smallEnemyScale
            creatureSprite.setScale(finalScale)
            creatureSprite.setDepth(DEPTH.PLAYER)
            sprite = creatureSprite
          } else {
            // Fallback to legacy 16x16 creatures-sheet
            const frameIndex = getMonsterFrame(enemy.speciesId)
            const creatureSprite = this.add.sprite(x, y, 'creatures-sheet', frameIndex)
            finalScale = smallEnemyScale * 1.5 // 16x16 needs more scaling
            creatureSprite.setScale(finalScale)
            creatureSprite.setDepth(DEPTH.PLAYER)
            sprite = creatureSprite
          }
        }
      } else {
        // Fallback to colored rectangle
        const color = this.getElementColor(this.guessEnemyElement(enemy))
        const size = this.isBossBattle ? 128 : 96
        const rectSprite = this.add.rectangle(x, y, size, size, color)
        rectSprite.setDepth(DEPTH.PLAYER)
        rectSprite.setStrokeStyle(3, 0xffffff, 0.8)
        sprite = rectSprite
      }

      // Entry animation - boss has more dramatic entrance
      sprite.setAlpha(0)
      sprite.setScale(this.isBossBattle ? finalScale * 0.2 : finalScale * 0.5)
      this.tweens.add({
        targets: sprite,
        alpha: 1,
        scaleX: finalScale,
        scaleY: finalScale,
        duration: this.isBossBattle ? 600 : 400,
        delay: index * 150,
        ease: this.isBossBattle ? 'Bounce.easeOut' : 'Back.easeOut',
      })

      return sprite
    })

    // Player sprites - 2-row layout based on squad size
    // Layout: 1=center, 2=side-by-side, 3=2+1, 4=2+2, 5=3+2, 6=3+3
    const squadCount = this.battle.playerSquad.length
    const positions = this.calculateSquadPositions(squadCount)

    this.playerSprites = this.battle.playerSquad.map((player, index) => {
      const { x, y } = positions[index]

      let sprite: BattleSprite

      if (player.isMonster && player.speciesId) {
        // Try 128x128 battle sprite first for squad monsters
        const battleKey = this.getBattleSpriteKey(player.speciesId)
        if (battleKey && this.textures.exists(battleKey)) {
          const creatureSprite = this.add.sprite(x, y, battleKey)
          creatureSprite.setScale(largePlayerScale * 0.25)
          creatureSprite.setDepth(DEPTH.PLAYER)
          creatureSprite.setFlipX(true) // Face the enemies
          sprite = creatureSprite
        } else {
          // Fall back to 32x32 monster icon at smaller scale
          const iconKey = getMonsterIconKey(player.speciesId)
          if (this.textures.exists(iconKey)) {
            const creatureSprite = this.add.sprite(x, y, iconKey)
            creatureSprite.setScale(smallPlayerScale)
            creatureSprite.setDepth(DEPTH.PLAYER)
            creatureSprite.setFlipX(true) // Face the enemies
            sprite = creatureSprite
          } else {
            // Fallback to legacy 16x16 creatures-sheet
            const frameIndex = getMonsterFrame(player.speciesId)
            const creatureSprite = this.add.sprite(x, y, 'creatures-sheet', frameIndex)
            creatureSprite.setScale(smallPlayerScale * 1.5)
            creatureSprite.setDepth(DEPTH.PLAYER)
            creatureSprite.setFlipX(true)
            sprite = creatureSprite
          }
        }
      } else if (!player.isMonster && this.textures.exists('hero-battle')) {
        // Use 128x128 hero battle sprite
        const heroSprite = this.add.sprite(x, y, 'hero-battle')
        heroSprite.setScale(smallPlayerScale * 0.6)
        heroSprite.setDepth(DEPTH.PLAYER)
        sprite = heroSprite
      } else if (!player.isMonster && hasCharacters32) {
        // Fallback to 32x32 character sprite
        const heroFrame = 2 * 12 + 1
        const heroSprite = this.add.sprite(x, y, 'characters-32', heroFrame)
        heroSprite.setScale(smallPlayerScale)
        heroSprite.setDepth(DEPTH.PLAYER)
        heroSprite.setFlipX(true)
        sprite = heroSprite
      } else if (!player.isMonster) {
        // Fallback to legacy 16x16 character
        const heroSprite = this.add.sprite(x, y, 'characters-sheet', 0)
        heroSprite.setScale(smallPlayerScale * 1.5)
        heroSprite.setDepth(DEPTH.PLAYER)
        heroSprite.setFlipX(true)
        sprite = heroSprite
      } else {
        // Fallback to colored rectangle
        const color = player.isMonster ? COLORS.PRIMARY : COLORS.SECONDARY
        const rectSprite = this.add.rectangle(x, y, 56, 56, color)
        rectSprite.setDepth(DEPTH.PLAYER)
        rectSprite.setStrokeStyle(2, 0xffffff, 0.8)
        sprite = rectSprite
      }

      // Entry slide from right
      sprite.setX(GAME_WIDTH + 100)
      this.tweens.add({
        targets: sprite,
        x,
        duration: 500,
        delay: index * 100,
        ease: 'Power2',
      })

      return sprite
    })
  }

  private getBattleSpriteKey(speciesId: string): string | null {
    return this.sceneData.battleSpriteKeys?.[speciesId] ?? getMonsterBattleKey(speciesId)
  }

  private calculateSquadPositions(squadCount: number): Array<{ x: number; y: number }> {
    // Layout configuration - positioned lower on screen
    const centerX = 950  // Center point for the squad area (right side)
    const topRowY = GAME_HEIGHT * 0.35  // Top row Y position (higher to avoid label overlap)
    const bottomRowY = GAME_HEIGHT * 0.75  // Bottom row Y position (lower for tall battle sprites)
    const spacing = 180  // Horizontal spacing between characters

    // Determine row sizes based on squad count
    // 1=1+0, 2=2+0, 3=2+1, 4=2+2, 5=3+2, 6=3+3
    let topRowCount: number
    let bottomRowCount: number

    switch (squadCount) {
      case 1:
        topRowCount = 1
        bottomRowCount = 0
        break
      case 2:
        topRowCount = 2
        bottomRowCount = 0
        break
      case 3:
        topRowCount = 2
        bottomRowCount = 1
        break
      case 4:
        topRowCount = 2
        bottomRowCount = 2
        break
      case 5:
        topRowCount = 3
        bottomRowCount = 2
        break
      case 6:
      default:
        topRowCount = 3
        bottomRowCount = squadCount - 3
        break
    }

    const positions: Array<{ x: number; y: number }> = []

    // Calculate top row positions (centered)
    const topRowStartX = centerX - ((topRowCount - 1) * spacing) / 2
    for (let i = 0; i < topRowCount; i++) {
      positions.push({
        x: topRowStartX + i * spacing,
        y: topRowY,
      })
    }

    // Calculate bottom row positions (centered)
    if (bottomRowCount > 0) {
      const bottomRowStartX = centerX - ((bottomRowCount - 1) * spacing) / 2
      for (let i = 0; i < bottomRowCount; i++) {
        positions.push({
          x: bottomRowStartX + i * spacing,
          y: bottomRowY,
        })
      }
    }

    return positions
  }

  private startNextTurn(): void {
    // Recalculate turn order each round
    if (this.currentTurnIndex === 0) {
      this.battle = {
        ...this.battle,
        turnOrder: calculateTurnOrder([...this.battle.playerSquad, ...this.battle.enemySquad]),
      }

      // Increment Battle Spirit at the start of each new round (after round 1)
      if (this.battle.turnCount > this.lastRoundNumber) {
        this.battle = incrementBattleSpirit(this.battle)
        this.lastRoundNumber = this.battle.turnCount
        this.hud.updateBattleSpirit(this.battle.battleSpirit, true)
        this.hud.showSpiritIncrease(this.battle.battleSpirit)
      }
    }

    // Check for battle end
    const endState = checkBattleEnd(this.battle)
    if (endState === 'victory') {
      this.handleVictory()
      return
    }
    if (endState === 'defeat') {
      this.handleDefeat()
      return
    }

    // Get current combatant
    const current = this.battle.turnOrder[this.currentTurnIndex]
    if (!current) return

    // Process status effects at start of turn
    const before = this.battle
    this.battle = processStatusEffects(before, current.combatantId, this.getActionOptions())
    this.battle = recoverFromGear(this.battle, current.combatantId)

    // Tick cooldowns for this combatant (reduce by 1 turn)
    this.battle = tickCombatantCooldowns(this.battle, current.combatantId)
    this.drawSizes()

    const updatedCurrent = this.findCurrentCombatant(current.combatantId)
    if (updatedCurrent && updatedCurrent.stats.currentHp <= 0) {
      this.knockOutAtTurnStart(updatedCurrent.combatantId)
      return
    }

    this.hud.updatePlayerStats(this.battle.playerSquad)
    this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)

    const revival = describeRevival(before, this.battle)
    if (revival) {
      this.hud.showMessage(revival).then(() => this.takeTurn(current))
      return
    }
    this.takeTurn(current)
  }

  private takeTurn(current: BattleCombatant): void {
    if (this.dragonFight) {
      // A turn slept through still counts, or he would hold his attack for as long as they sleep.
      if (current.isPlayer) this.dragonFight = noteTurn(this.dragonFight, current.combatantId)
      this.showDragonWarning()
      this.hud.setDefendLabel(canDodge(this.dragonFight, current.combatantId) ? 'Dodge' : 'Defend')
    }

    // Check if sleeping
    const updatedCurrent = this.findCurrentCombatant(current.combatantId)
    if (updatedCurrent && isSleeping(updatedCurrent)) {
      this.hud.showMessage(`${updatedCurrent.name} is asleep!`).then(() => {
        this.advanceToNextTurn()
      })
      return
    }

    if (current.isPlayer && !current.isMonster) {
      // Human player's turn
      this.phase = 'player_input'
      this.hud.setPowerUpsAllowed(false)
      this.hud.showCommandMenu()
      this.showActiveTurnIndicatorFor(current)
    } else if (current.isPlayer && current.isMonster) {
      // Squad monster's turn - player controls (no more AI)
      this.phase = 'player_input'
      this.hud.setPowerUpsAllowed(true)
      this.hud.showCommandMenu()
      this.showActiveTurnIndicatorFor(current)
    } else {
      // Enemy's turn
      this.phase = 'enemy_turn'
      this.hud.hideActiveTurnIndicator()
      if (this.dragonFight) {
        this.executeDragonTurn(current)
      } else {
        this.executeEnemyTurn(current)
      }
    }
  }

  /**
   * The name and health bar wait for the picture to go, as after a hit. The next turn's start finds
   * out whether this ended the fight.
   */
  private knockOutAtTurnStart(combatantId: string): void {
    const sprite = this.findSprite(combatantId)
    const knockout = sprite ? playKnockout(this, sprite) : Promise.resolve()
    knockout.then(() => {
      this.hud.updatePlayerStats(this.battle.playerSquad)
      this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)
      this.advanceToNextTurn()
    })
  }

  private showActiveTurnIndicatorFor(combatant: BattleCombatant): void {
    // Find sprite position for this combatant
    const spriteIndex = this.battle.playerSquad.findIndex(
      (c) => c.combatantId === combatant.combatantId,
    )
    if (spriteIndex >= 0 && this.playerSprites[spriteIndex]) {
      const sprite = this.playerSprites[spriteIndex]
      const size = this.drawnSizes.get(sprite)
      const rise = size ? (size.factor - 1) * sprite.height * size.base : 0
      this.hud.showActiveTurnIndicator(combatant, sprite.x, sprite.y, rise)
    }
  }

  private executeSquadMonsterTurn(monster: BattleCombatant): void {
    this.time.delayedCall(400, () => {
      const action = getSquadMonsterAction(this.battle, monster)
      this.executeActionAndAnimate(action)
    })
  }

  private handlePlayerCommand(choice: CommandChoice, targetId?: string, abilityId?: string): void {
    if (this.phase !== 'player_input' && this.phase !== 'targeting') return

    const current = this.battle.turnOrder[this.currentTurnIndex]
    if (!current) return

    if (choice === 'power_up') {
      this.handlePowerUpCommand(current, targetId, abilityId)
      return
    }

    const now = Date.now()

    // Check for re-click during targeting phase (same command clicked again)
    if (this.phase === 'targeting' && this.pendingAction && !targetId) {
      const isSameCommand = choice === this.pendingAction.choice &&
        (choice !== 'ability' || abilityId === this.pendingAction.abilityId)

      if (isSameCommand) {
        // Use default target based on the ability's target type
        let defaultTarget: string | null = null
        if (this.pendingAction.abilityId) {
          const ability = current.abilities.find((a) => a.abilityId === this.pendingAction!.abilityId)
          if (ability?.targetType === 'single_ally') {
            defaultTarget = this.getDefaultAllyTarget(current.combatantId)
          } else {
            defaultTarget = this.getDefaultEnemyTarget()
          }
        } else {
          defaultTarget = this.getDefaultEnemyTarget()
        }

        if (defaultTarget) {
          this.phase = 'executing'
          this.hud.hideTargetSelection()
          this.hud.hideActiveTurnIndicator()

          const action: BattleAction = {
            type: this.pendingAction.choice === 'ability' ? 'ability' : 'attack',
            actorId: current.combatantId,
            targetId: defaultTarget,
            targetIds: [],
            abilityId: this.pendingAction.abilityId,
            itemId: null,
          }

          this.pendingAction = null
          this.lastCommandTime = 0
          this.lastCommandChoice = null
          this.lastCommandAbilityId = null
          this.executeActionAndAnimate(action)
          return
        }
      }
    }

    // If we have a target from targeting phase, execute the pending action
    if (this.phase === 'targeting' && targetId && this.pendingAction) {
      this.phase = 'executing'
      this.hud.hideTargetSelection()
      this.hud.hideActiveTurnIndicator()

      const action: BattleAction = {
        type: this.pendingAction.choice === 'ability' ? 'ability' : 'attack',
        actorId: current.combatantId,
        targetId,
        targetIds: [],
        abilityId: this.pendingAction.abilityId,
        itemId: null,
      }

      this.pendingAction = null
      this.lastCommandTime = 0
      this.lastCommandChoice = null
      this.lastCommandAbilityId = null
      this.executeActionAndAnimate(action)
      return
    }

    // Check for double-click on attack or ability (quick successive clicks)
    const isDoubleClick = (choice === 'attack' || choice === 'ability') &&
      this.lastCommandChoice === choice &&
      (choice !== 'ability' || this.lastCommandAbilityId === abilityId) &&
      (now - this.lastCommandTime) < DOUBLE_CLICK_THRESHOLD

    if (isDoubleClick && !targetId) {
      // Double-click detected - use default target and skip targeting phase
      let defaultTarget: string | null = null
      if (abilityId) {
        const ability = current.abilities.find((a) => a.abilityId === abilityId)
        if (ability?.targetType === 'single_ally') {
          defaultTarget = this.getDefaultAllyTarget(current.combatantId)
        } else if (ability && !requiresTargetSelection(ability.targetType)) {
          // Auto-target abilities (all_enemies, self, etc.) don't need default
          defaultTarget = null
        } else {
          defaultTarget = this.getDefaultEnemyTarget()
        }
      } else {
        defaultTarget = this.getDefaultEnemyTarget()
      }

      if (defaultTarget) {
        this.phase = 'executing'
        this.hud.hideCommandMenu()
        this.hud.hideActiveTurnIndicator()

        const action: BattleAction = {
          type: choice === 'ability' ? 'ability' : 'attack',
          actorId: current.combatantId,
          targetId: defaultTarget,
          targetIds: [],
          abilityId: abilityId ?? null,
          itemId: null,
        }

        this.lastCommandTime = 0
        this.lastCommandChoice = null
        this.lastCommandAbilityId = null
        this.executeActionAndAnimate(action)
        return
      }
    }

    // Track this command for potential double-click detection
    this.lastCommandTime = now
    this.lastCommandChoice = choice
    this.lastCommandAbilityId = abilityId ?? null

    // Handle submenu navigation first (these don't need targeting)
    if (choice === 'ability' && !abilityId) {
      // Show ability submenu
      this.hud.hideCommandMenu()
      this.hud.showAbilityMenu(current.abilities, current.stats.currentMp, current.cooldowns)
      return
    }

    if (choice === 'item' && !abilityId) {
      // Show item submenu (reuse abilityId param as itemId)
      this.hud.hideCommandMenu()
      try {
        const state = getGameState(this)
        const consumables = getConsumableItems(state.inventory)
        this.hud.showItemMenu(consumables)
      } catch {
        // No game state yet, show nothing
      }
      return
    }

    // Handle capture device selection
    if (choice === 'capture' && !abilityId) {
      this.hud.hideCommandMenu()
      try {
        const state = getGameState(this)
        const devices = getCaptureDevices(state.inventory)
        this.hud.showCaptureDeviceMenu(devices)
      } catch {
        // No game state yet, show nothing
      }
      return
    }

    // Handle capture attempt - needs target selection
    if (choice === 'capture' && abilityId) {
      this.phase = 'executing'
      this.hud.hideCommandMenu()
      this.handleCaptureAttempt(current, abilityId)
      return
    }

    // Handle item usage
    if (choice === 'item' && abilityId) {
      this.phase = 'executing'
      this.hud.hideCommandMenu()
      this.handleItemUse(current, abilityId)
      return
    }

    // Check if attack needs target selection (always for attacks)
    if (choice === 'attack' && !targetId) {
      const aliveEnemies = this.battle.enemySquad.filter((e) => e.stats.currentHp > 0)
      if (aliveEnemies.length > 1 || this.getHazardTargets(current, null).length > 0) {
        // Keep command menu visible during targeting so user can click Attack again
        this.enterTargetingPhase(choice, null, current)
        return
      }
      // Single enemy, auto-target
      targetId = aliveEnemies[0]?.combatantId
    }

    // Check if ability needs target selection
    if (choice === 'ability' && abilityId && !targetId) {
      const ability = current.abilities.find((a) => a.abilityId === abilityId)
      if (ability && requiresTargetSelection(ability.targetType)) {
        // Keep command menu visible during targeting so user can click Ability again
        this.enterTargetingPhase(choice, abilityId, current)
        return
      }
    }

    // Now we're actually executing - hide menu
    this.phase = 'executing'
    this.hud.hideCommandMenu()

    if (choice === 'defend' && this.dragonFight && canDodge(this.dragonFight, current.combatantId)) {
      this.hud.hideActiveTurnIndicator()
      this.dragonFight = dodge(this.dragonFight)
      this.showDragonWarning()
      this.hud.showMessage(`${current.name} gets ready to dodge!`).then(() => {
        this.advanceToNextTurn()
      })
      return
    }

    // Handle defend and flee (no target needed)
    if (choice === 'defend' || choice === 'flee') {
      this.hud.hideActiveTurnIndicator()
      const action: BattleAction = {
        type: choice,
        actorId: current.combatantId,
        targetId: null,
        targetIds: [],
        abilityId: null,
        itemId: null,
      }
      this.executeActionAndAnimate(action)
      return
    }

    // Execute with resolved target
    const aliveEnemies = this.battle.enemySquad.filter((e) => e.stats.currentHp > 0)
    const defaultTarget = targetId ?? aliveEnemies[0]?.combatantId ?? null

    this.hud.hideActiveTurnIndicator()
    const action: BattleAction = {
      type: choice === 'ability' ? 'ability' : 'attack',
      actorId: current.combatantId,
      targetId: defaultTarget,
      targetIds: [],
      abilityId: abilityId ?? null,
      itemId: null,
    }

    this.executeActionAndAnimate(action)
  }

  /**
   * The Power-ups button opens the tray. A pick from it comes back with the power-up's item, and
   * with a target too once one has been chosen.
   */
  private handlePowerUpCommand(actor: BattleCombatant, targetId?: string, itemId?: string): void {
    const inventory = getGameState(this).inventory
    const showTray = (notice?: string): void => {
      const counts = Object.fromEntries(
        Object.values(POWER_UPS).map(({ id, itemId }) => [id, getItemQuantity(inventory, itemId)]),
      ) as Record<PowerUpId, number>
      this.hud.showPowerUpTray(counts, actor.name, notice)
    }

    if (!itemId) {
      showTray()
      return
    }

    const used = findPowerUp(itemId)
    if (!used || getItemQuantity(inventory, used.itemId) <= 0) return

    const enemies = this.battle.enemySquad.filter((e) => e.stats.currentHp > 0)
    const needsTarget = powerUpNeedsTarget(actor, used.id)
    const target = needsTarget ? (targetId ?? (enemies.length === 1 ? enemies[0].combatantId : null)) : null

    // Said before anything is used up or the turn is spent, and the tray stays for another pick.
    if (used.id === 'copy') {
      const chosen = target ? this.findCurrentCombatant(target) : undefined
      const nothingToCopy = chosen ? !chosen.lastMove : !enemies.some((e) => e.lastMove)
      if (nothingToCopy) {
        this.phase = 'player_input'
        this.pendingAction = null
        this.hud.hideTargetSelection()
        this.hud.showCommandMenu()
        showTray(
          chosen
            ? `${chosen.name} has not made a move yet.`
            : 'No enemy has made a move yet.',
        )
        return
      }
    }

    // Size always asks, since the pet itself is a choice as well as any enemy.
    const canChoose =
      used.id === 'size' ||
      enemies.length > 1 ||
      (used.id !== 'copy' && this.getHazardTargets(actor, null).length > 0)
    if (needsTarget && !targetId && canChoose) {
      this.enterTargetingPhase('power_up', itemId, actor)
      return
    }

    this.phase = 'executing'
    this.pendingAction = null
    this.hud.hideTargetSelection()
    this.hud.hideCommandMenu()
    this.hud.hideActiveTurnIndicator()
    this.executeActionAndAnimate({
      type: 'power_up',
      actorId: actor.combatantId,
      targetId: target,
      targetIds: [],
      abilityId: null,
      itemId,
    })
  }

  /** Who a power-up can be aimed at: Size at any pet or enemy, Copy at enemies only. */
  private getPowerUpTargets(actor: BattleCombatant, id: PowerUpId): ReadonlyArray<BattleCombatant> {
    const enemies = getValidTargets(this.battle, actor.combatantId, 'single_enemy')
    if (id !== 'size') return enemies
    const pets = this.battle.playerSquad.filter((c) => c.isMonster && c.stats.currentHp > 0)
    return [...pets, ...enemies]
  }

  private enterTargetingPhase(choice: CommandChoice, abilityId: string | null, actor: BattleCombatant): void {
    this.phase = 'targeting'
    this.pendingAction = { choice, abilityId }

    // Determine target type
    let targetType: import('../models/types').TargetType = 'single_enemy'
    if (abilityId) {
      const ability = actor.abilities.find((a) => a.abilityId === abilityId)
      if (ability) {
        targetType = ability.targetType
      }
    }

    // A power-up's pending action carries its item where an attack carries its ability.
    const powerUp = choice === 'power_up' ? findPowerUp(abilityId ?? '') : undefined
    const hazards =
      powerUp?.id === 'size' || powerUp?.id === 'copy' ? [] : this.getHazardTargets(actor, abilityId)
    const validTargets = [
      ...(powerUp
        ? this.getPowerUpTargets(actor, powerUp.id)
        : getValidTargets(this.battle, actor.combatantId, targetType)),
      ...hazards,
    ]

    this.hud.showTargetSelection(
      validTargets,
      this.getTargetAreas(),
      (selectedTargetId) => {
        this.handlePlayerCommand(choice, selectedTargetId, abilityId ?? undefined)
      },
      () => {
        // Cancel - return to command menu
        this.phase = 'player_input'
        this.pendingAction = null
        this.hud.showCommandMenu()
      },
    )
  }

  private getTargetAreas(): ReadonlyArray<TargetArea> {
    const enemyAreas = this.enemyPositions.map(({ combatantId, x, y }) => ({
      combatantId,
      x,
      y: y - 40,
      size: 120,
    }))
    // The turn tag hangs just over a teammate's head, and a mark as high as an enemy's would run into
    // it. A wider area would reach the attack list, where the second click of a double click would
    // pick the bottom left teammate. These are the places they stand, as an enemy's are, so a picture
    // that is moving never shifts its mark.
    const places = this.calculateSquadPositions(this.battle.playerSquad.length)
    const teammateAreas = this.battle.playerSquad.map(({ combatantId }, index) => ({
      combatantId,
      ...places[index],
      size: 160,
    }))
    const hazardAreas = this.dragonFight
      ? hazardsOf(this.dragonFight).map(({ combatantId }) => ({
          combatantId,
          ...HAZARD_PLACES[combatantId],
        }))
      : []
    return [...enemyAreas, ...teammateAreas, ...hazardAreas]
  }

  /** The spikes or the claw, when the actor's attack can be aimed at them. */
  private getHazardTargets(actor: BattleCombatant, abilityId: string | null): ReadonlyArray<Hazard> {
    if (!this.dragonFight) return []
    const ability = actor.abilities.find((a) => a.abilityId === abilityId) ?? null
    return canStrikeHazards(ability) ? hazardsOf(this.dragonFight) : []
  }

  private getDefaultEnemyTarget(): string | null {
    const aliveEnemies = this.battle.enemySquad.filter((e) => e.stats.currentHp > 0)
    if (aliveEnemies.length === 0) return null

    // If we have a last targeted enemy and it's still alive, use it
    if (this.lastTargetedEnemyId) {
      const lastTarget = aliveEnemies.find((e) => e.combatantId === this.lastTargetedEnemyId)
      if (lastTarget) {
        return lastTarget.combatantId
      }
    }

    // Otherwise, use the first alive enemy
    return aliveEnemies[0].combatantId
  }

  private getDefaultAllyTarget(actorId: string): string | null {
    const aliveAllies = this.battle.playerSquad.filter((c) => c.stats.currentHp > 0)
    if (aliveAllies.length === 0) return null

    // For heals, default to the lowest HP ally
    const lowestHpAlly = aliveAllies.reduce((lowest, ally) => {
      const lowestRatio = lowest.stats.currentHp / lowest.stats.maxHp
      const allyRatio = ally.stats.currentHp / ally.stats.maxHp
      return allyRatio < lowestRatio ? ally : lowest
    })

    return lowestHpAlly.combatantId
  }

  private handleItemUse(actor: BattleCombatant, itemId: string): void {
    try {
      const state = getGameState(this)
      const itemSlot = state.inventory.items.find((s) => s.item.itemId === itemId)
      if (!itemSlot) {
        this.phase = 'player_input'
        this.hud.showCommandMenu()
        return
      }

      // Apply item effect to player combatant
      const { combatant: updatedActor, result } = useItemOnCombatant(itemSlot.item, actor)

      if (result.success) {
        // Decrement inventory
        const newInventory = useItem(state.inventory, itemId)
        if (newInventory) {
          setGameState(this, updateInventory(state, newInventory))
        }

        // Update battle state with healed combatant
        const updateCombatant = (c: BattleCombatant): BattleCombatant =>
          c.combatantId === updatedActor.combatantId ? updatedActor : c

        this.battle = {
          ...this.battle,
          playerSquad: this.battle.playerSquad.map(updateCombatant),
          enemySquad: this.battle.enemySquad.map(updateCombatant),
          turnOrder: this.battle.turnOrder.map(updateCombatant),
        }
      }

      this.hud.showMessage(result.message).then(() => {
        if (!result.success) {
          this.phase = 'player_input'
          this.hud.showCommandMenu()
          return
        }

        this.hud.updatePlayerStats(this.battle.playerSquad)
        this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)
        this.advanceToNextTurn()
      })
    } catch {
      this.phase = 'player_input'
      this.hud.showCommandMenu()
    }
  }

  private handleCaptureAttempt(actor: BattleCombatant, deviceItemId: string): void {
    try {
      const state = getGameState(this)
      const deviceSlot = state.inventory.items.find((s) => s.item.itemId === deviceItemId)
      if (!deviceSlot) {
        this.phase = 'player_input'
        this.hud.showCommandMenu()
        return
      }

      // Find the target enemy (first alive, capturable enemy)
      const aliveEnemies = this.battle.enemySquad.filter(
        (e) => e.stats.currentHp > 0 && e.capturable,
      )
      if (aliveEnemies.length === 0) {
        this.hud.showMessage('No capturable targets!').then(() => {
          this.phase = 'player_input'
          this.hud.showCommandMenu()
        })
        return
      }

      const target = aliveEnemies[0]

      // Get species difficulty
      const speciesId = target.speciesId ?? ''
      const species = getSpecies(speciesId)
      const baseDifficulty = species?.captureBaseDifficulty ?? 0.5
      const enemyLevel = this.extractLevelFromName(target.name)

      // Decrement device from inventory
      const newInventory = useItem(state.inventory, deviceItemId)
      if (newInventory) {
        setGameState(this, updateInventory(state, newInventory))
      }

      // Perform capture attempt
      // Guarantee success for first capture (tutorial experience)
      const isFirstCapture = isFirstCapturePending(getGameState(this))
      const captureAttempt = attemptCapture(
        target,
        deviceSlot.item,
        actor.stats.luck,
        baseDifficulty,
        { guaranteeSuccess: isFirstCapture },
      )

      const shakeCount = calculateShakeCount(captureAttempt)

      // Emit capture attempt event
      EventBus.emit(GAME_EVENTS.CAPTURE_ATTEMPT, { attempt: captureAttempt, shakeCount })

      // Get sprite positions for animation
      const actorSprite = this.findSprite(actor.combatantId)
      const targetSprite = this.findSprite(target.combatantId)

      if (!actorSprite || !targetSprite) {
        this.finalizeCaptureAttempt(captureAttempt, shakeCount, target, speciesId, enemyLevel)
        return
      }

      // Play capture animation
      playSfx(SFX_KEYS.CAPTURE_THROW)
      this.hud.showMessage(`Throwing ${deviceSlot.item.name}...`).then(() => {
        playCaptureAnimation({
          scene: this,
          deviceX: actorSprite.x,
          deviceY: actorSprite.y,
          targetX: targetSprite.x,
          targetY: targetSprite.y,
          shakeCount,
          succeeded: captureAttempt.succeeded,
          deviceName: deviceSlot.item.name,
        }).then(() => {
          this.finalizeCaptureAttempt(captureAttempt, shakeCount, target, speciesId, enemyLevel)
        })
      })
    } catch {
      this.phase = 'player_input'
      this.hud.showCommandMenu()
    }
  }

  private finalizeCaptureAttempt(
    captureAttempt: ReturnType<typeof attemptCapture>,
    shakeCount: number,
    target: BattleCombatant,
    speciesId: string,
    enemyLevel: number,
  ): void {
    if (captureAttempt.succeeded) {
      // Play capture success SFX
      playSfx(SFX_KEYS.CAPTURE_SUCCESS)

      // Show first capture tutorial
      const popupClosed = checkAndShowTutorial(this, 'first_capture')
      // Create captured monster
      const capturedMonster = createCapturedMonster(speciesId, enemyLevel)

      if (capturedMonster) {
        // Increment monstersCaptured stat so guidance checklist auto-completes
        const preState = getGameState(this)
        const captureStats = incrementStat(preState.achievementStats, 'monstersCaptured', 1)
        setGameState(this, updateAchievementStats(preState, captureStats))

        // Add to squad or storage
        const state = getGameState(this)
        const newSquad = addToSquad(state.squad, capturedMonster)

        if (newSquad) {
          setGameState(this, updateSquad(state, newSquad))
          EventBus.emit(GAME_EVENTS.SQUAD_MONSTER_ADDED, { monster: capturedMonster })
        } else {
          // Squad full, add to storage
          const newStorage = [...state.monsterStorage, capturedMonster]
          setGameState(this, updateMonsterStorage(state, newStorage))
        }

        // Discover species
        const updatedState = getGameState(this)
        const newDiscovered = discoverSpecies(updatedState.discoveredSpecies, speciesId)
        setGameState(this, updateDiscoveredSpecies(updatedState, newDiscovered))

        // Emit success events
        EventBus.emit(GAME_EVENTS.CAPTURE_SUCCESS, { monster: capturedMonster, attempt: captureAttempt })
        EventBus.emit(GAME_EVENTS.MONSTER_CAPTURED, { monster: capturedMonster })

        const species = getSpecies(speciesId)
        if (species) {
          EventBus.emit(GAME_EVENTS.SPECIES_DISCOVERED, { speciesId, speciesName: species.name })
        }

        // Remove target from battle. Its place in turnOrder stays: see advanceToNextTurn.
        this.battle = {
          ...this.battle,
          enemySquad: this.battle.enemySquad.filter(
            (e) => e.combatantId !== target.combatantId,
          ),
        }

        this.findSprite(target.combatantId)?.setVisible(false)
        this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)

        const locationText = newSquad ? 'squad' : 'storage'
        const messageShown = this.hud.showMessage(`Caught ${target.name}! Added to ${locationText}!`)

        // Ending the fight takes the popup with it, unread and not recorded as seen. Settled, not
        // fulfilled: a popup that cannot load must not leave the player stuck in the fight.
        Promise.allSettled([popupClosed, messageShown]).then(() => {
          this.hud.updatePlayerStats(this.battle.playerSquad)

          // Check if battle should end (no more enemies)
          if (this.battle.enemySquad.every((e) => e.stats.currentHp <= 0)) {
            this.handleVictory()
          } else {
            this.advanceToNextTurn()
          }
        })
      }
    } else {
      // Capture failed
      playSfx(SFX_KEYS.CAPTURE_FAIL)
      EventBus.emit(GAME_EVENTS.CAPTURE_FAIL, { attempt: captureAttempt, shakeCount })

      this.hud.showMessage(`${target.name} broke free!`).then(() => {
        this.advanceToNextTurn()
      })
    }
  }

  /**
   * currentTurnIndex is a place in the round's whole turnOrder, where anyone caught or knocked out
   * keeps their place until the next round. Counting only those left would move everyone behind a
   * leaver up one, and the next in line would lose their turn.
   */
  private advanceToNextTurn(): void {
    const next = this.battle.turnOrder.findIndex(({ combatantId }, place) => {
      const combatant = this.findCurrentCombatant(combatantId)
      return place > this.currentTurnIndex && combatant && combatant.stats.currentHp > 0
    })
    if (next === -1) {
      this.currentTurnIndex = 0
      this.battle = { ...this.battle, turnCount: this.battle.turnCount + 1 }
    } else {
      this.currentTurnIndex = next
    }
    this.startNextTurn()
  }

  private extractLevelFromName(name: string): number {
    const match = name.match(/Lv\.(\d+)/)
    return match ? parseInt(match[1], 10) : 1
  }

  private executeEnemyTurn(enemy: BattleCombatant): void {
    this.time.delayedCall(600, () => {
      const action = getEnemyAction(this.battle, enemy)
      this.executeActionAndAnimate(action)
    })
  }

  private executeDragonTurn(dragon: BattleCombatant): void {
    this.time.delayedCall(600, () => {
      if (!this.dragonFight) return
      const turn = takeDragonTurn(this.dragonFight, this.battle, dragon.combatantId)
      this.dragonFight = turn.fight
      this.battle = turn.battle
      this.settleSizes()
      if (turn.outcome === 'waiting') {
        this.hud.showMessage(turn.message).then(() => this.advanceToNextTurn())
        return
      }

      // An attack that does no damage missed, so it must not be seen to hit
      const arrival = turn.outcome === 'attacked' && !turn.result?.damage ? 'missed' : turn.outcome
      const landed = turn.attack
        ? this.dragonArt!.land(arrival, this.findSprite(turn.targetId))
        : Promise.resolve()
      const animation = landed.then(() =>
        turn.result && turn.result.damage > 0
          ? this.animateAttack(turn.action, turn.result)
          : undefined,
      )

      Promise.all([this.hud.showMessage(turn.message), animation]).then(() => {
        this.hud.updatePlayerStats(this.battle.playerSquad)
        this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)

        const next = this.dragonFight?.warning
        if (!next) {
          this.advanceToNextTurn()
          return
        }
        this.showDragonWarning()
        const { announcement } = warningText(next, this.findCurrentCombatant(next.targetId)!.name)
        this.hud.showMessage(announcement).then(() => this.advanceToNextTurn())
      })
    })
  }

  /** Draws the warning on screen to match the fight, or takes it away. */
  private showDragonWarning(): void {
    const warning = this.dragonFight?.warning
    const target = warning && this.findCurrentCombatant(warning.targetId)
    const place = this.calculateSquadPositions(this.battle.playerSquad.length)[
      this.battle.playerSquad.findIndex((c) => c.combatantId === warning?.targetId)
    ]
    if (!warning || !target || !place) {
      this.dragonArt?.show(null)
      return
    }
    const { title, hint } = warningText(warning, target.name)
    this.dragonArt?.show({
      attack: warning.attack,
      isAnswered: warning.isAnswered,
      title,
      hint,
      target: place,
    })
  }

  /** A player's attack on the spikes or the claw. */
  private strikeDragonHazard(action: BattleAction): void {
    const dragonId = this.battle.enemySquad[0].combatantId
    const strike = strikeHazard(this.dragonFight!, this.battle, action, dragonId)
    this.dragonFight = strike.fight
    this.battle = strike.battle

    const dragon = this.findSprite(dragonId)
    const isFinished = this.findCurrentCombatant(dragonId)!.stats.currentHp <= 0
    const animation = strike.isHit
      ? this.dragonArt!.strike(dragon).then(() =>
          isFinished && dragon ? playKnockout(this, dragon) : undefined,
        )
      : Promise.resolve()
    Promise.all([this.hud.showMessage(strike.message), animation]).then(() => {
      this.hud.updatePlayerStats(this.battle.playerSquad)
      this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)
      this.advanceToNextTurn()
    })
  }

  /**
   * Until the save's first capture, protect enemies from being killed so the
   * player can capture their first monster (never applies to bosses)
   */
  private getActionOptions(): ActionOptions | undefined {
    const enemyMinHp = getFirstCaptureEnemyMinHp(getGameState(this), this.isBossBattle)
    return enemyMinHp ? { enemyMinHp } : undefined
  }

  private executeActionAndAnimate(action: BattleAction): void {
    // Before the spikes and claw branch off, so that a power-up used on them leaves the bag too
    if (action.type === 'power_up' && action.itemId) {
      const state = getGameState(this)
      const inventory = useItem(state.inventory, action.itemId)
      if (inventory) setGameState(this, updateInventory(state, inventory))
    }

    if (this.dragonFight && hazardsOf(this.dragonFight).some((h) => h.combatantId === action.targetId)) {
      this.strikeDragonHazard(action)
      return
    }

    const result = executeAction(this.battle, action, this.getActionOptions())
    this.battle = result.battle

    // Track last targeted enemy for default target selection
    if (action.targetId && action.type !== 'defend' && action.type !== 'flee') {
      const target = this.battle.enemySquad.find((e) => e.combatantId === action.targetId)
      if (target) {
        this.lastTargetedEnemyId = action.targetId
      }
    }

    // Animate attack
    this.settleSizes()
    let attackAnimation: Promise<void> = Promise.resolve()
    if (result.copied) {
      attackAnimation = this.animateCopy(action, result)
    } else if (result.damage > 0) {
      attackAnimation =
        action.type === 'power_up'
          ? this.animatePowerUp(action, result)
          : this.animateStrikes(action, result)
    }
    // Check if we should show capture hint (first battle only)
    if (result.damage > 0 && action.targetId) this.checkAndShowCaptureHint(action.targetId)
    const sizing = this.drawSizes()

    // Show message; the next turn waits for both the message and the animations
    Promise.all([this.hud.showMessage(result.message), attackAnimation, sizing]).then(() => {
      this.hud.updatePlayerStats(this.battle.playerSquad)
      this.hud.updateEnemyStats(this.battle.enemySquad, this.enemyPositions)

      // Check flee
      if (this.battle.state === 'fled') {
        this.handleFlee()
        return
      }

      this.advanceToNextTurn()
    })
  }

  /**
   * Check if we should show the capture hint tooltip
   * Shows when an enemy's HP drops below 50% for the first time
   * Only shows until player has successfully captured their first monster
   */
  private checkAndShowCaptureHint(targetId: string): void {
    // Only show once per battle
    if (this.captureHintShown) return

    // Only show until player has captured their first monster
    if (isTutorialComplete('tutorial-first-capture')) return

    // Find the enemy that was just hit
    const enemy = this.battle.enemySquad.find((e) => e.combatantId === targetId)
    if (!enemy) return

    // Check if enemy HP is below 50% and still alive
    const hpRatio = enemy.stats.currentHp / enemy.stats.maxHp
    if (hpRatio >= 0.5 || enemy.stats.currentHp <= 0) return

    // Show the capture hint!
    this.captureHintShown = true

    // Get the Capture button position from the HUD
    const buttonPos = this.hud.getButtonPosition('capture')
    if (!buttonPos) return

    // Delay slightly so it appears after the damage animation
    this.time.delayedCall(800, () => {
      // Clean up any existing tooltip
      if (this.activeTooltip) {
        this.activeTooltip.destroy()
      }

      // Highlight the Capture button
      this.hud.highlightButton('capture')

      this.activeTooltip = new BattleTooltip(this, {
        message: "The monster is getting tired! Try using Capture to make it your friend!",
        targetX: buttonPos.x,
        targetY: buttonPos.y,
        position: 'above',
        autoDismissMs: 8000,
        showArrow: true,
        pulseTarget: false, // HUD provides its own highlight
      })

      this.activeTooltip.setOnDismiss(() => {
        this.activeTooltip = null
        this.hud.clearHighlight()
      })
    })
  }

  /** The arrow and star of Copy, then the copied move as the pet makes it. */
  private animateCopy(action: BattleAction, result: ActionResult): Promise<void> {
    const { ability, fromId } = result.copied!
    const from = this.findSprite(fromId)
    const to = this.findSprite(action.actorId)
    const copy = from && to ? playCopy(this, from, to) : Promise.resolve()
    return copy.then(() =>
      result.damage > 0 ? this.animateAttack(action, result, ability) : undefined,
    )
  }

  private async animateStrikes(action: BattleAction, result: ActionResult): Promise<void> {
    for (const strike of result.strikes ?? [result]) await this.animateAttack(action, strike)
  }

  /** @param copied the move Copy repeated, which is not among the attacker's own */
  private animateAttack(
    action: BattleAction,
    result: ActionResult,
    copied?: Ability | null,
  ): Promise<void> {
    const attacker = this.findCurrentCombatant(action.actorId)
    const own = action.abilityId
      ? (attacker?.abilities.find((a) => a.abilityId === action.abilityId) ?? null)
      : null
    const known = copied === undefined ? own : copied
    // Saved monsters carry their own copy of each attack, which can be older
    // than the game's data, so the look is read from the data.
    const ability = known && (getAbility(known.abilityId) ?? known)

    const hits = result.targetResults.flatMap((hit) => {
      const sprite = this.findSprite(hit.targetId)
      // As this strike left it: a second one may have knocked it out since
      const target = result.battle.enemySquad
        .concat(result.battle.playerSquad)
        .find((c) => c.combatantId === hit.targetId)
      if (!sprite || !target) return []
      const plan = selectBattleEffect(ability, hit, target.stats.currentHp)
      return plan ? [{ target: sprite, damage: hit.damage, plan }] : []
    })

    return playBattleEffect(
      { scene: this, attacker: this.findSprite(action.actorId) },
      hits,
    )
  }

  private animatePowerUp(action: BattleAction, result: ActionResult): Promise<void> {
    const attacker = this.findCurrentCombatant(action.actorId)
    const used = findPowerUp(action.itemId ?? '')
    if (!attacker || !used || (used.id !== 'fire' && used.id !== 'lightning' && used.id !== 'plant')) {
      return Promise.resolve()
    }
    const look =
      used.id !== 'plant' ? used.id : isMatchingPet(attacker, used.id) ? 'giant-vine' : 'vine'
    const plans = selectPowerUpEffects(
      look,
      result.targetResults,
      (targetId) => this.findCurrentCombatant(targetId)?.stats.currentHp ?? 0,
      getSizeFactor(attacker),
    )
    const hits = result.targetResults.flatMap((hit, i) => {
      const sprite = this.findSprite(hit.targetId)
      return sprite ? [{ target: sprite, damage: hit.damage, plan: plans[i] }] : []
    })

    return playBattleEffect(
      { scene: this, attacker: this.findSprite(action.actorId) },
      hits,
    )
  }

  /**
   * Draws every fighter at the size its Size power-up gives it, or back at its own. Resolves once
   * the changes have been seen.
   */
  private drawSizes(): Promise<void> {
    const changes = [...this.battle.playerSquad, ...this.battle.enemySquad].map((combatant) => {
      const sprite = this.findSprite(combatant.combatantId)
      const factor = getSizeFactor(combatant)
      const drawn = sprite && this.drawnSizes.get(sprite)
      const from = drawn?.factor ?? 1
      if (!sprite || factor === from) return Promise.resolve()

      drawn?.tween.stop()
      const base = drawn?.base ?? sprite.scaleX
      return new Promise<void>((resolve) => {
        const tween = this.tweens.addCounter({
          from,
          to: factor,
          duration: SIZE_CHANGE_MS,
          ease: 'Back.easeOut',
          onUpdate: (tw) => this.drawSize(sprite, base, tw.getValue() ?? factor),
          onComplete: () => {
            this.drawSize(sprite, base, factor)
            resolve()
          },
          onStop: () => resolve(),
        })
        this.drawnSizes.set(sprite, { factor, base, tween })
      })
    })
    return Promise.all(changes).then(() => undefined)
  }

  /**
   * A fighter keeps its feet where they were, so a grown one does not cover the health bar below it
   * and a shrunken one does not float.
   */
  private drawSize(sprite: BattleSprite, base: number, factor: number): void {
    sprite.setScale(base * factor)
    sprite.setOrigin(0.5, 1 - 0.5 / factor)
  }

  /**
   * Finishes any size still changing. An attack's look reads a picture's scale and puts it back
   * afterwards, so it must not start halfway through a change.
   */
  private settleSizes(): void {
    this.drawnSizes.forEach(({ factor, base, tween }, sprite) => {
      tween.stop()
      this.drawSize(sprite, base, factor)
    })
  }

  private countFightEnd(outcome: 'won' | 'lost' | 'fled'): void {
    // The Monster Lab's practice fights have no game behind them
    if (!hasGameState(this)) return
    fightEnded({
      bossId: this.isBossBattle ? this.bossData?.bossId : undefined,
      areaId: this.areaId,
      outcome,
      level: getGameState(this).player.level,
    })
  }

  private handleVictory(): void {
    this.phase = 'victory'
    this.countFightEnd('won')
    this.dragonArt?.clear()

    // Play victory music
    playMusic(MUSIC_KEYS.VICTORY_FANFARE, { loop: false })

    // For boss battles, use boss rewards; otherwise calculate normal rewards
    const isBoss = this.isBossBattle && this.bossData
    const bossRewards = isBoss ? this.bossData!.rewards : null
    const normalRewards = calculateBattleRewards(this.battle)

    const earned = bossRewards
      ? { experience: bossRewards.experience, gold: bossRewards.gold, stardust: bossRewards.stardust ?? 0 }
      : normalRewards
    const rewards = { ...earned, experience: addGearExperience(this.battle, earned.experience) }

    // Generate loot (for non-boss battles)
    const speciesIds = this.sceneData.enemySpeciesIds ?? []
    const loot = isBoss ? bossRewards!.guaranteedItems : generateBattleLoot(speciesIds)
    let finds: SortedFinds = { kept: [], leftBehind: [] }
    let gearName: string | undefined

    try {
      const { state, ...sorted } = addFightFinds(getGameState(this), loot, {
        pastMaxStack: bossRewards !== null,
      })
      finds = sorted
      setGameState(this, state)

      // Apply bond increases to squad
      if (state.squad.length > 0) {
        const updatedSquad = applyPostBattleBond(state.squad, true)
        setGameState(this, updateSquad(state, updatedSquad))

        // Emit bond events
        for (let i = 0; i < updatedSquad.length; i++) {
          const monster = updatedSquad[i]
          const oldMonster = state.squad[i]
          if (monster.bondLevel !== oldMonster.bondLevel) {
            EventBus.emit(GAME_EVENTS.BOND_INCREASED, {
              monster,
              amount: monster.bondLevel - oldMonster.bondLevel,
              newLevel: monster.bondLevel,
            })
          }
        }
      }

      // A caught monster has left the enemy squad, so those left are the beaten ones
      const wonState = getGameState(this)
      const beaten = this.battle.enemySquad.length
      const wonStats = incrementStat(wonState.achievementStats, 'monstersDefeated', beaten)
      setGameState(this, updateAchievementStats(wonState, wonStats))

      // Mark boss as defeated
      if (isBoss) {
        const updatedState = getGameState(this)
        setGameState(this, addDefeatedBoss(updatedState, this.bossData!.bossId))

        const gear = giveGear(getGameState(this), this.bossData!.rewards.equipmentId)
        setGameState(this, gear.state)
        gearName = gear.piece?.name

        // Track boss defeat for quests
        const stateAfterBoss = getGameState(this)
        const questsAfterBoss = trackBossDefeat(stateAfterBoss.activeQuests, this.bossData!.bossId)
        if (questsAfterBoss !== stateAfterBoss.activeQuests) {
          setGameState(this, updateActiveQuests(stateAfterBoss, questsAfterBoss))
        }
      }

      // Track monster defeats for quests
      if (speciesIds.length > 0) {
        const stateForQuests = getGameState(this)
        let updatedQuests = stateForQuests.activeQuests
        for (const speciesId of speciesIds) {
          updatedQuests = trackDefeat(updatedQuests, speciesId)
        }
        if (updatedQuests !== stateForQuests.activeQuests) {
          setGameState(this, updateActiveQuests(stateForQuests, updatedQuests))
        }
      }

      // Discover encountered species
      if (speciesIds.length > 0) {
        const updatedState = getGameState(this)
        const newDiscovered = discoverMultipleSpecies(updatedState.discoveredSpecies, speciesIds)
        if (newDiscovered !== updatedState.discoveredSpecies) {
          setGameState(this, updateDiscoveredSpecies(updatedState, newDiscovered))
          EventBus.emit(GAME_EVENTS.BESTIARY_UPDATED, {
            discovered: newDiscovered,
            newCount: newDiscovered.length - updatedState.discoveredSpecies.length,
          })
        }
      }
    } catch {
      // No game state
    }

    // Victory flash
    this.cameras.main.flash(300, 255, 255, 200)

    this.hud.hideCommandMenu()

    // For boss battles, show defeat dialog before victory message
    if (isBoss && this.bossData!.defeatDialog.length > 0) {
      this.showBossDefeatDialog(rewards, finds, gearName)
    } else {
      this.showVictoryMessage(rewards, finds, gearName)
    }
  }

  private showBossDefeatDialog(
    rewards: { experience: number; gold: number; stardust: number },
    finds: SortedFinds,
    gearName: string | undefined,
  ): void {
    if (!this.bossData) return

    // Show defeat dialog via dialog scene
    this.scene.launch(SCENE_KEYS.DIALOG, {
      dialogTreeId: null,
      messages: this.bossData.defeatDialog,
      npcName: this.bossData.name,
      npcType: 'quest',
      parentSceneKey: SCENE_KEYS.BATTLE,
    })

    this.scene.pause()

    this.events.once('resume', () => this.showVictoryMessage(rewards, finds, gearName))
  }

  private showVictoryMessage(
    rewards: { experience: number; gold: number; stardust: number },
    finds: SortedFinds,
    gearName: string | undefined,
  ): void {
    const isBoss = this.isBossBattle && this.bossData
    const lootMsg = describeFinds(finds, gearName)
    const stardustMsg = rewards.stardust > 0 ? ` +${rewards.stardust} stardust` : ''
    const victoryMsg = isBoss
      ? `${this.bossData!.name} defeated! Gained ${rewards.experience} XP, ${rewards.gold} gold${stardustMsg}!${lootMsg}`
      : `Victory! Gained ${rewards.experience} XP, ${rewards.gold} gold${stardustMsg}!${lootMsg}`

    this.hud.showMessage(victoryMsg).then(() => {
      this.time.delayedCall(1000, () => {
        EventBus.emit(GAME_EVENTS.BATTLE_VICTORY, { rewards })
        EventBus.emit(GAME_EVENTS.BATTLE_END, { result: 'victory' })

        this.cameras.main.fadeOut(500)
        this.cameras.main.once('camerafadeoutcomplete', () => {
          // Store data before cleanUp() clears it
          const returnPosition = this.playerPosition ?? undefined
          const bossDefeated = isBoss ? this.bossData?.bossId : undefined
          this.cleanUp()
          if (this.exitEarly('victory')) return

          this.scene.start(SCENE_KEYS.WORLD, {
            newGame: false,
            battleResult: 'victory',
            rewards,
            spawnPosition: returnPosition,
            bossDefeated,
          })
        })
      })
    })
  }

  private handleDefeat(): void {
    this.dragonArt?.clear()
    this.phase = 'defeat'
    this.countFightEnd('lost')

    this.cameras.main.shake(500, 0.02)

    this.hud.hideCommandMenu()
    this.hud.showMessage('Your party was defeated...').then(() => {
      this.time.delayedCall(1500, () => {
        // Get current game state for recovery scene
        let gameState
        try {
          gameState = getGameState(this)
        } catch {
          // No game state, fallback to title
          EventBus.emit(GAME_EVENTS.BATTLE_END, { result: 'defeat' })
          this.cameras.main.fadeOut(800, 0, 0, 0)
          this.cameras.main.once('camerafadeoutcomplete', () => {
            this.cleanUp()
            this.scene.start(SCENE_KEYS.TITLE)
          })
          return
        }

        this.cameras.main.fadeOut(800, 0, 0, 0)
        this.cameras.main.once('camerafadeoutcomplete', () => {
          this.cleanUp()
          if (this.exitEarly('defeat')) return
          // Go to DefeatRecoveryScene instead of TitleScene
          this.scene.start(SCENE_KEYS.DEFEAT_RECOVERY, {
            gameState,
            defeatAreaId: this.areaId,
            defeatTimestamp: Date.now(),
          })
        })
      })
    })
  }

  private handleFlee(): void {
    this.dragonArt?.clear()
    this.phase = 'fled'
    this.countFightEnd('fled')

    this.hud.hideCommandMenu()
    // The message is already up: the action that got the player away showed its own.
    this.time.delayedCall(500, () => {
      EventBus.emit(GAME_EVENTS.BATTLE_END, { result: 'fled' })

      this.cameras.main.fadeOut(300)
      this.cameras.main.once('camerafadeoutcomplete', () => {
        // Store position before cleanUp() clears it
        const returnPosition = this.playerPosition ?? undefined
        this.cleanUp()
        if (this.exitEarly('fled')) return
        this.scene.start(SCENE_KEYS.WORLD, {
          newGame: false,
          battleResult: 'fled',
          spawnPosition: returnPosition,
        })
      })
    })
  }

  /** Hand the result to whoever started the battle, if they asked for it. */
  private exitEarly(result: BattleExitResult): boolean {
    const { onBattleExit } = this.sceneData
    if (!onBattleExit) return false
    onBattleExit(result)
    return true
  }

  private findSprite(combatantId: string): BattleSprite | undefined {
    const playerIndex = this.battle.playerSquad.findIndex((c) => c.combatantId === combatantId)
    if (playerIndex >= 0) return this.playerSprites[playerIndex]

    const enemyIndex = this.enemyPositions.findIndex((p) => p.combatantId === combatantId)
    if (enemyIndex >= 0) return this.enemySprites[enemyIndex]

    return undefined
  }

  private findCurrentCombatant(combatantId: string): BattleCombatant | undefined {
    return (
      this.battle.playerSquad.find((c) => c.combatantId === combatantId) ??
      this.battle.enemySquad.find((c) => c.combatantId === combatantId)
    )
  }

  private guessEnemyElement(enemy: BattleCombatant): MonsterElement {
    for (const ability of enemy.abilities) {
      if (ability.element !== 'neutral') return ability.element
    }
    return 'neutral'
  }

  private getElementColor(element: MonsterElement): number {
    const colors: Record<MonsterElement, number> = {
      fire: 0xef5350,
      water: 0x42a5f5,
      earth: 0x8d6e63,
      wind: 0x66bb6a,
      light: 0xffd54f,
      dark: 0x7e57c2,
      neutral: 0xbdbdbd,
    }
    return colors[element]
  }

  private cleanUp(): void {
    this.hud.destroy()
    this.drawnSizes.clear()
    this.playerSprites = []
    this.enemySprites = []
    this.enemyPositions = []
    this.currentTurnIndex = 0
    this.isBossBattle = false
    this.bossData = null
    this.playerPosition = null
    this.pendingAction = null
    this.lastTargetedEnemyId = null
    this.lastCommandTime = 0
    this.lastCommandChoice = null
    this.lastCommandAbilityId = null
    this.lastRoundNumber = 1
  }
}
