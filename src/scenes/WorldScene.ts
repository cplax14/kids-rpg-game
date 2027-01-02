import Phaser from 'phaser'
import { SCENE_KEYS, TILE_SIZE, DEPTH, GAME_WIDTH, GAME_HEIGHT, TEXT_STYLES } from '../config'
import { AchievementUnlock } from '../ui/overlays/AchievementUnlock'
import { LevelUpCelebration } from '../ui/overlays/LevelUpCelebration'
import { Player } from '../entities/Player'
import { InputSystem } from '../systems/InputSystem'
import type {
  MonsterSpecies,
  Ability,
  BattleCombatant,
  GameAreaDefinition,
  BossDefinition,
  TransitionZone,
  InteractableObject,
  ChestObject,
  SignObject,
  FountainObject,
  WaypointObject,
  TutorialStep,
  GuidanceMilestone,
  GuidanceMilestoneId,
} from '../models/types'
import {
  loadSpeciesData,
  loadAbilityData,
  getSpecies,
  calculateMonsterStats,
  getLearnedAbilitiesAtLevel,
  createMonsterInstance,
  addExperienceToMonsterWithInfo,
  type MonsterLevelUpResult,
} from '../systems/MonsterSystem'
import { XP_BENCH_PERCENTAGE } from '../models/constants'
import { createCombatantFromPlayer, createCombatantFromEnemy } from '../systems/CombatSystem'
import {
  addExperienceWithInfo,
  getEffectiveStats,
  updatePlayerStardust,
  getPlayerAbilitiesAtLevel,
  type StatChange,
  type PlayerLevelUpResult,
} from '../systems/CharacterSystem'
import { randomInt } from '../utils/math'
import { EventBus } from '../events/EventBus'
import { GAME_EVENTS } from '../events/GameEvents'
import {
  createInitialGameState,
  getGameState,
  setGameState,
  hasGameState,
  getPlayTime,
  setPlayTime,
  updatePlayer,
  updateInventory,
  updateSquad,
  updateMonsterStorage,
  updateDiscoveredSpecies,
  updateCurrentArea,
  updateActiveQuests,
  addVisitedArea,
  updateAchievementStats,
  addCompletedGuidanceMilestone,
  type GameState,
} from '../systems/GameStateManager'
import { areaEntered, gameLoading, gameStarted } from '../analytics/tracker'
import { createSquadCombatants } from '../systems/SquadSystem'
import { discoverMultipleSpecies } from '../systems/BestiarySystem'
import { addItem, getItem, loadItemData, getItemQuantity } from '../systems/InventorySystem'
import { loadEquipmentData } from '../systems/EquipmentSystem'
import { wearGear } from '../systems/GearEffectSystem'
import { loadDialogData } from '../systems/DialogSystem'
import { loadTraitData } from '../systems/TraitSystem'
import { loadEvolutionChains } from '../systems/EvolutionSystem'
import { NPC } from '../entities/NPC'
import { RoamingMonster } from '../entities/RoamingMonster'
import {
  getWalkablePositions,
  filterSafeZones,
  filterNearPlayerAndExits,
  getSafeZone,
  isInside,
  pickSpawnPositions,
  generateRoamingMonsters,
  generateRandomAreaEnemy,
} from '../systems/RoamingMonsterSystem'
import { MAX_ROAMING_MONSTERS, ROAMING_MULTI_ENEMY_CHANCE } from '../config'
import { Interactable } from '../entities/Interactable'
import type { TraitDefinition, EvolutionChain } from '../models/types'
import {
  loadAreaData,
  loadBossData,
  getArea,
  getBoss,
  getUndefeatedBosses,
  getProvenAreas,
  createBossEncounter,
} from '../systems/WorldSystem'
import {
  openChest,
  readSign,
  useFountain,
  checkTransition,
  isChestObject,
  isSignObject,
  isFountainObject,
  isWaypointObject,
} from '../systems/InteractableSystem'
import { giveEarnedGear, giveGear } from '../systems/GearRewardSystem'
import {
  isFastTravelHubAvailable,
  getUnlockedFastTravelDestinations,
  canFastTravelTo,
  getFastTravelSpawnPosition,
} from '../systems/FastTravelSystem'
import { generateMap, getCollisionTiles } from '../utils/mapGenerator'
import { initAudioSystem, playMusic, crossfadeMusic, playSfx, stopMusic, MUSIC_KEYS, SFX_KEYS } from '../systems/AudioSystem'
import { loadTutorialData, checkAndShowTutorial, shouldShowTutorial, showTutorial, isTutorialComplete, resetAllTutorials } from '../systems/TutorialSystem'
import { initDebug } from '../utils/debug'
import { autoSave, setSavePlace, type SavePlace } from '../systems/SaveSystem'
import {
  loadQuestData,
  trackAreaExploration,
  trackItemCollection,
  getQuestsForNpc,
} from '../systems/QuestSystem'
import { loadAchievementData, incrementStat } from '../systems/AchievementSystem'
import { earnAchievements, earnGold } from '../systems/AchievementRewardSystem'
import type { QuestDefinition, AchievementDefinition } from '../models/types'
import { QuestTrackerHUD } from '../ui/hud/QuestTrackerHUD'
import type { FoldableWindow } from '../ui/hud/foldParts'
import { forgetQuestNews, openQuestWindows } from '../systems/QuestWindowFolds'
import { AutoSaveIndicator } from '../ui/components/AutoSaveIndicator'
import { GuidanceHUD } from '../ui/hud/GuidanceHUD'
import { MapNews } from '../ui/hud/MapNews'
import { getShopInventory, opensNewStock } from '../systems/ShopSystem'
import { ObjectiveMarker } from '../ui/components/ObjectiveMarker'
import {
  loadGuidanceData,
  getAllMilestones,
  getMilestone,
  getCurrentMilestone,
  isMilestoneComplete,
  getAutoCompletableMilestones,
} from '../systems/GuidanceSystem'
import type { QuestIndicatorType } from '../entities/NPC'

interface WorldSceneData {
  readonly newGame: boolean
  /** Set when a game starts or a save is loaded. Without it the game being played keeps its place. */
  readonly savePlace?: SavePlace
  readonly areaId?: string
  readonly spawnPosition?: { x: number; y: number }
  readonly battleResult?: 'victory' | 'defeat' | 'fled'
  readonly rewards?: { experience: number; gold: number; stardust: number }
  readonly bossDefeated?: string
  readonly savedState?: import('../systems/GameStateManager').GameState
  /** Seconds, set when a save is loaded. */
  readonly playTime?: number
  /** Set when the map the player came from saved on the way out, for this one to show it. */
  readonly justSaved?: boolean
}

/**
 * Middles of the message rows, in window pixels. They sit under the Saved! badge and between a
 * phone's touch buttons, above the strip its browser can cover. 30 pixels of rise keep them clear.
 */
const MESSAGE_ROWS = { upper: 591, lower: 630 } as const
type MessageRow = keyof typeof MESSAGE_ROWS

export class WorldScene extends Phaser.Scene {
  private player!: Player
  private inputSystem!: InputSystem
  private map!: Phaser.Tilemaps.Tilemap | null
  private collisionLayer!: Phaser.Tilemaps.TilemapLayer | null
  private areaNameText!: Phaser.GameObjects.Text
  private lastPlayerTileX: number = -1
  private lastPlayerTileY: number = -1
  private inSafeZone: boolean = true
  private roamingMonsters: RoamingMonster[] = []
  private collisionBodies: Phaser.GameObjects.Zone[] = []
  private lastGeneratedMap: import('../utils/mapGenerator').GeneratedMap | null = null
  private roamingEncounterInProgress: boolean = false
  private npcs: NPC[] = []
  private currentAreaId: string = 'sunlit-village'
  private currentArea: GameAreaDefinition | null = null
  private interactables: Interactable[] = []
  private transitionZones: Phaser.GameObjects.Zone[] = []
  private transitionInProgress: boolean = false
  private bossEncounterInProgress: boolean = false
  private proceduralMapGraphics: Phaser.GameObjects.Graphics | null = null
  private decorationSprites: Phaser.GameObjects.Sprite[] = []
  private questTrackerHUD: QuestTrackerHUD | null = null
  private autoSaveIndicator: AutoSaveIndicator | null = null
  private guidanceHUD: GuidanceHUD | null = null
  private objectiveMarker: ObjectiveMarker | null = null
  private readonly news = new MapNews(this)
  /** Earned badges still to pop up. They outlive the map, as its news does. */
  private badgesToShow: AchievementDefinition[] = []
  private badgePopUp: AchievementUnlock | null = null
  /** Level ups and tips that are open or on their way. */
  private readonly covers = new Set<Promise<unknown>>()
  private levelUpsClosed: Promise<unknown> = Promise.resolve()
  private readonly rowMessages = new Map<MessageRow, Phaser.GameObjects.Text>()

  constructor() {
    super({ key: SCENE_KEYS.WORLD })
  }

  create(data: WorldSceneData): void {
    // Reset transition flags on scene create
    this.transitionInProgress = false
    this.bossEncounterInProgress = false
    this.levelUpsClosed = Promise.resolve()
    this.covers.clear()
    this.badgePopUp = null

    this.cameras.main.fadeIn(500, 0, 0, 0)

    // Initialize audio system
    initAudioSystem(this)

    if (data.savePlace) setSavePlace(data.savePlace)
    if (data.newGame || data.savedState) {
      setPlayTime(this, data.playTime ?? 0)
      gameLoading()
    }

    // Load game data into systems
    this.loadGameData()

    const isNewGame = !hasGameState(this)

    // Initialize game state - either from save or new
    if (data.savedState) {
      // Older saves list only the area they were made in
      setGameState(this, getProvenAreas(data.savedState).reduce(addVisitedArea, data.savedState))
    } else if (isNewGame) {
      setGameState(this, createInitialGameState('Hero'))
    }

    // Give starter content only when explicitly starting a new game
    // (not when loading a save - data.newGame is false when loading)
    if (data.newGame) {
      this.giveStarterContent()
      // Reset tutorial completion state so first battle tutorials trigger again
      resetAllTutorials()
      // Your Quest teaches the first steps, so a new player sees both windows open
      openQuestWindows()
    }

    if (data.newGame || data.savedState) {
      gameStarted(data.newGame ? 'new' : 'continued', getGameState(this))
    }

    // Determine which area to load
    const gameState = getGameState(this)
    this.currentAreaId = data.areaId ?? gameState.currentAreaId ?? 'sunlit-village'

    // Update game state with current area
    if (gameState.currentAreaId !== this.currentAreaId) {
      setGameState(this, updateCurrentArea(gameState, this.currentAreaId))
    }

    // Load the area
    this.loadArea(this.currentAreaId, data.spawnPosition)

    this.setupCamera()
    this.setupInput()
    this.showAreaName(this.currentArea?.name ?? 'Unknown Area')

    // Initialize debug mode for development testing
    initDebug(this, getGameState, setGameState)

    // Create quest tracker HUD
    // What a loaded hero did long ago is no news, nor is what is left of the game played before
    if (data.newGame || data.savedState) forgetQuestNews()
    const canPress = (pointer: Phaser.Input.Pointer): boolean =>
      this.covers.size === 0 && !this.inputSystem.isPadPress(pointer)
    this.questTrackerHUD = new QuestTrackerHUD(this, canPress)
    this.updateQuestTracker()

    // Create auto-save indicator
    this.autoSaveIndicator = new AutoSaveIndicator(this)
    if (data.justSaved) this.showSavedBadge()

    // Create guidance HUD for new player guidance
    this.guidanceHUD = new GuidanceHUD(this, canPress)
    this.guidanceHUD.setMilestones(getAllMilestones())
    this.updateGuidance()
    // What a loaded hero did long ago is no news, nor is what is left of the game played before
    if (data.newGame || data.savedState) {
      this.news.clear()
      this.badgesToShow = []
    }
    this.earnBadges()

    // Add quick-save hotkey (F5)
    this.setupQuickSaveHotkey()

    // Apply battle rewards if returning from victory
    if (data.battleResult === 'victory' && data.rewards) {
      this.applyBattleRewards(data.rewards, data.bossDefeated !== undefined)
      // Update guidance to check for battle-related milestone auto-completion
      this.time.delayedCall(100, () => {
        this.updateGuidance()
      })
    }

    // Play area music
    this.playAreaMusic()

    // Show tutorial on first area transition (when entering a new area that isn't the starting village)
    if (!data.newGame && this.currentAreaId !== 'sunlit-village') {
      // Use setTimeout to ensure scene is fully ready before showing tutorial
      this.time.delayedCall(100, () => {
        this.showTutorialCoordinated('first_area_transition')
      })
    }

    if (data.savedState) this.giveGearEarnedBefore()

    // Listen for fast travel requests from DialogScene
    const fastTravelHandler = (payload?: unknown) => {
      if (payload && typeof payload === 'object' && 'targetAreaId' in payload) {
        this.handleFastTravel(payload as { targetAreaId: string })
      }
    }
    EventBus.on(GAME_EVENTS.FAST_TRAVEL_REQUESTED, fastTravelHandler, this)

    // Listen for item additions to track quest progress
    const itemAddedHandler = (payload?: unknown) => {
      if (payload && typeof payload === 'object' && 'itemId' in payload && 'quantity' in payload) {
        const { itemId, quantity } = payload as { itemId: string; quantity: number }
        try {
          const state = getGameState(this)
          const updatedQuests = trackItemCollection(state.activeQuests, itemId, quantity)
          if (updatedQuests !== state.activeQuests) {
            setGameState(this, updateActiveQuests(state, updatedQuests))
          }
        } catch {
          // No game state yet
        }
      }
    }
    EventBus.on(GAME_EVENTS.ITEM_ADDED, itemAddedHandler, this)

    const menuSaveHandler = () => this.completeMilestone('save-game')
    EventBus.on(GAME_EVENTS.SAVE_GAME, menuSaveHandler, this)

    // Clean up event listeners when scene shuts down
    this.events.once('shutdown', () => {
      EventBus.off(GAME_EVENTS.FAST_TRAVEL_REQUESTED, fastTravelHandler, this)
      EventBus.off(GAME_EVENTS.ITEM_ADDED, itemAddedHandler, this)
      EventBus.off(GAME_EVENTS.SAVE_GAME, menuSaveHandler, this)

      // Keys, touches and quest progress come from outside the scene, so a closed map would go on
      // hearing them
      this.inputSystem.destroy()
      if (this.questTrackerHUD) {
        this.questTrackerHUD.destroy()
        this.questTrackerHUD = null
      }
      if (this.guidanceHUD) {
        this.guidanceHUD.destroy()
        this.guidanceHUD = null
      }
      if (this.objectiveMarker) {
        this.objectiveMarker.destroy()
        this.objectiveMarker = null
      }
      if (this.autoSaveIndicator) {
        this.autoSaveIndicator.destroy()
        this.autoSaveIndicator = null
      }
    })
  }

  update(): void {
    // Guard against update being called before player/input are initialized
    if (!this.player || !this.inputSystem) {
      return
    }

    this.showNews()

    const input = this.inputSystem.getState()
    this.player.update(input)
    if (input.cancel) this.toggleQuestWindows()

    // Manual transition zone check as fallback
    this.checkTransitionZones()

    // Update roaming monsters
    const playerPos = this.player.getPosition()
    for (const monster of this.roamingMonsters) {
      monster.update(playerPos.x, playerPos.y)
    }

    const inReach = this.findInReach()
    for (const place of [...this.npcs, ...this.interactables]) {
      if (place === inReach) {
        place.showPrompt()
      } else {
        place.hidePrompt()
      }
    }
    this.uncover(inReach)

    if (input.interact && inReach) {
      if (inReach instanceof NPC) {
        this.handleNpcInteraction(inReach)
      } else {
        this.handleInteractableInteraction(inReach)
      }
    }

    if (input.menu) {
      this.openMenu()
    }

    // Update objective marker visibility based on player distance
    if (this.objectiveMarker && this.objectiveMarker.getIsVisible()) {
      const target = this.objectiveMarker.getTargetPosition()
      const place = inReach?.getPosition()
      const isPromptThere = place?.x === target.x && place.y === target.y
      this.objectiveMarker.updateDistanceFromPlayer(playerPos.x, playerPos.y, isPromptThere)
    }
  }

  /**
   * The villager or object that E acts on: the nearest in the hero's reach. Reaches overlap, such as
   * those of the village sign and the guide behind it, so one alone gets the hint. This asks each
   * frame instead of waiting for overlap callbacks, which skip frames on screens faster than the
   * 60 physics steps a second.
   */
  private findInReach(): NPC | Interactable | null {
    const { sprite } = this.player
    const distanceTo = (place: NPC | Interactable): number =>
      Phaser.Math.Distance.BetweenPoints(sprite, place.getPosition())
    const [nearest] = [...this.npcs, ...this.interactables]
      .filter((place) => this.physics.overlap(sprite, place.getInteractionZone()))
      .sort((a, b) => distanceTo(a) - distanceTo(b))
    return nearest ?? null
  }

  private loadArea(areaId: string, spawnPosition?: { x: number; y: number }): void {
    this.currentArea = getArea(areaId) ?? null

    if (!this.currentArea) {
      this.createFallbackMap()
      this.createPlayer({ newGame: false }, spawnPosition)
      return
    }

    // Track visited area for fast travel system
    try {
      const state = getGameState(this)
      const newState = addVisitedArea(state, areaId)
      areaEntered(areaId, newState !== state, state.player.level)
      if (newState !== state) {
        setGameState(this, newState)
        this.tellOfNewGear(areaId)
      }
    } catch {
      // Game state not yet initialized
    }

    // Clear previous area content
    this.clearAreaContent()

    // Load map based on area type
    if (this.currentArea.terrainType === 'village') {
      this.createVillageMap()
    } else {
      this.createProceduralMap(this.currentArea)
    }

    // Create player (must be before the exits, bosses and monsters, which detect overlap with it)
    this.createPlayer({ newGame: false }, spawnPosition)

    // Create NPCs in village areas
    if (this.currentArea.terrainType === 'village') {
      this.createNPCs()
    }

    // Create transition zones
    this.createTransitionZones(this.currentArea)

    // Create interactables
    this.createInteractables(this.currentArea)

    // Check for boss encounters
    this.setupBossEncounters(this.currentArea)

    // Spawn roaming monsters (non-safe areas with encounters)
    this.spawnRoamingMonsters(this.currentArea)

    // Track area exploration for quests
    this.trackAreaForQuests(this.currentAreaId)

    // Update NPC quest indicators
    this.updateNpcQuestIndicators()

    // Update quest tracker
    this.updateQuestTracker()
  }

  private tellOfNewGear(areaId: string): void {
    const shop = getShopInventory('village-shop')
    if (shop && opensNewStock(shop, areaId)) {
      this.news.add({ text: 'The village shop has new gear!', color: '#a5d6a7' })
    }
  }

  private trackAreaForQuests(areaId: string): void {
    try {
      const state = getGameState(this)
      const updatedQuests = trackAreaExploration(state.activeQuests, areaId)

      if (updatedQuests !== state.activeQuests) {
        setGameState(this, updateActiveQuests(state, updatedQuests))
        this.updateQuestTracker()
      }
    } catch {
      // No game state yet
    }
  }

  private clearAreaContent(): void {
    // Destroy NPCs
    for (const npc of this.npcs) {
      npc.destroy()
    }
    this.npcs = []

    // Destroy roaming monsters
    for (const monster of this.roamingMonsters) {
      monster.destroy()
    }
    this.roamingMonsters = []

    // Destroy interactables
    for (const interactable of this.interactables) {
      interactable.destroy()
    }
    this.interactables = []

    // Destroy transition zones
    for (const zone of this.transitionZones) {
      zone.destroy()
    }
    this.transitionZones = []

    // Destroy collision bodies
    for (const body of this.collisionBodies) {
      body.destroy()
    }
    this.collisionBodies = []

    // Destroy procedural map graphics
    if (this.proceduralMapGraphics) {
      this.proceduralMapGraphics.destroy()
      this.proceduralMapGraphics = null
    }

    // Destroy decoration sprites
    for (const sprite of this.decorationSprites) {
      sprite.destroy()
    }
    this.decorationSprites = []

    // Destroy map
    if (this.map) {
      this.map.destroy()
      this.map = null
    }

    this.collisionLayer = null
    this.lastGeneratedMap = null
    this.roamingEncounterInProgress = false
  }

  private createVillageMap(): void {
    const mapWidth = 30
    const mapHeight = 30

    // Create solid grass background with color variation
    this.proceduralMapGraphics = this.add.graphics()
    this.renderVillageGround(mapWidth, mapHeight)

    // Add decorative sprites from Mixel tilesets
    this.addVillageDecorations(mapWidth, mapHeight)

    // Add village square decorations (cobblestones, stumps, etc.)
    this.addVillageSquareDecorations()

    // The village has no obstacles, so every tile is walkable for roaming monsters
    this.lastGeneratedMap = {
      width: mapWidth,
      height: mapHeight,
      groundLayer: new Array<number>(mapWidth * mapHeight).fill(0),
      objectLayer: new Array<number>(mapWidth * mapHeight).fill(-1),
    }

    // Set world bounds
    this.physics.world.setBounds(0, 0, mapWidth * TILE_SIZE, mapHeight * TILE_SIZE)
  }

  private renderVillageGround(mapWidth: number, mapHeight: number): void {
    if (!this.proceduralMapGraphics) return

    // Base grass colors for variety
    const grassColors = [0x4a7c3f, 0x5a8c4a, 0x4d8043, 0x528847]

    for (let y = 0; y < mapHeight; y++) {
      for (let x = 0; x < mapWidth; x++) {
        // Pick grass color based on position for natural variation
        const colorIndex = (x + y * 3 + Math.floor(x / 3) + Math.floor(y / 2)) % grassColors.length
        const color = grassColors[colorIndex]

        this.proceduralMapGraphics.fillStyle(color, 1)
        this.proceduralMapGraphics.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)

        // Add dirt path in center cross pattern
        const isMainPath = (x >= 13 && x <= 16 && (y < 7 || y > 22)) ||
                          (y >= 14 && y <= 16 && (x < 7 || x > 22)) ||
                          (x >= 7 && x <= 22 && y >= 7 && y <= 22)

        if (isMainPath && x >= 8 && x <= 21 && y >= 8 && y <= 21) {
          // Village square area - lighter cobblestone
          this.proceduralMapGraphics.fillStyle(0x9e9e8e, 1)
          this.proceduralMapGraphics.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
        } else if ((x >= 13 && x <= 16) || (y >= 14 && y <= 16)) {
          // Main paths - dirt brown
          if ((x >= 13 && x <= 16) || (y >= 14 && y <= 16)) {
            const isDirt = (x >= 13 && x <= 16) || (y >= 14 && y <= 16)
            if (isDirt && !(x >= 8 && x <= 21 && y >= 8 && y <= 21)) {
              this.proceduralMapGraphics.fillStyle(0x8b7355, 1)
              this.proceduralMapGraphics.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
            }
          }
        }
      }
    }

    this.proceduralMapGraphics.setDepth(DEPTH.GROUND)
  }

  private addVillageDecorations(mapWidth: number, mapHeight: number): void {
    // Add grass tufts, flowers, and small bushes using Mixel sprites
    const hasNatureDetails = this.textures.exists('tileset-nature')
    const hasBushes = this.textures.exists('tileset-bushes')

    // Seeded random for consistent decoration placement
    const seed = 12345
    const random = (x: number, y: number) => {
      const n = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453
      return n - Math.floor(n)
    }

    // Nature details frames: 12x4 grid (48 tiles)
    // Row 0 (0-11): Tall grass tufts
    // Row 1 (12-23): Medium grass
    // Row 2 (24-35): Small grass/clover
    // Row 3 (36-47): Yellow flowers
    const grassFrames = [0, 1, 2, 3, 12, 13, 14, 24, 25, 26]
    const flowerFrames = [36, 37, 38, 39, 40, 41]

    // Bush frames: 12x10 grid (120 tiles)
    // Row 0 (0-11): Large to small bushes
    // Frames 9-11 are smaller bushes
    const smallBushFrames = [9, 10, 11]

    for (let y = 0; y < mapHeight; y++) {
      for (let x = 0; x < mapWidth; x++) {
        // Skip village square and paths
        const isPath = (x >= 8 && x <= 21 && y >= 8 && y <= 21) ||
                      (x >= 13 && x <= 16) ||
                      (y >= 14 && y <= 16)
        if (isPath) continue

        const r = random(x, y)

        // 20% chance for grass tuft decoration
        if (r < 0.20 && hasNatureDetails) {
          const frameIdx = Math.floor(random(x + 1, y) * grassFrames.length)
          const frameIndex = grassFrames[frameIdx]
          const sprite = this.add.sprite(
            x * TILE_SIZE + TILE_SIZE / 2,
            y * TILE_SIZE + TILE_SIZE / 2,
            'tileset-nature',
            frameIndex
          )
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // 8% chance for yellow flowers
        else if (r >= 0.20 && r < 0.28 && hasNatureDetails) {
          const frameIdx = Math.floor(random(x + 2, y) * flowerFrames.length)
          const frameIndex = flowerFrames[frameIdx]
          const sprite = this.add.sprite(
            x * TILE_SIZE + TILE_SIZE / 2,
            y * TILE_SIZE + TILE_SIZE / 2,
            'tileset-nature',
            frameIndex
          )
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // 5% chance for small bush
        else if (r >= 0.28 && r < 0.33 && hasBushes) {
          const frameIdx = Math.floor(random(x + 3, y) * smallBushFrames.length)
          const frameIndex = smallBushFrames[frameIdx]
          const sprite = this.add.sprite(
            x * TILE_SIZE + TILE_SIZE / 2,
            y * TILE_SIZE + TILE_SIZE / 2,
            'tileset-bushes',
            frameIndex
          )
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
      }
    }
  }

  private addVillageSquareDecorations(): void {
    const hasGround = this.textures.exists('tileset-ground')
    const hasRocks = this.textures.exists('tileset-rocks')
    const hasLargeRocks = this.textures.exists('tileset-rocks-large')
    const hasStumps = this.textures.exists('tileset-stumps')
    const hasRuins = this.textures.exists('tileset-ruins')

    // Seeded random for consistent placement
    const seed = 54321
    const random = (x: number, y: number) => {
      const n = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453
      return n - Math.floor(n)
    }

    // Ground tileset: 12x12 grid
    // Row 0 (0-11): Cobblestone pebble patterns
    // Row 1 (12-23): More pebbles
    const cobblestoneFrames = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15]

    // Rocks tileset: 12x2 grid (24 tiles)
    // Various sized rocks
    const smallRockFrames = [8, 9, 10, 11, 20, 21, 22, 23] // Smaller rocks

    // Stumps tileset: 64x64 frames
    // Frame 0: Large stump, Frame 1: Medium stump
    const stumpFrames = [0, 1]

    // Village square bounds (center area)
    const squareMinX = 9
    const squareMaxX = 20
    const squareMinY = 9
    const squareMaxY = 20

    // Add scattered cobblestone pebbles to the plaza
    if (hasGround) {
      for (let y = squareMinY; y <= squareMaxY; y++) {
        for (let x = squareMinX; x <= squareMaxX; x++) {
          // Skip NPC positions (approximate)
          const isNpcArea = (x >= 12 && x <= 14 && y >= 12 && y <= 14) || // Shopkeeper
                           (x >= 14 && x <= 16 && y >= 10 && y <= 12) || // Guide
                           (x >= 16 && x <= 18 && y >= 12 && y <= 14) || // Healer
                           (x >= 18 && x <= 20 && y >= 12 && y <= 14)    // Evolution Sage
          if (isNpcArea) continue

          const r = random(x, y)
          // 25% chance for cobblestone decoration
          if (r < 0.25) {
            const frameIdx = Math.floor(random(x + 1, y) * cobblestoneFrames.length)
            const sprite = this.add.sprite(
              x * TILE_SIZE + TILE_SIZE / 2,
              y * TILE_SIZE + TILE_SIZE / 2,
              'tileset-ground',
              cobblestoneFrames[frameIdx]
            )
            sprite.setDepth(DEPTH.GROUND + 1)
            this.decorationSprites.push(sprite)
          }
        }
      }
    }

    // Add tree stumps as "benches" at corners of the square
    if (hasStumps) {
      const stumpPositions = [
        { x: 9, y: 9 },   // Top-left corner
        { x: 20, y: 9 },  // Top-right corner
        { x: 9, y: 20 },  // Bottom-left corner
        { x: 20, y: 20 }, // Bottom-right corner
      ]

      stumpPositions.forEach((pos, i) => {
        const frameIndex = stumpFrames[i % stumpFrames.length]
        const sprite = this.add.sprite(
          pos.x * TILE_SIZE + TILE_SIZE / 2,
          pos.y * TILE_SIZE + TILE_SIZE / 2,
          'tileset-stumps',
          frameIndex
        )
        sprite.setDepth(DEPTH.BELOW_PLAYER)
        this.decorationSprites.push(sprite)
      })
    }

    // Add some decorative rocks around plaza edges
    if (hasRocks) {
      const rockPositions = [
        { x: 8, y: 11 },
        { x: 21, y: 13 },
        { x: 10, y: 21 },
        { x: 19, y: 8 },
      ]

      rockPositions.forEach((pos, i) => {
        const frameIndex = smallRockFrames[i % smallRockFrames.length]
        const sprite = this.add.sprite(
          pos.x * TILE_SIZE + TILE_SIZE / 2,
          pos.y * TILE_SIZE + TILE_SIZE / 2,
          'tileset-rocks',
          frameIndex
        )
        sprite.setDepth(DEPTH.BELOW_PLAYER)
        this.decorationSprites.push(sprite)
      })
    }

    // Add a central feature - maybe a small well or fountain marker
    // Using a rock formation in the center
    if (hasLargeRocks) {
      const centerSprite = this.add.sprite(
        15 * TILE_SIZE + TILE_SIZE / 2,
        17 * TILE_SIZE + TILE_SIZE / 2,
        'tileset-rocks-large',
        0
      )
      centerSprite.setDepth(DEPTH.BELOW_PLAYER)
      this.decorationSprites.push(centerSprite)
    }
  }

  private createProceduralMap(area: GameAreaDefinition): void {
    const mapWidth = area.mapWidth
    const mapHeight = area.mapHeight

    // Collect entry/exit/reserved positions
    const entryPoints = area.transitions
      .filter((t) => t.targetAreaId !== this.currentAreaId)
      .map((t) => t.targetPosition)

    const exitPoints = area.transitions.map((t) => ({
      x: t.triggerBounds.x + t.triggerBounds.width / 2,
      y: t.triggerBounds.y + t.triggerBounds.height / 2,
    }))

    const reservedPositions = [
      ...area.interactables.map((i) => i.position),
      ...this.getBossPositions(area),
    ]

    // Generate the map
    const generatedMap = generateMap({
      width: mapWidth,
      height: mapHeight,
      terrainType: area.terrainType,
      entryPoints,
      exitPoints,
      reservedPositions,
    })

    // Store generated map for roaming monster walkable tile calculation
    this.lastGeneratedMap = generatedMap

    // Render the map using graphics
    this.proceduralMapGraphics = this.add.graphics()
    this.renderProceduralMap(generatedMap, area.terrainType)

    // Create collision bodies for obstacles
    this.createProceduralCollisions(generatedMap, area.terrainType, mapWidth, mapHeight)

    // Set world bounds
    this.physics.world.setBounds(0, 0, mapWidth * TILE_SIZE, mapHeight * TILE_SIZE)
  }

  private getBossPositions(area: GameAreaDefinition): ReadonlyArray<{ x: number; y: number }> {
    return area.bossIds
      .map((id) => getBoss(id))
      .filter((boss): boss is BossDefinition => boss !== undefined)
      .map((boss) => boss.position)
  }

  private renderProceduralMap(
    map: { groundLayer: ReadonlyArray<number>; objectLayer: ReadonlyArray<number>; width: number; height: number },
    terrainType: 'village' | 'forest' | 'cave' | 'volcano' | 'grotto' | 'swamp',
  ): void {
    if (!this.proceduralMapGraphics) return

    const tileColors = this.getTileColors(terrainType)

    // Forest grass color palette - brighter, more vibrant greens like the Mixel sample
    const forestGrassLight = 0x7cb342  // Bright lime green
    const forestGrassDark = 0x689f38   // Slightly darker green

    // Volcano color palette - fiery reds and dark obsidian
    const volcanoLavaLight = 0x8b3500  // Deep red-orange
    const volcanoLavaDark = 0x5a1a00   // Darker lava

    // Grotto color palette - sandy beaches and underwater tones
    const grottoSandLight = 0xdeb887  // Light tan
    const grottoSandDark = 0xc4a777   // Darker sand

    // Swamp color palette - murky browns and greens
    const swampMudLight = 0x4a3d2e   // Light mud
    const swampMudDark = 0x3d2817    // Dark mud

    // Render ground layer with color variation
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const index = y * map.width + x
        const tile = map.groundLayer[index]

        let color: number
        if (terrainType === 'forest') {
          // Checkerboard pattern for subtle grass variation
          const isLight = (x + y) % 2 === 0
          color = tile === 7 ? 0x8d6e4c : (isLight ? forestGrassLight : forestGrassDark)
        } else if (terrainType === 'volcano') {
          // Fiery volcanic terrain with obsidian and lava tones
          const isLight = (x + y) % 2 === 0
          color = tile === 41 ? 0x1a1a1a : (isLight ? volcanoLavaLight : volcanoLavaDark)
        } else if (terrainType === 'grotto') {
          // Sandy underwater grotto
          const isLight = (x + y) % 2 === 0
          color = tile === 51 ? grottoSandDark : (isLight ? grottoSandLight : grottoSandDark)
        } else if (terrainType === 'swamp') {
          // Murky swamp terrain
          const isLight = (x + y) % 2 === 0
          color = tile === 61 ? 0x2f4f2f : (isLight ? swampMudLight : swampMudDark)
        } else {
          color = tileColors[tile] ?? 0x333333
        }

        this.proceduralMapGraphics.fillStyle(color, 1)
        this.proceduralMapGraphics.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE)
      }
    }

    this.proceduralMapGraphics.setDepth(DEPTH.GROUND)

    // Render object layer with sprites
    this.renderProceduralObjects(map, terrainType)
  }

  private renderProceduralObjects(
    map: { objectLayer: ReadonlyArray<number>; width: number; height: number },
    terrainType: 'village' | 'forest' | 'cave' | 'volcano' | 'grotto' | 'swamp',
  ): void {
    const hasTrees =
      this.textures.exists('tileset-trees-large') && this.textures.exists('tileset-trees-small')
    const hasRocks = this.textures.exists('tileset-rocks')
    const hasMushrooms = this.textures.exists('tileset-mushrooms')
    const hasNature = this.textures.exists('tileset-nature')
    const hasBushes = this.textures.exists('tileset-bushes')
    const hasRuins = this.textures.exists('tileset-ruins')

    // Seeded random for sprite variation
    const random = (x: number, y: number, seed: number) => {
      const n = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453
      return n - Math.floor(n)
    }

    // foot: how far down the frame the trunk ends, since the tree's shadow reaches below it.
    // Small trees come twice, because a whole large tree can hide the player completely.
    const treePictures = [
      ...[0, 1, 2].map((frame) => ({ key: 'tileset-trees-large', frame, foot: 113 / 128 })),
      ...[9, 10, 11, 9, 10, 11].map((frame) => ({ key: 'tileset-trees-small', frame, foot: 54 / 64 })),
    ]

    // Small bush frames for undergrowth
    const smallBushFrames = [9, 10, 11]

    // The rocks that fit in the one square an obstacle takes up
    const rockFrames = [8, 9, 10, 11, 20, 21, 22, 23]

    // Mushroom frames from tileset-mushrooms (384x64 = 12x2 grid)
    const mushroomFrames = [0, 1, 2, 3, 4, 5, 12, 13, 14]

    // Flower frames from tileset-nature (yellow flowers row 3)
    const flowerFrames = [36, 37, 38, 39, 40, 41]

    // Tall grass frames from tileset-nature (row 0-1)
    const tallGrassFrames = [0, 1, 2, 3, 12, 13, 14]

    // One stretch of brick two squares wide and two high. Placed by row and column, not at random,
    // so the bricks run on from one wall square to the next.
    const wallFrames = [
      [24, 25],
      [36, 37],
    ]

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const index = y * map.width + x
        const tile = map.objectLayer[index]

        if (tile < 0) continue

        const posX = x * TILE_SIZE + TILE_SIZE / 2
        const posY = y * TILE_SIZE + TILE_SIZE / 2
        const r = random(x, y, 12345)

        // Trees (tiles 8, 9)
        if ((tile === 8 || tile === 9) && hasTrees) {
          const { key, frame, foot } = treePictures[Math.floor(r * treePictures.length)]

          // The trunk's foot stands on the bottom edge of the square the obstacle takes up
          const treeSprite = this.add.sprite(posX, posY + TILE_SIZE / 2, key, frame)
          treeSprite.setOrigin(0.5, foot)
          // Y-sort based on the trunk position (bottom of tree)
          treeSprite.setDepth(DEPTH.BELOW_PLAYER + y + 1)
          this.decorationSprites.push(treeSprite)
        }
        // Rocks (tiles 10, 11)
        else if ((tile === 10 || tile === 11) && hasRocks) {
          const frameIdx = Math.floor(r * rockFrames.length)
          const sprite = this.add.sprite(posX, posY, 'tileset-rocks', rockFrames[frameIdx])
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // Flowers (tiles 24, 25, 26)
        else if ((tile === 24 || tile === 25 || tile === 26) && hasNature) {
          const frameIdx = Math.floor(r * flowerFrames.length)
          const sprite = this.add.sprite(posX, posY, 'tileset-nature', flowerFrames[frameIdx])
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // Bushes (tile 27) - small bushes near trees for undergrowth
        else if (tile === 27 && hasBushes) {
          const frameIdx = Math.floor(r * smallBushFrames.length)
          const sprite = this.add.sprite(posX, posY, 'tileset-bushes', smallBushFrames[frameIdx])
          sprite.setDepth(DEPTH.BELOW_PLAYER + y)
          this.decorationSprites.push(sprite)
        }
        // Tall grass (tile 28)
        else if (tile === 28 && hasNature) {
          const frameIdx = Math.floor(r * tallGrassFrames.length)
          const sprite = this.add.sprite(posX, posY, 'tileset-nature', tallGrassFrames[frameIdx])
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // Mushrooms (tile 29)
        else if (tile === 29 && hasMushrooms) {
          const frameIdx = Math.floor(r * mushroomFrames.length)
          const sprite = this.add.sprite(posX, posY, 'tileset-mushrooms', mushroomFrames[frameIdx])
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // Cave walls (tiles 13, 14)
        else if ((tile === 13 || tile === 14) && hasRuins) {
          const sprite = this.add.sprite(posX, posY, 'tileset-ruins', wallFrames[y % 2][x % 2])
          sprite.setDepth(DEPTH.BELOW_PLAYER)
          this.decorationSprites.push(sprite)
        }
        // Stalagmites (tile 30)
        else if (tile === 30) {
          this.renderStalagmite(x * TILE_SIZE, y * TILE_SIZE)
        }
        // Cave crystals (tile 22) - keep as graphics for glow effect
        else if (tile === 22 && this.proceduralMapGraphics) {
          this.proceduralMapGraphics.fillStyle(0x00bcd4, 0.8)
          this.proceduralMapGraphics.fillTriangle(
            posX,
            y * TILE_SIZE + 4,
            posX + 8,
            y * TILE_SIZE + 28,
            posX - 8,
            y * TILE_SIZE + 28,
          )
        }
        // Volcano terrain tiles (40-46)
        else if (tile >= 40 && tile <= 46 && this.proceduralMapGraphics) {
          this.renderVolcanoTile(tile, posX, posY, y)
        }
        // Grotto terrain tiles (50-56)
        else if (tile >= 50 && tile <= 56 && this.proceduralMapGraphics) {
          this.renderGrottoTile(tile, posX, posY, y)
        }
        // Swamp terrain tiles (60-66)
        else if (tile >= 60 && tile <= 66 && this.proceduralMapGraphics) {
          this.renderSwampTile(tile, posX, posY, y)
        }
      }
    }
  }

  private renderStalagmite(left: number, top: number): void {
    const graphics = this.proceduralMapGraphics
    if (!graphics) return

    // The outline is the one around the rocks in the picture sheet, so both look like one set
    const OUTLINE = 0x543e1b
    const LIT_SIDE = 0xc9b79c
    const SHADED_SIDE = 0x8f7d66

    // Back to front: the tall spike stands before the two short ones
    const spikes = [
      { x: 8, tip: 13, base: 27, halfWidth: 5 },
      { x: 25, tip: 16, base: 28, halfWidth: 4 },
      { x: 16, tip: 3, base: 30, halfWidth: 7 },
    ]
    for (const { x, tip, base, halfWidth } of spikes) {
      const [middle, tipY, baseY] = [left + x, top + tip, top + base]
      graphics.fillStyle(OUTLINE, 1)
      graphics.fillTriangle(middle, tipY - 3, middle - halfWidth - 2, baseY + 1, middle + halfWidth + 2, baseY + 1)
      graphics.fillStyle(LIT_SIDE, 1)
      graphics.fillTriangle(middle, tipY, middle - halfWidth, baseY, middle, baseY)
      graphics.fillStyle(SHADED_SIDE, 1)
      graphics.fillTriangle(middle, tipY, middle, baseY, middle + halfWidth, baseY)
    }
  }

  private renderVolcanoTile(tile: number, posX: number, posY: number, row: number): void {
    if (!this.proceduralMapGraphics) return

    // Tile constants
    const LAVA_POOL = 42
    const VOLCANIC_WALL = 43
    const STEAM_VENT = 44
    const EMBER = 45
    const COOLED_ROCK = 46

    if (tile === LAVA_POOL) {
      // Lava pool - bright orange glow
      this.proceduralMapGraphics.fillStyle(0xff4500, 0.9)
      this.proceduralMapGraphics.fillCircle(posX, posY, TILE_SIZE / 2 - 2)
      // Inner glow
      this.proceduralMapGraphics.fillStyle(0xffcc00, 0.6)
      this.proceduralMapGraphics.fillCircle(posX, posY, TILE_SIZE / 4)
    } else if (tile === VOLCANIC_WALL) {
      // Volcanic wall - dark obsidian with jagged edges
      this.proceduralMapGraphics.fillStyle(0x1a1a1a, 1)
      this.proceduralMapGraphics.fillRect(
        posX - TILE_SIZE / 2,
        posY - TILE_SIZE / 2,
        TILE_SIZE,
        TILE_SIZE,
      )
      // Add some texture
      this.proceduralMapGraphics.fillStyle(0x2a2a2a, 0.5)
      this.proceduralMapGraphics.fillTriangle(
        posX - 8, posY - 12,
        posX + 4, posY,
        posX - 12, posY + 8,
      )
    } else if (tile === STEAM_VENT) {
      // Steam vent - light gray wisps
      this.proceduralMapGraphics.fillStyle(0xcccccc, 0.4)
      this.proceduralMapGraphics.fillCircle(posX, posY - 4, 6)
      this.proceduralMapGraphics.fillStyle(0xdddddd, 0.3)
      this.proceduralMapGraphics.fillCircle(posX + 4, posY - 10, 4)
      this.proceduralMapGraphics.fillCircle(posX - 3, posY - 14, 3)
    } else if (tile === EMBER) {
      // Floating ember particles
      this.proceduralMapGraphics.fillStyle(0xff8800, 0.8)
      this.proceduralMapGraphics.fillCircle(posX - 4, posY - 2, 2)
      this.proceduralMapGraphics.fillStyle(0xffcc00, 0.7)
      this.proceduralMapGraphics.fillCircle(posX + 3, posY + 4, 2)
      this.proceduralMapGraphics.fillStyle(0xff5500, 0.9)
      this.proceduralMapGraphics.fillCircle(posX + 1, posY - 6, 1)
    } else if (tile === COOLED_ROCK) {
      // Cooled rock formation
      this.proceduralMapGraphics.fillStyle(0x4a4a4a, 1)
      this.proceduralMapGraphics.fillRoundedRect(
        posX - TILE_SIZE / 3,
        posY - TILE_SIZE / 4,
        TILE_SIZE / 1.5,
        TILE_SIZE / 2,
        4,
      )
    }
  }

  private renderGrottoTile(tile: number, posX: number, posY: number, row: number): void {
    if (!this.proceduralMapGraphics) return

    // Tile constants
    const SHALLOW_WATER = 52
    const DEEP_WATER = 53
    const CORAL_WALL = 54
    const SEAWEED = 55
    const SHELL = 56

    if (tile === SHALLOW_WATER) {
      // Shallow water - turquoise with ripples
      this.proceduralMapGraphics.fillStyle(0x40e0d0, 0.6)
      this.proceduralMapGraphics.fillRect(
        posX - TILE_SIZE / 2,
        posY - TILE_SIZE / 2,
        TILE_SIZE,
        TILE_SIZE,
      )
      // Ripple effect
      this.proceduralMapGraphics.lineStyle(1, 0xffffff, 0.3)
      this.proceduralMapGraphics.strokeCircle(posX, posY, 8)
    } else if (tile === DEEP_WATER) {
      // Deep water - dark blue
      this.proceduralMapGraphics.fillStyle(0x0000cd, 0.8)
      this.proceduralMapGraphics.fillRect(
        posX - TILE_SIZE / 2,
        posY - TILE_SIZE / 2,
        TILE_SIZE,
        TILE_SIZE,
      )
      // Dark center for depth
      this.proceduralMapGraphics.fillStyle(0x000080, 0.5)
      this.proceduralMapGraphics.fillCircle(posX, posY, 10)
    } else if (tile === CORAL_WALL) {
      // Coral formation - pink/orange
      this.proceduralMapGraphics.fillStyle(0xff7f50, 1)
      this.proceduralMapGraphics.fillRoundedRect(
        posX - TILE_SIZE / 2 + 2,
        posY - TILE_SIZE / 2 + 2,
        TILE_SIZE - 4,
        TILE_SIZE - 4,
        6,
      )
      // Add coral branch details
      this.proceduralMapGraphics.fillStyle(0xff6347, 0.8)
      this.proceduralMapGraphics.fillCircle(posX - 6, posY - 4, 4)
      this.proceduralMapGraphics.fillCircle(posX + 4, posY + 3, 5)
    } else if (tile === SEAWEED) {
      // Seaweed - wavy green strands
      this.proceduralMapGraphics.fillStyle(0x2e8b57, 0.8)
      this.proceduralMapGraphics.fillRect(posX - 2, posY - 10, 3, 20)
      this.proceduralMapGraphics.fillRect(posX + 4, posY - 8, 3, 18)
      this.proceduralMapGraphics.fillRect(posX - 6, posY - 6, 3, 14)
    } else if (tile === SHELL) {
      // Decorative shell
      this.proceduralMapGraphics.fillStyle(0xffe4c4, 0.9)
      this.proceduralMapGraphics.fillCircle(posX, posY, 6)
      this.proceduralMapGraphics.fillStyle(0xffdab9, 0.7)
      this.proceduralMapGraphics.fillCircle(posX - 1, posY - 1, 4)
    }
  }

  private renderSwampTile(tile: number, posX: number, posY: number, row: number): void {
    if (!this.proceduralMapGraphics) return

    // Tile constants
    const DEEP_BOG = 62
    const TWISTED_ROOT = 63
    const DEAD_TREE = 64
    const GLOW_MUSHROOM = 65
    const FOG_PATCH = 66

    if (tile === DEEP_BOG) {
      // Deep bog - dark murky pit
      this.proceduralMapGraphics.fillStyle(0x1a1a0a, 0.9)
      this.proceduralMapGraphics.fillCircle(posX, posY, TILE_SIZE / 2 - 2)
      // Bubbles
      this.proceduralMapGraphics.fillStyle(0x2a2a1a, 0.6)
      this.proceduralMapGraphics.fillCircle(posX - 4, posY + 2, 3)
      this.proceduralMapGraphics.fillCircle(posX + 5, posY - 3, 2)
    } else if (tile === TWISTED_ROOT) {
      // Twisted roots
      this.proceduralMapGraphics.fillStyle(0x4a3728, 1)
      this.proceduralMapGraphics.fillRect(posX - 12, posY - 3, 24, 6)
      this.proceduralMapGraphics.fillRect(posX - 3, posY - 12, 6, 24)
      // Root knots
      this.proceduralMapGraphics.fillStyle(0x3a2718, 0.8)
      this.proceduralMapGraphics.fillCircle(posX, posY, 5)
    } else if (tile === DEAD_TREE) {
      // Dead tree trunk
      this.proceduralMapGraphics.fillStyle(0x2a2a2a, 1)
      this.proceduralMapGraphics.fillRect(posX - 6, posY - 20, 12, 40)
      // Branches
      this.proceduralMapGraphics.fillStyle(0x1a1a1a, 0.9)
      this.proceduralMapGraphics.fillRect(posX - 16, posY - 12, 12, 4)
      this.proceduralMapGraphics.fillRect(posX + 4, posY - 8, 14, 4)
    } else if (tile === GLOW_MUSHROOM) {
      // Glowing mushrooms - eerie light source
      this.proceduralMapGraphics.fillStyle(0x7fff00, 0.3)
      this.proceduralMapGraphics.fillCircle(posX, posY, 12) // Glow aura
      this.proceduralMapGraphics.fillStyle(0x556b2f, 1)
      this.proceduralMapGraphics.fillRect(posX - 2, posY, 4, 8) // Stem
      this.proceduralMapGraphics.fillStyle(0x7fff00, 0.9)
      this.proceduralMapGraphics.fillCircle(posX, posY - 2, 7) // Cap
    } else if (tile === FOG_PATCH) {
      // Fog patch - wispy gray
      this.proceduralMapGraphics.fillStyle(0x696969, 0.2)
      this.proceduralMapGraphics.fillCircle(posX, posY, 14)
      this.proceduralMapGraphics.fillStyle(0x808080, 0.15)
      this.proceduralMapGraphics.fillCircle(posX + 8, posY - 4, 10)
      this.proceduralMapGraphics.fillCircle(posX - 6, posY + 6, 8)
    }
  }

  private getTileColors(terrainType: 'village' | 'forest' | 'cave' | 'volcano' | 'grotto' | 'swamp'): Record<number, number> {
    if (terrainType === 'forest') {
      // All ground tiles should be grass colors - decorations are rendered as sprites
      return {
        0: 0x2d5a27, // dark grass
        1: 0x3d6b37, // dark grass 2
        7: 0x5a3d2b, // dirt
        // Fallback grass color for any decoration tiles that might appear in ground layer
        24: 0x2d5a27, // flower -> grass (rendered as sprite from object layer)
        25: 0x2d5a27, // flower 2 -> grass
        26: 0x2d5a27, // flower 3 -> grass
        28: 0x2d5a27, // tall grass -> grass (rendered as sprite)
      }
    } else if (terrainType === 'cave') {
      return {
        7: 0x3d3d3d, // stone floor
        10: 0x5a5a5a, // rock
        11: 0x4a4a4a, // rock 2
        13: 0x1a1a1a, // wall
        14: 0x0d0d0d, // wall 2
        22: 0x00bcd4, // crystal
        29: 0x2d2d2d, // dark stone
        30: 0x6a6a7a, // stalagmite
      }
    } else if (terrainType === 'volcano') {
      return {
        40: 0x8b2500, // lava floor (dark red-orange)
        41: 0x1a1a1a, // obsidian floor (dark gray/black)
        42: 0xff4500, // lava pool (bright orange)
        43: 0x2d1a1a, // volcanic wall (dark obsidian)
        44: 0xcccccc, // steam vent (light gray)
        45: 0xff8800, // ember (orange-yellow)
        46: 0x4a4a4a, // cooled rock (gray)
      }
    } else if (terrainType === 'grotto') {
      return {
        50: 0xdeb887, // sand floor (tan)
        51: 0xb8956e, // wet sand (darker tan)
        52: 0x40e0d0, // shallow water (turquoise)
        53: 0x0000cd, // deep water (dark blue)
        54: 0xff7f50, // coral wall (coral pink-orange)
        55: 0x2e8b57, // seaweed (sea green)
        56: 0xffe4c4, // shell (bisque/cream)
      }
    } else if (terrainType === 'swamp') {
      return {
        60: 0x3d2817, // mud floor (dark brown)
        61: 0x2f4f2f, // murky water (dark green)
        62: 0x1a1a0a, // deep bog (very dark)
        63: 0x4a3728, // twisted root (brown)
        64: 0x2a2a2a, // dead tree (dark gray)
        65: 0x7fff00, // glow mushroom (chartreuse)
        66: 0x696969, // fog patch (dim gray)
      }
    }
    return {
      0: 0x4caf50, // grass
    }
  }

  private createProceduralCollisions(
    map: { objectLayer: ReadonlyArray<number>; width: number; height: number },
    terrainType: 'village' | 'forest' | 'cave' | 'volcano' | 'grotto' | 'swamp',
    mapWidth: number,
    mapHeight: number,
  ): void {
    const collisionTiles = getCollisionTiles(terrainType)

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const index = y * map.width + x
        const tile = map.objectLayer[index]

        if (collisionTiles.includes(tile)) {
          const body = this.add.zone(
            x * TILE_SIZE + TILE_SIZE / 2,
            y * TILE_SIZE + TILE_SIZE / 2,
            TILE_SIZE - 4,
            TILE_SIZE - 4,
          )
          this.physics.add.existing(body, true)

          if (this.player?.sprite) {
            this.physics.add.collider(this.player.sprite, body)
          }

          this.collisionBodies.push(body)
        }
      }
    }
  }

  private createTransitionZones(area: GameAreaDefinition): void {
    for (const transition of area.transitions) {
      const { x, y, width, height } = transition.triggerBounds

      // Create zone - position at top-left corner since we'll set body position directly
      const zone = this.add.zone(x, y, width, height)
      zone.setOrigin(0, 0) // Top-left origin to match triggerBounds coordinates

      // Add physics body with correct position
      this.physics.add.existing(zone, true)
      const body = zone.body as Phaser.Physics.Arcade.StaticBody
      // Reset body to exact position with explicit size
      body.reset(x, y)
      body.setSize(width, height, false) // false = don't center the body

      zone.setData('transition', transition)

      // Set up overlap detection with player
      this.physics.add.overlap(
        this.player.sprite,
        zone,
        () => this.handleTransition(transition),
        undefined,
        this,
      )

      this.transitionZones.push(zone)

      // Add visual indicator for transition zones (arrow/glow effect)
      this.addTransitionIndicator(transition)
    }
  }

  private checkTransitionZones(): void {
    if (this.transitionInProgress) return

    const playerPos = this.player.getPosition()

    for (const zone of this.transitionZones) {
      const transition = zone.getData('transition') as TransitionZone
      if (!transition) continue

      const { x, y, width, height } = transition.triggerBounds

      // Check if player center is inside the transition bounds
      if (
        playerPos.x >= x &&
        playerPos.x <= x + width &&
        playerPos.y >= y &&
        playerPos.y <= y + height
      ) {
        this.handleTransition(transition)
        return
      }
    }
  }

  private addTransitionIndicator(transition: TransitionZone): void {
    const { x, y, width, height } = transition.triggerBounds
    const centerX = x + width / 2
    const centerY = y + height / 2

    const glow = this.add.graphics()
    glow.setDepth(DEPTH.BELOW_PLAYER + 1)
    glow.fillStyle(0x66bb6a, 0.3)
    glow.fillRoundedRect(x, y, width, height, 4)

    // The light brick of the caves swallows an arrow that fades with the glow, so the arrow is a
    // steady graphic of its own. Even solid white has a contrast of only about 3 with that brick,
    // hence the black edge.
    const arrow = this.add.graphics()
    arrow.setDepth(DEPTH.BELOW_PLAYER + 1)
    arrow.lineStyle(4, 0x000000)
    arrow.fillStyle(0xffffff)
    const drawArrow = (...corners: [number, number, number, number, number, number]): void => {
      // The fill covers the inner half of the line, which leaves an edge 2 wide
      arrow.strokeTriangle(...corners)
      arrow.fillTriangle(...corners)
    }

    // Determine exit direction based on zone position relative to map
    const mapWidth = (this.currentArea?.mapWidth ?? 30) * TILE_SIZE
    const mapHeight = (this.currentArea?.mapHeight ?? 30) * TILE_SIZE
    const zoneBottom = y + height
    const zoneRight = x + width

    if (y <= TILE_SIZE * 4) {
      // North exit - zone is near top
      drawArrow(centerX, y + 4, centerX - 10, y + 18, centerX + 10, y + 18)
    } else if (zoneBottom >= mapHeight - TILE_SIZE * 2) {
      // South exit - zone extends to bottom
      drawArrow(centerX, y + height - 4, centerX - 10, y + height - 18, centerX + 10, y + height - 18)
    } else if (x <= TILE_SIZE * 4) {
      // West exit - zone is near left
      drawArrow(x + 4, centerY, x + 18, centerY - 10, x + 18, centerY + 10)
    } else if (zoneRight >= mapWidth - TILE_SIZE * 2) {
      // East exit - zone extends to right
      drawArrow(x + width - 4, centerY, x + width - 18, centerY - 10, x + width - 18, centerY + 10)
    }

    // Pulse animation
    this.tweens.add({
      targets: glow,
      alpha: 0.4,
      duration: 1000,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    })

    this.decorationSprites.push(
      glow as unknown as Phaser.GameObjects.Sprite,
      arrow as unknown as Phaser.GameObjects.Sprite,
    )
  }

  private createInteractables(area: GameAreaDefinition): void {
    const gameState = getGameState(this)

    for (const definition of area.interactables) {
      const isUsed = gameState.openedChests.includes(definition.objectId)
      this.interactables.push(new Interactable(this, definition, isUsed))
    }
  }

  private setupBossEncounters(area: GameAreaDefinition): void {
    const gameState = getGameState(this)
    const undefeatedBosses = getUndefeatedBosses(area.areaId, gameState)

    for (const boss of undefeatedBosses) {
      // Create a zone at the boss position
      const zone = this.add.zone(
        boss.position.x,
        boss.position.y,
        TILE_SIZE * 2,
        TILE_SIZE * 2,
      )

      this.physics.add.existing(zone, true)
      zone.setData('boss', boss)

      // Create a visual indicator for the boss
      const bossIndicator = this.add.graphics()
      bossIndicator.fillStyle(0xff0000, 0.5)
      bossIndicator.fillCircle(boss.position.x, boss.position.y, TILE_SIZE)
      bossIndicator.setDepth(DEPTH.BELOW_PLAYER)

      // Boss encounter trigger
      this.physics.add.overlap(
        this.player.sprite,
        zone,
        () => this.triggerBossEncounter(boss),
        undefined,
        this,
      )
    }
  }

  private handleTransition(transition: TransitionZone): void {
    // Prevent multiple transitions (overlap callback fires every frame)
    if (this.transitionInProgress) {
      return
    }

    const gameState = getGameState(this)
    const result = checkTransition(transition, gameState)

    if (!result.allowed) {
      this.showWarningMessage(result.reason ?? 'Cannot enter this area.')
      return
    }

    this.transitionInProgress = true

    playSfx(SFX_KEYS.DOOR_OPEN)

    // Note: Tutorial for first area transition is shown in the new scene's create()
    // Don't show tutorials during transition as the scene is about to be destroyed

    // This map fades to black at once, so the next one shows the badge
    const justSaved = this.performAutoSave()

    // Fade out and transition to new area
    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    this.cameras.main.fadeOut(300)
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.WORLD, {
        newGame: false,
        areaId: transition.targetAreaId,
        spawnPosition: transition.targetPosition,
        justSaved,
      })
    })
  }

  private handleInteractableInteraction(interactable: Interactable): void {
    const definition = interactable.getDefinition()

    if (isChestObject(definition)) {
      this.handleChestInteraction(definition as ChestObject, interactable)
    } else if (isSignObject(definition)) {
      this.handleSignInteraction(definition as SignObject)
    } else if (isFountainObject(definition)) {
      this.handleFountainInteraction(definition as FountainObject)
    } else if (isWaypointObject(definition)) {
      this.handleWaypointInteraction(definition as WaypointObject)
    }
  }

  private handleChestInteraction(chest: ChestObject, interactable: Interactable): void {
    const gameState = getGameState(this)
    const result = openChest(chest, gameState)

    if (result.alreadyOpened) {
      this.showMessage('This chest is empty.')
      return
    }

    playSfx(SFX_KEYS.CHEST_OPEN)
    const gear = giveGear(result.newState, chest.contents.equipmentId)
    setGameState(this, gear.state)
    interactable.markAsUsed()
    this.earnBadges()

    // Build message
    const itemMessages = result.itemsGained.map(
      ({ itemId, quantity }) => `${getItem(itemId)?.name ?? itemId} x${quantity}`,
    )
    const goldMessage = result.goldGained > 0 ? `${result.goldGained} gold` : ''
    const parts = [gear.piece?.name ?? '', ...itemMessages, goldMessage].filter(
      (m) => m.length > 0,
    )

    this.showMessage(`Found: ${parts.join(', ')}!`)
  }

  /** Gives a loaded game the gear it had earned and never received, and says what came. */
  private giveGearEarnedBefore(): void {
    const { state, pieces } = giveEarnedGear(getGameState(this))
    if (pieces.length === 0) return

    setGameState(this, state)
    // Kept at once, so that closing the game now does not bring the same message at the next load
    this.performAutoSave(true)

    const names = pieces.map(({ name }) => name)
    const last = names.pop()!
    const list = names.length > 0 ? `${names.join(', ')} and ${last}` : last
    // A moment after the map, and after any tip that opens with it
    this.time.delayedCall(200, async () => {
      await Promise.all(this.covers)
      this.showDialog('New gear!', [`For what you did before, your bag now has: ${list}.`])
    })
  }

  private handleSignInteraction(sign: SignObject): void {
    this.showDialog('Sign', readSign(sign))
  }

  /** Opens these messages in the dialog box and holds the map until they are read. */
  private showDialog(npcName: string, messages: ReadonlyArray<string>): void {
    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    this.scene.launch(SCENE_KEYS.DIALOG, {
      dialogTreeId: null,
      messages,
      npcName,
      npcType: 'info',
    })

    this.scene.pause()

    this.events.once('resume', () => {
      this.inputSystem.setEnabled(true)
    })
  }

  private handleFountainInteraction(fountain: FountainObject): void {
    const gameState = getGameState(this)
    const result = useFountain(fountain, gameState)

    if (result.healed) {
      playSfx(SFX_KEYS.HEAL)
      setGameState(this, result.newState)
      this.showMessage(`Healed ${result.healAmount} HP!`)
    } else {
      this.showMessage('You are already at full health.')
    }
  }

  private handleWaypointInteraction(waypoint: WaypointObject): void {
    const gameState = getGameState(this)

    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    if (waypoint.waypointType === 'return') {
      // Return waypoint - simple confirmation dialog
      this.scene.launch(SCENE_KEYS.DIALOG, {
        dialogTreeId: 'fast-travel-return',
        npcName: 'Waypoint',
        npcType: 'info',
      })
    } else {
      // Hub waypoint - check if available and show destination selection
      if (!isFastTravelHubAvailable(gameState.defeatedBosses)) {
        // Hub not available yet
        this.scene.launch(SCENE_KEYS.DIALOG, {
          dialogTreeId: 'fast-travel-hub-unavailable',
          npcName: 'Travel Hub',
          npcType: 'info',
        })
      } else {
        // Hub available - get unlocked destinations
        const unlockedDestinations = getUnlockedFastTravelDestinations(
          gameState.defeatedBosses,
          gameState.visitedAreas,
        )

        this.scene.launch(SCENE_KEYS.DIALOG, {
          dialogTreeId: 'fast-travel-hub',
          npcName: 'Travel Hub',
          npcType: 'info',
          unlockedDestinations,
        })
      }
    }

    this.scene.pause()

    this.events.once('resume', () => {
      this.inputSystem.setEnabled(true)
    })
  }

  private handleFastTravel(data: { targetAreaId: string }): void {
    const { targetAreaId } = data
    const gameState = getGameState(this)

    // Validate fast travel is allowed
    if (targetAreaId !== 'sunlit-village') {
      if (!canFastTravelTo(targetAreaId, gameState.defeatedBosses, gameState.visitedAreas)) {
        this.showWarningMessage('You cannot travel to this area yet.')
        return
      }
    }

    // Prevent multiple transitions
    if (this.transitionInProgress) {
      return
    }
    this.transitionInProgress = true

    // Get spawn position for target area
    const spawnPosition = getFastTravelSpawnPosition(targetAreaId)

    // This map fades to black at once, so the next one shows the badge
    const justSaved = this.performAutoSave()

    // Disable input during transition
    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    // Play teleport sound (using existing SFX for now)
    playSfx(SFX_KEYS.MENU_SELECT)

    // Fade out and transition to new area
    this.cameras.main.fadeOut(500)
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.WORLD, {
        newGame: false,
        areaId: targetAreaId,
        spawnPosition,
        justSaved,
      })
    })
  }

  private triggerBossEncounter(boss: BossDefinition): void {
    // Prevent multiple triggers (overlap callback fires every frame)
    if (this.bossEncounterInProgress) {
      return
    }

    const gameState = getGameState(this)

    // Check if already defeated
    if (gameState.defeatedBosses.includes(boss.bossId)) {
      return
    }

    this.bossEncounterInProgress = true
    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    // Create boss encounter
    const encounter = createBossEncounter(boss.bossId)
    if (!encounter) {
      this.bossEncounterInProgress = false
      this.inputSystem.setEnabled(true)
      return
    }

    // Show intro dialog first
    this.scene.launch(SCENE_KEYS.DIALOG, {
      dialogTreeId: null,
      messages: boss.introDialog,
      npcName: boss.name,
      npcType: 'quest',
    })

    this.scene.pause()

    this.events.once('resume', () => {
      // Flash effect
      this.cameras.main.flash(300, 255, 255, 255)

      this.time.delayedCall(400, () => {
        const playerAbilities = this.getPlayerAbilities()
        const playerCombatant = wearGear(
          createCombatantFromPlayer(
            gameState.player.name,
            getEffectiveStats(gameState.player),
            playerAbilities,
          ),
          gameState.player.equipment,
        )

        const squadCombatants = createSquadCombatants(gameState.squad)

        // Discover boss species
        const newDiscovered = discoverMultipleSpecies(
          gameState.discoveredSpecies,
          [encounter.speciesId],
        )
        if (newDiscovered !== gameState.discoveredSpecies) {
          setGameState(this, updateDiscoveredSpecies(gameState, newDiscovered))
        }

        this.cameras.main.fadeOut(300)
        this.cameras.main.once('camerafadeoutcomplete', () => {
          this.scene.start(SCENE_KEYS.BATTLE, {
            playerCombatants: [playerCombatant, ...squadCombatants],
            enemyCombatants: [encounter.combatant],
            enemySpeciesIds: [encounter.speciesId],
            isBossBattle: true,
            bossData: boss,
            playerPosition: this.player.getPosition(),
            areaId: this.currentAreaId,
          })
        })
      })
    })
  }

  private showWarningMessage(message: string): void {
    const text = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2, message, {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      color: '#ef5350',
      stroke: '#000000',
      strokeThickness: 3,
      backgroundColor: 'rgba(0, 0, 0, 0.7)',
      padding: { x: 16, y: 8 },
    })
    text.setOrigin(0.5)
    text.setScrollFactor(0)
    text.setDepth(DEPTH.UI)

    this.tweens.add({
      targets: text,
      alpha: 0,
      duration: 2500,
      delay: 1500,
      ease: 'Power2',
      onComplete: () => text.destroy(),
    })
  }

  /** Shows a line at the bottom middle of the window for three seconds, in place of its row's last. */
  private showMessage(
    message: string,
    {
      row = 'lower',
      fontSize = '16px',
      color = '#ffd54f',
    }: { row?: MessageRow; fontSize?: string; color?: string } = {},
  ): void {
    this.onceLevelUpsClose(() => {
      const { centerX, centerY, zoom } = this.cameras.main
      const y = centerY + (MESSAGE_ROWS[row] - centerY) / zoom
      const text = this.add.text(centerX, y, message, {
        ...TEXT_STYLES.BODY,
        fontSize,
        color,
        stroke: '#000000',
        strokeThickness: 3,
        // A chest's line would otherwise run under the touch buttons. This is the screen width
        // between them, and the camera's zoom enlarges the text.
        wordWrap: { width: 760 / zoom },
        align: 'center',
      })
      text.setOrigin(0.5)
      text.setScrollFactor(0)
      // Above the tip a first save opens, whose dark sheet hides the line
      text.setDepth(DEPTH.OVERLAY + 60)

      this.rowMessages.get(row)?.destroy()
      this.rowMessages.set(row, text)

      // Fading from the start, a line would be half gone when the map has faded in after a fight
      this.tweens.add({
        targets: text,
        alpha: 0,
        y: y - 30 / zoom,
        delay: 2500,
        duration: 500,
        ease: 'Power2',
        onComplete: () => text.destroy(),
      })
    })
  }

  /** Lets the next line of news show once the whole map does and the boss's reward beside it has gone. */
  private showNews(): void {
    // A map that has faded out stays black for one more step, with no fade running
    const { isRunning, isComplete, direction: toBlack } = this.cameras.main.fadeEffect
    const isCovered = this.covers.size > 0 || isRunning || (isComplete && toBlack)
    if (!isCovered && !this.rowMessages.get('upper')?.active) this.news.update()
    if (!isCovered) this.showNextBadge()
    for (const window of this.questWindows()) window.playNews(!isCovered)
  }

  private showNextBadge(): void {
    if (this.badgePopUp || this.badgesToShow.length === 0) return
    this.badgePopUp = new AchievementUnlock(this, this.badgesToShow[0], () => {
      this.badgePopUp = null
      // Only now: a pop-up that a fight or a walk out cuts short shows again on the next map
      this.badgesToShow.shift()
    })
  }

  private questWindows(): FoldableWindow[] {
    return [this.questTrackerHUD, this.guidanceHUD].filter((window) => window !== null)
  }

  /** Lets the map show through an open quest window that lies over what the hero stands beside. */
  private uncover(place: NPC | Interactable | null): void {
    const { scrollX, scrollY } = this.cameras.main
    const { Inflate, Offset, Overlaps } = Phaser.Geom.Rectangle
    const drawn = place?.getDrawnArea()
    // No letter reaches the outer two pixels, and the list touches them beside the Village Guide
    const area = drawn && Inflate(Offset(drawn, -scrollX, -scrollY), -2, -2)
    for (const window of this.questWindows()) {
      const open = window.getOpenArea()
      window.setSeeThrough(!!area && !!open && Overlaps(area, open))
    }
  }

  /** Folds whatever is open, or opens both when both are folded. */
  private toggleQuestWindows(): void {
    // The X that closes a tip or a level up is not also meant for what lies under it
    if (this.covers.size > 0) return
    const windows = this.questWindows().filter((window) => window.hasWindow())
    const fold = windows.some((window) => !window.isFolded())
    for (const window of windows) window.setFolded(fold)
  }

  private coverMapUntil(closed: Promise<unknown>): void {
    this.covers.add(closed)
    void closed.finally(() => this.covers.delete(closed))
  }

  /** Calls back once no level up is open or on its way, since it covers the whole map. */
  private async onceLevelUpsClose(show: () => void): Promise<void> {
    await this.levelUpsClosed
    show()
  }

  private loadGameData(): void {
    const monstersData = this.cache.json.get('monsters-data') as MonsterSpecies[] | undefined
    const abilitiesData = this.cache.json.get('abilities-data') as Ability[] | undefined

    if (monstersData) loadSpeciesData(monstersData)
    if (abilitiesData) loadAbilityData(abilitiesData)

    const itemsData = this.cache.json.get('items-data')
    if (itemsData) loadItemData(itemsData)

    const equipmentData = this.cache.json.get('equipment-data')
    if (equipmentData) loadEquipmentData(equipmentData)

    const dialogsData = this.cache.json.get('dialogs-data')
    if (dialogsData) loadDialogData(dialogsData)

    const traitsData = this.cache.json.get('traits-data') as TraitDefinition[] | undefined
    if (traitsData) loadTraitData(traitsData)

    const evolutionChainsData = this.cache.json.get('evolution-chains-data') as EvolutionChain[] | undefined
    if (evolutionChainsData) loadEvolutionChains(evolutionChainsData)

    // Load area and boss data
    const areasData = this.cache.json.get('areas-data') as GameAreaDefinition[] | undefined
    if (areasData) loadAreaData(areasData)

    const bossesData = this.cache.json.get('bosses-data') as BossDefinition[] | undefined
    if (bossesData) loadBossData(bossesData)

    // Load tutorial data
    const tutorialsData = this.cache.json.get('tutorials-data') as TutorialStep[] | undefined
    if (tutorialsData) loadTutorialData(tutorialsData)

    // Load guidance data
    const guidanceData = this.cache.json.get('guidance-data') as GuidanceMilestone[] | undefined
    if (guidanceData) loadGuidanceData(guidanceData)

    // Load quest data
    const questsData = this.cache.json.get('quests-data') as QuestDefinition[] | undefined
    if (questsData) loadQuestData(questsData)

    // Load achievement data
    const achievementsData = this.cache.json.get('achievements-data') as AchievementDefinition[] | undefined
    if (achievementsData) loadAchievementData(achievementsData)
  }

  private updateQuestTracker(): void {
    if (!this.questTrackerHUD) return
    try {
      const state = getGameState(this)
      this.questTrackerHUD.update(state.activeQuests)
    } catch {
      // No game state yet
    }
  }

  private updateGuidance(): void {
    if (!this.guidanceHUD) return
    try {
      let state = getGameState(this)

      // Auto-complete any milestones that should be completed based on game state
      const autoCompletable = getAutoCompletableMilestones(state)
      for (const milestoneId of autoCompletable) {
        state = addCompletedGuidanceMilestone(state, milestoneId)
        this.praiseMilestone(milestoneId)
      }
      if (autoCompletable.length > 0) {
        setGameState(this, state)
      }

      const milestone = getCurrentMilestone(state)
      this.guidanceHUD.update(milestone, state.completedGuidanceMilestones)

      // Update objective marker position
      this.updateObjectiveMarker(milestone)
    } catch {
      // No game state yet
    }
  }

  private completeMilestone(milestoneId: GuidanceMilestoneId): void {
    try {
      let state = getGameState(this)
      if (isMilestoneComplete(state, milestoneId)) {
        return // Already complete
      }

      // Mark milestone as complete
      state = addCompletedGuidanceMilestone(state, milestoneId)
      setGameState(this, state)

      this.praiseMilestone(milestoneId)

      // Update guidance HUD with next milestone
      this.time.delayedCall(500, () => {
        this.updateGuidance()
      })
    } catch {
      // No game state yet
    }
  }

  private praiseMilestone(milestoneId: GuidanceMilestoneId): void {
    this.news.add({
      text: getMilestone(milestoneId)?.celebrationMessage ?? 'Great job!',
      color: '#ffd54f',
      onShow: () => {
        playSfx(SFX_KEYS.LEVEL_UP)
        this.guidanceHUD?.celebrate()
      },
    })
  }

  /**
   * Show a tutorial with GuidanceHUD coordination.
   * Hides the guidance panel during the tutorial to prevent visual overlap,
   * then restores it after the tutorial is dismissed.
   */
  private async showTutorialCoordinated(trigger: Parameters<typeof checkAndShowTutorial>[1]): Promise<boolean> {
    const tutorial = shouldShowTutorial(trigger)
    if (!tutorial) {
      return false
    }

    if (this.guidanceHUD) {
      this.guidanceHUD.hide()
    }

    const closed = showTutorial(this, tutorial)
    this.coverMapUntil(closed)
    await closed

    if (this.guidanceHUD) {
      this.guidanceHUD.show()
    }
    this.updateGuidance()

    return true
  }

  private updateObjectiveMarker(milestone: GuidanceMilestone | null): void {
    // Hide marker if no milestone or no target
    if (!milestone || !milestone.target) {
      if (this.objectiveMarker) {
        this.objectiveMarker.hide()
      }
      return
    }

    // Find target position based on milestone target type
    const targetPos = this.findObjectiveTargetPosition(milestone.target)
    if (!targetPos) {
      if (this.objectiveMarker) {
        this.objectiveMarker.hide()
      }
      return
    }

    // Create or update marker
    if (!this.objectiveMarker) {
      this.objectiveMarker = new ObjectiveMarker(this, targetPos.x, targetPos.y)
    } else {
      this.objectiveMarker.setTarget(targetPos.x, targetPos.y)
      this.objectiveMarker.show()
    }
  }

  private findObjectiveTargetPosition(
    target: 'npc' | 'exit-south' | 'menu-button' | 'save-tab' | 'shop',
  ): { x: number; y: number } | null {
    switch (target) {
      case 'npc':
        // Find first NPC in the area
        if (this.npcs.length > 0) {
          const npc = this.npcs[0]
          return npc.getPosition()
        }
        return null

      case 'exit-south':
        // Find transition zone to the south (or any exit)
        for (const zone of this.transitionZones) {
          if (zone.getData('direction') === 'south' || this.transitionZones.length === 1) {
            return { x: zone.x, y: zone.y }
          }
        }
        // Fallback: point to bottom of map
        return { x: GAME_WIDTH / 2, y: GAME_HEIGHT - 50 }

      case 'shop':
        // Find shop NPC or interactable
        for (const npc of this.npcs) {
          if (npc.getNpcId().includes('shop')) {
            return npc.getPosition()
          }
        }
        return null

      case 'menu-button':
      case 'save-tab':
        // These are UI elements, not world positions - hide marker for these
        return null

      default:
        return null
    }
  }

  private updateNpcQuestIndicators(): void {
    try {
      const state = getGameState(this)

      for (const npc of this.npcs) {
        const npcId = npc.getNpcId()
        const questStatus = getQuestsForNpc(
          npcId,
          state.completedQuestIds,
          state.activeQuests,
          state.player.level,
        )

        let indicatorType: QuestIndicatorType = 'none'

        if (questStatus.readyToTurnIn.length > 0) {
          indicatorType = 'ready'
        } else if (questStatus.available.length > 0) {
          indicatorType = 'available'
        } else if (questStatus.inProgress.length > 0) {
          indicatorType = 'in_progress'
        }

        npc.setQuestIndicator(indicatorType)
      }
    } catch {
      // No game state yet
    }
  }

  private playAreaMusic(): void {
    const areaConfig = this.cache.json.get('audio-config')
    const areaMusic = areaConfig?.areaMusic?.[this.currentAreaId] as string | undefined

    if (areaMusic) {
      crossfadeMusic(areaMusic, 1000)
    } else {
      // Default to village music
      crossfadeMusic(MUSIC_KEYS.VILLAGE_PEACEFUL, 1000)
    }
  }

  private giveStarterContent(): void {
    const gameState = getGameState(this)

    // Give starter monster: Level 3 Mossbun named "Clover"
    const starterMonster = createMonsterInstance('mossbun', 3, { nickname: 'Clover' })
    if (starterMonster) {
      const monsterInSquad = { ...starterMonster, isInSquad: true }
      let newState = updateSquad(gameState, [monsterInSquad])

      // Discover mossbun in bestiary
      newState = updateDiscoveredSpecies(newState, ['mossbun'])

      // Give starter items: 5 small potions and 5 capture capsules
      let inventory = newState.inventory
      const withPotions = addItem(inventory, 'potion-small', 5)
      if (withPotions) inventory = withPotions
      const withCapsules = addItem(inventory, 'capture-capsule', 5)
      if (withCapsules) inventory = withCapsules
      newState = updateInventory(newState, inventory)

      setGameState(this, newState)
    }
  }

  private spawnRoamingMonsters(area: GameAreaDefinition): void {
    // Don't spawn in safe zones or areas without encounters
    if (area.isSafeZone || area.encounters.length === 0) return

    if (!this.lastGeneratedMap) return

    const walkable = getWalkablePositions(this.lastGeneratedMap, area.terrainType)
    const filtered = filterSafeZones(walkable, area.areaId)
    const candidates = filterNearPlayerAndExits(
      filtered,
      this.player.getPosition(),
      area.transitions,
    )
    const spawnPositions = pickSpawnPositions(candidates, MAX_ROAMING_MONSTERS)
    const spawns = generateRoamingMonsters(area, spawnPositions)

    const safeZone = getSafeZone(area.areaId)
    if (safeZone) {
      // Solid to monsters only: they get colliders below, the player never does
      const barrier = this.add.zone(
        safeZone.x + safeZone.width / 2,
        safeZone.y + safeZone.height / 2,
        safeZone.width,
        safeZone.height,
      )
      this.physics.add.existing(barrier, true)
      this.collisionBodies.push(barrier)
    }

    for (const spawn of spawns) {
      const monster = new RoamingMonster(this, spawn)

      // Collide with map obstacles
      for (const body of this.collisionBodies) {
        this.physics.add.collider(monster.sprite, body, () => {
          monster.onCollision()
        })
      }

      // Collide with other roaming monsters
      for (const other of this.roamingMonsters) {
        this.physics.add.collider(monster.sprite, other.sprite)
      }

      // Encounter trigger: player overlaps monster trigger zone
      this.physics.add.overlap(
        this.player.sprite,
        monster.triggerZone,
        () => this.triggerRoamingEncounter(monster),
        undefined,
        this,
      )

      this.roamingMonsters.push(monster)
    }
  }

  private triggerRoamingEncounter(monster: RoamingMonster): void {
    // Prevent duplicate triggers
    if (this.roamingEncounterInProgress || this.transitionInProgress || this.bossEncounterInProgress) return
    // A monster held at the edge of a safe zone still has a trigger reaching into it
    const safeZone = getSafeZone(this.currentAreaId)
    if (safeZone && isInside(this.player.getPosition(), safeZone)) return
    this.roamingEncounterInProgress = true

    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    // Remove the contacted monster from the map
    const monsterIndex = this.roamingMonsters.indexOf(monster)
    if (monsterIndex !== -1) {
      this.roamingMonsters.splice(monsterIndex, 1)
    }
    monster.destroy()

    // Flash effect
    this.cameras.main.flash(300, 255, 255, 255)

    this.time.delayedCall(400, () => {
      const gameState = getGameState(this)

      // Create enemy combatant from the roaming monster's species/level
      const species = getSpecies(monster.speciesId)
      if (!species) {
        this.inputSystem.setEnabled(true)
        this.roamingEncounterInProgress = false
        return
      }

      const stats = calculateMonsterStats(species, monster.level)
      const abilities = getLearnedAbilitiesAtLevel(species, monster.level)
      const enemyCombatants: BattleCombatant[] = [
        createCombatantFromEnemy(
          `${species.name} Lv.${monster.level}`,
          stats,
          species.element,
          abilities,
          true,
          monster.speciesId,
        ),
      ]
      const speciesIds: string[] = [monster.speciesId]

      // First battle: single enemy only
      const isFirstBattle = !isTutorialComplete('tutorial-first-battle')

      // 30% chance of a second random enemy (unless first battle)
      if (!isFirstBattle && Math.random() < ROAMING_MULTI_ENEMY_CHANCE && this.currentArea) {
        const secondEnemy = generateRandomAreaEnemy(this.currentArea)
        if (secondEnemy) {
          const secondSpecies = getSpecies(secondEnemy.speciesId)
          if (secondSpecies) {
            const secondStats = calculateMonsterStats(secondSpecies, secondEnemy.level)
            const secondAbilities = getLearnedAbilitiesAtLevel(secondSpecies, secondEnemy.level)
            enemyCombatants.push(
              createCombatantFromEnemy(
                `${secondSpecies.name} Lv.${secondEnemy.level}`,
                secondStats,
                secondSpecies.element,
                secondAbilities,
                true,
                secondEnemy.speciesId,
              ),
            )
            speciesIds.push(secondEnemy.speciesId)
          }
        }
      }

      // Create player combatant
      const playerAbilities = this.getPlayerAbilities()
      const playerCombatant = wearGear(
        createCombatantFromPlayer(
          gameState.player.name,
          getEffectiveStats(gameState.player),
          playerAbilities,
        ),
        gameState.player.equipment,
      )

      // Create squad combatants
      const squadCombatants = createSquadCombatants(gameState.squad)

      // Discover encountered species (add to bestiary on encounter)
      const newDiscovered = discoverMultipleSpecies(
        gameState.discoveredSpecies,
        speciesIds,
      )
      if (newDiscovered !== gameState.discoveredSpecies) {
        setGameState(this, updateDiscoveredSpecies(gameState, newDiscovered))
      }

      this.cameras.main.fadeOut(300)
      this.cameras.main.once('camerafadeoutcomplete', () => {
        this.scene.start(SCENE_KEYS.BATTLE, {
          playerCombatants: [playerCombatant, ...squadCombatants],
          enemyCombatants,
          enemySpeciesIds: speciesIds,
          playerPosition: this.player.getPosition(),
          areaId: this.currentAreaId,
        })
      })
    })
  }

  private getPlayerAbilities(): ReadonlyArray<Ability> {
    const abilitiesData = this.cache.json.get('abilities-data') as Ability[] | undefined
    if (!abilitiesData) return []

    const state = getGameState(this)
    const playerAbilityIds = getPlayerAbilitiesAtLevel(state.player.level)
    return playerAbilityIds
      .map((id) => abilitiesData.find((a) => a.abilityId === id))
      .filter((a): a is Ability => a !== undefined)
  }

  /** Marks and pays the badges the player has come to deserve, for the map to show in turn. */
  private earnBadges(): void {
    const { state, earned } = earnAchievements(getGameState(this))
    setGameState(this, state)
    this.badgesToShow.push(...earned)
  }

  /** Pays what a won fight gave, except its items: the fight put those in the bag as it ended. */
  private applyBattleRewards(
    rewards: { experience: number; gold: number; stardust: number },
    beatBoss = false,
  ): void {
    let state = getGameState(this)
    const playerXpResult = addExperienceWithInfo(state.player, rewards.experience)
    const updatedPlayer = updatePlayerStardust(playerXpResult.player, rewards.stardust)
    state = earnGold(updatePlayer(state, updatedPlayer), rewards.gold)

    // Track monster level-ups (separate from player)
    const monsterLevelUps: Array<{ name: string; previousLevel: number; newLevel: number }> = []

    // Distribute XP to squad monsters (active squad gets even split)
    const totalXP = rewards.experience

    if (state.squad.length > 0) {
      const xpPerSquadMember = Math.floor(totalXP / state.squad.length)
      const updatedSquad = state.squad.map((monster) => {
        const result = addExperienceToMonsterWithInfo(monster, xpPerSquadMember)
        if (result.didLevelUp) {
          const species = getSpecies(monster.speciesId)
          monsterLevelUps.push({
            name: monster.nickname ?? species?.name ?? 'Monster',
            previousLevel: result.previousLevel,
            newLevel: result.newLevel,
          })
        }
        return result.monster
      })
      state = updateSquad(state, updatedSquad)
    }

    // Distribute 10% XP to bench monsters (storage)
    if (state.monsterStorage.length > 0) {
      const benchXP = Math.floor(totalXP * XP_BENCH_PERCENTAGE)
      const updatedStorage = state.monsterStorage.map((monster) => {
        const result = addExperienceToMonsterWithInfo(monster, benchXP)
        if (result.didLevelUp) {
          const species = getSpecies(monster.speciesId)
          monsterLevelUps.push({
            name: monster.nickname ?? species?.name ?? 'Monster',
            previousLevel: result.previousLevel,
            newLevel: result.newLevel,
          })
        }
        return result.monster
      })
      state = updateMonsterStorage(state, updatedStorage)
    }

    // Track achievement progress - increment battlesWon
    const updatedStats = incrementStat(state.achievementStats, 'battlesWon', 1)
    state = updateAchievementStats(state, updatedStats)

    setGameState(this, state)
    this.earnBadges()

    // Before the message, which waits for a level up only if it is already on its way
    if (playerXpResult.didLevelUp) {
      this.showPlayerLevelUpDisplay(playerXpResult)
    }

    const stardustMsg = rewards.stardust > 0 ? `  +${rewards.stardust} Stardust` : ''
    const gained = `+${rewards.experience} XP  +${rewards.gold} Gold${stardustMsg}`
    if (beatBoss) {
      this.showMessage(`Boss defeated! ${gained}`, {
        row: 'upper',
        fontSize: '18px',
        color: '#ff9800',
      })
    } else {
      this.showMessage(gained)
    }

    for (const { name, previousLevel, newLevel } of monsterLevelUps) {
      this.news.add({
        text: `${name} leveled up! Lv.${previousLevel} → Lv.${newLevel}`,
        color: '#4fc3f7',
      })
    }

    // Auto-save after battle victory (show indicator and first save tutorial)
    this.performAutoSave(true, true)
  }

  private showPlayerLevelUpDisplay(levelUpResult: PlayerLevelUpResult): void {
    const { previousLevel, newLevel, statChanges, newAbilities } = levelUpResult
    const closed = new Promise<void>((resolve) => {
      this.time.delayedCall(500, () => {
        const state = getGameState(this)
        const abilitiesData = this.cache.json.get('abilities-data') as Ability[] | undefined

        new LevelUpCelebration(
          this,
          {
            playerName: state.player.name,
            previousLevel,
            newLevel,
            statChanges,
            newAbilities,
            abilitiesData,
          },
          resolve,
        )
      })
    })
    this.levelUpsClosed = closed
    this.coverMapUntil(closed)
  }

  private createNPCs(): void {
    // Village shopkeeper - left side
    const shopkeeper = new NPC(this, 11 * TILE_SIZE, 14 * TILE_SIZE, {
      npcId: 'shopkeeper',
      name: 'Shopkeeper',
      spriteKey: 'npc-shop',
      position: { x: 11 * TILE_SIZE, y: 14 * TILE_SIZE },
      dialogTreeId: 'shopkeeper-greeting',
      type: 'shop',
    })

    // Village healer - right of shopkeeper
    const healer = new NPC(this, 17 * TILE_SIZE, 14 * TILE_SIZE, {
      npcId: 'healer',
      name: 'Healer',
      spriteKey: 'npc-healer',
      position: { x: 17 * TILE_SIZE, y: 14 * TILE_SIZE },
      dialogTreeId: 'healer-greeting',
      type: 'healer',
    })

    // Info NPC - center top
    const guide = new NPC(this, 15 * TILE_SIZE, 10 * TILE_SIZE, {
      npcId: 'guide',
      name: 'Village Guide',
      spriteKey: 'npc-info',
      position: { x: 15 * TILE_SIZE, y: 10 * TILE_SIZE },
      dialogTreeId: 'guide-tips',
      type: 'info',
    })

    // Evolution Sage - far right
    const evolutionSage = new NPC(this, 21 * TILE_SIZE, 14 * TILE_SIZE, {
      npcId: 'evolution-sage',
      name: 'Evolution Sage',
      spriteKey: 'npc-evolution_sage',
      position: { x: 21 * TILE_SIZE, y: 14 * TILE_SIZE },
      dialogTreeId: 'evolution-sage-greeting',
      type: 'evolution_sage',
    })

    this.npcs = [shopkeeper, healer, guide, evolutionSage]

    // Update quest indicators after creating NPCs
    this.updateNpcQuestIndicators()
  }

  private handleNpcInteraction(npc: NPC): void {
    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    // Complete talk-to-npc milestone when talking to any NPC
    this.completeMilestone('talk-to-npc')

    // Check if this is a shop NPC
    if (npc.getNpcId().includes('shop')) {
      this.completeMilestone('visit-shop')
    }

    this.scene.launch(SCENE_KEYS.DIALOG, {
      dialogTreeId: npc.getDialogTreeId(),
      npcName: npc.getNpcName(),
      npcType: npc.getNpcType(),
      npcId: npc.getNpcId(),
    })

    this.scene.pause()

    this.events.once('resume', () => {
      this.inputSystem.setEnabled(true)

      // A quest handed in, a sale in the shop or an evolution can have earned one
      this.earnBadges()

      // Update quest-related state after dialog
      this.updateQuestTracker()
      this.updateNpcQuestIndicators()
      this.updateGuidance()
    })
  }

  private openMenu(): void {
    playSfx(SFX_KEYS.MENU_SELECT)
    this.showTutorialCoordinated('first_menu')

    // Complete open-menu milestone when opening menu
    this.completeMilestone('open-menu')

    this.inputSystem.setEnabled(false)
    this.player.update({
      up: false,
      down: false,
      left: false,
      right: false,
      interact: false,
      menu: false,
      cancel: false,
    })

    this.scene.launch(SCENE_KEYS.MENU, { playTime: getPlayTime(this) })
    this.scene.pause()

    this.events.once('resume', () => {
      this.inputSystem.setEnabled(true)
      // A quest may have been abandoned in the menu
      this.updateQuestTracker()
      this.updateNpcQuestIndicators()
      // A save made in the menu finishes a step
      this.updateGuidance()
    })
  }

  private createFallbackMap(): void {
    const mapWidth = 30 * TILE_SIZE
    const mapHeight = 30 * TILE_SIZE
    const graphics = this.add.graphics()
    graphics.fillStyle(0x4caf50, 1)
    graphics.fillRect(0, 0, mapWidth, mapHeight)
    graphics.setDepth(DEPTH.GROUND)

    this.physics.world.setBounds(0, 0, mapWidth, mapHeight)
  }

  private createPlayer(
    _data: WorldSceneData,
    spawnPosition?: { x: number; y: number },
  ): void {
    const spawnX = spawnPosition?.x ?? 15 * TILE_SIZE
    const spawnY = spawnPosition?.y ?? 15 * TILE_SIZE

    this.player = new Player(this, spawnX, spawnY)

    if (this.collisionLayer) {
      this.physics.add.collider(this.player.sprite, this.collisionLayer)
    }

    if (this.map) {
      const mapWidth = this.map.widthInPixels
      const mapHeight = this.map.heightInPixels
      this.physics.world.setBounds(0, 0, mapWidth, mapHeight)
    }
    this.player.sprite.setCollideWorldBounds(true)
  }

  private setupCamera(): void {
    if (this.map) {
      const mapWidth = this.map.widthInPixels
      const mapHeight = this.map.heightInPixels
      this.cameras.main.setBounds(0, 0, mapWidth, mapHeight)
    } else if (this.currentArea) {
      const mapWidth = this.currentArea.mapWidth * TILE_SIZE
      const mapHeight = this.currentArea.mapHeight * TILE_SIZE
      this.cameras.main.setBounds(0, 0, mapWidth, mapHeight)
    }
    this.cameras.main.startFollow(this.player.sprite, true, 0.1, 0.1)
    // Zoom 1.5 for 32x32 tiles (was 2 for 16x16 scaled to 32)
    this.cameras.main.setZoom(1.5)
  }

  /** Puts the hero in the middle at once. The camera would otherwise slide there. */
  centerCameraOnHero(): void {
    if (this.player) this.cameras.main.centerOn(this.player.sprite.x, this.player.sprite.y)
  }

  private setupInput(): void {
    this.inputSystem = new InputSystem(this)
  }

  /**
   * Set up F5 quick-save hotkey
   */
  private setupQuickSaveHotkey(): void {
    if (!this.input.keyboard) return

    // The browser's own F5 loads the page again, which loses all since the last save. A capture
    // holds in every scene, so also in a shop or a fight, where this map does not hear the key.
    this.input.keyboard.addCapture('F5')
    this.input.keyboard.on('keydown-F5', () => {
      this.performAutoSave(true) // true = show indicator
    })

    // Also support Ctrl+S (common save shortcut)
    this.input.keyboard.on('keydown-S', (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        this.performAutoSave(true)
      }
    })
  }

  /**
   * Perform auto-save with optional visual feedback
   * @param showIndicator Whether to show the save indicator
   * @param showTutorial Whether to show the first-save tutorial (only after first battle)
   */
  private performAutoSave(showIndicator: boolean = false, showTutorial: boolean = false): boolean {
    const success = autoSave(this, getPlayTime(this))

    if (success) {
      if (showIndicator) this.showSavedBadge()

      if (showTutorial) {
        // Show save tutorial after first battle victory
        this.coverMapUntil(
          new Promise((resolve) => {
            this.time.delayedCall(500, () =>
              resolve(this.showTutorialCoordinated('first_save_reminder')),
            )
          }),
        )
      }

      // Complete save-game milestone
      this.completeMilestone('save-game')
    }

    return success
  }

  private showSavedBadge(): void {
    this.onceLevelUpsClose(() => {
      this.autoSaveIndicator?.show()
      playSfx(SFX_KEYS.MENU_CONFIRM)
    })
  }

  private showAreaName(name: string): void {
    const { centerX, centerY, zoom } = this.cameras.main
    // The camera zooms around its middle, which would carry a place 27 from the top out of the window.
    // Near 50, the name would touch the Village Guide's where a new game starts. Phaser rounds places
    // down to whole map pixels, and 27 lands on one.
    this.areaNameText = this.add.text(centerX, centerY + (27 - centerY) / zoom, name, {
      ...TEXT_STYLES.HEADING,
      fontSize: '28px',
      color: '#ffd54f',
      stroke: '#000000',
      strokeThickness: 4,
    })
    // Zoomed, the longest name reaches under the quest list and the milestones beside it
    this.areaNameText.setScale(1 / zoom)
    // A half pixel origin, from an odd width, puts letters between pixels, where some cards break them
    this.areaNameText.setDisplayOrigin(
      Math.floor(this.areaNameText.width / 2),
      Math.floor(this.areaNameText.height / 2),
    )
    this.areaNameText.setScrollFactor(0)
    // Above the tip a first visit opens, whose dark sheet hides the name, and below celebrations
    this.areaNameText.setDepth(DEPTH.OVERLAY + 60)
    this.areaNameText.setAlpha(0)

    this.tweens.add({
      targets: this.areaNameText,
      alpha: 1,
      duration: 500,
      hold: 2000,
      yoyo: true,
      ease: 'Power2',
    })
  }
}
