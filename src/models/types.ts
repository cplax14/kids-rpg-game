// ── Element & Rarity ──

export type MonsterElement = 'fire' | 'water' | 'earth' | 'wind' | 'light' | 'dark' | 'neutral'
export type MonsterRarity = 'common' | 'uncommon' | 'rare' | 'legendary'

// ── Position ──

export interface Position {
  readonly x: number
  readonly y: number
}

// ── Stats ──

export interface CharacterStats {
  readonly maxHp: number
  readonly currentHp: number
  readonly maxMp: number
  readonly currentMp: number
  readonly attack: number
  readonly defense: number
  readonly magicAttack: number
  readonly magicDefense: number
  readonly speed: number
  readonly luck: number
}

export interface StatGrowthRates {
  readonly hp: number
  readonly mp: number
  readonly attack: number
  readonly defense: number
  readonly magicAttack: number
  readonly magicDefense: number
  readonly speed: number
}

// ── Equipment ──

export type EquipmentSlot = 'weapon' | 'armor' | 'helmet' | 'accessory'

export interface EquipmentSlots {
  readonly weapon: Equipment | null
  readonly armor: Equipment | null
  readonly helmet: Equipment | null
  readonly accessory: Equipment | null
}

export interface Equipment {
  readonly equipmentId: string
  readonly name: string
  readonly description: string
  readonly slot: EquipmentSlot
  readonly statModifiers: Partial<CharacterStats>
  readonly levelRequirement: number
  readonly iconKey: string
  readonly buyPrice: number
  readonly sellPrice: number
  readonly specialEffect: string | null
}

/** What worn gear does in a fight beyond its stats. Chances and shares run from 0 to 1. */
export interface GearEffects {
  /** Chance that an attack burns each enemy it hits. */
  readonly burnChance?: number
  /** Chance that an attack strikes a second time. */
  readonly secondStrikeChance?: number
  /** Added to the chance of a critical hit. */
  readonly criticalChance?: number
  /** How much less MP everything costs, in percent. */
  readonly mpDiscountPercent?: number
  /** Share of fire damage that the wearer is spared. */
  readonly fireDamageCut?: number
  /** Share of all damage that the others on the wearer's side are spared. */
  readonly allyDamageCut?: number
  /** Share of full HP the wearer recovers as each of their turns starts. */
  readonly hpPerTurn?: number
  /** Share of full MP the wearer recovers as each of their turns starts. */
  readonly mpPerTurn?: number
  /** Share of full HP the wearer stands up again with, the first time they are knocked out. */
  readonly reviveHp?: number
  /** Share by which everyone on the wearer's side attacks harder, the wearer too. */
  readonly partyAttack?: number
  /** Share of a won fight's experience that is paid on top of it. */
  readonly bonusExperience?: number
}

// ── Monster Gear ──

export type MonsterGearSlot = 'collar' | 'saddle' | 'charm' | 'claws'
export type GearRarity = 'common' | 'uncommon' | 'rare' | 'epic'

export interface MonsterGear {
  readonly gearId: string
  readonly name: string
  readonly description: string
  readonly slot: MonsterGearSlot
  readonly rarity: GearRarity
  readonly statModifiers: Partial<CharacterStats>
  readonly levelRequirement: number
  readonly iconKey: string
  readonly buyPrice: number
  readonly sellPrice: number
}

export interface MonsterGearSlots {
  readonly collar: MonsterGear | null
  readonly saddle: MonsterGear | null
  readonly charm: MonsterGear | null
  readonly claws: MonsterGear | null
}

// ── Player Character ──

export interface PlayerCharacter {
  readonly id: string
  readonly name: string
  readonly level: number
  readonly experience: number
  readonly experienceToNextLevel: number
  readonly stats: CharacterStats
  readonly equipment: EquipmentSlots
  readonly position: Position
  readonly currentAreaId: string
  readonly gold: number
  readonly stardust: number
}

// ── Abilities ──

export type AbilityType = 'physical' | 'magical' | 'status' | 'healing'
export type TargetType =
  | 'single_enemy'
  | 'all_enemies'
  | 'self'
  | 'single_ally'
  | 'all_allies'
  | 'adjacent_enemies' // Hit target + adjacent enemies (2-3 targets)
  | 'random_enemies_2' // Hit 2 random enemies
  | 'random_enemies_3' // Hit 3 random enemies

export interface Ability {
  readonly abilityId: string
  readonly name: string
  readonly description: string
  readonly element: MonsterElement
  readonly type: AbilityType
  readonly power: number
  readonly accuracy: number
  readonly mpCost: number
  readonly targetType: TargetType
  readonly statusEffect: StatusEffect | null
  readonly animation: string
  /** Turns before ability can be reused (0 = no cooldown) */
  readonly cooldownTurns: number
}

// ── Ability Cooldowns ──

export interface AbilityCooldown {
  readonly abilityId: string
  readonly turnsRemaining: number
}

export interface LearnableAbility {
  readonly abilityId: string
  readonly learnAtLevel: number
}

// ── Status Effects ──

export type StatusEffectType =
  | 'poison'
  | 'sleep'
  | 'slow'
  | 'haste'
  | 'shield'
  | 'regen'
  | 'attack_up'
  | 'defense_up'
  | 'swift'
  | 'strong'
  | 'big'
  | 'small'
  | 'burn'

export interface StatusEffect {
  readonly id: string
  readonly name: string
  readonly type: StatusEffectType
  readonly duration: number
  readonly magnitude: number
}

export interface ActiveStatusEffect {
  readonly effect: StatusEffect
  readonly turnsRemaining: number
  readonly appliedBy: string
}

// ── Monsters ──

export type ObtainableVia = 'wild' | 'evolution' | 'both' | 'quest'

export interface MonsterSpecies {
  readonly speciesId: string
  readonly name: string
  readonly description: string
  readonly element: MonsterElement
  readonly rarity: MonsterRarity
  readonly baseStats: CharacterStats
  readonly statGrowth: StatGrowthRates
  readonly abilities: ReadonlyArray<LearnableAbility>
  readonly captureBaseDifficulty: number
  readonly spriteKey: string
  readonly evolutionChainId: string | null
  readonly obtainableVia: ObtainableVia
}

export interface MonsterInstance {
  readonly instanceId: string
  readonly speciesId: string
  readonly nickname: string | null
  readonly level: number
  readonly experience: number
  readonly stats: CharacterStats
  readonly learnedAbilities: ReadonlyArray<Ability>
  readonly inheritedTraits: ReadonlyArray<string>
  readonly isInSquad: boolean
  readonly capturedAt: string
  readonly bondLevel: number
  // Evolution fields
  readonly evolutionStage: number // Current stage in evolution chain (1-based)
  readonly previousForms: ReadonlyArray<string> // Species IDs of prior forms
  // Monster Gear
  readonly equippedGear: MonsterGearSlots
}

// ── Items ──

export type ItemCategory =
  | 'consumable'
  | 'capture_device'
  | 'key_item'
  | 'evolution_item'
  | 'material'
  | 'power_up'

export type ItemEffectType =
  | 'heal_hp'
  | 'heal_mp'
  | 'cure_status'
  | 'buff'
  | 'capture_boost'
  | 'evolution_boost'

export interface ItemEffect {
  readonly type: ItemEffectType
  readonly magnitude: number
  /** The MP that a heal_hp item restores besides its HP. */
  readonly mpMagnitude?: number
  readonly targetType: 'self' | 'single_ally' | 'single_monster'
}

export interface Item {
  readonly itemId: string
  readonly name: string
  readonly description: string
  readonly category: ItemCategory
  readonly iconKey: string
  readonly stackable: boolean
  readonly maxStack: number
  readonly useEffect: ItemEffect | null
  readonly buyPrice: number
  readonly sellPrice: number
}

export interface InventorySlot {
  readonly item: Item
  readonly quantity: number
}

export interface Inventory {
  readonly items: ReadonlyArray<InventorySlot>
  readonly maxSlots: number
  readonly equipment: ReadonlyArray<Equipment>
}

// ── Combat ──

export type BattleState =
  | 'start'
  | 'player_turn'
  | 'enemy_turn'
  | 'animating'
  | 'victory'
  | 'defeat'
  | 'fled'
  | 'capture_attempt'

export interface Move {
  readonly ability: Ability | null
}

export interface BattleCombatant {
  readonly combatantId: string
  readonly name: string
  readonly isPlayer: boolean
  readonly isMonster: boolean
  readonly speciesId?: string
  readonly stats: CharacterStats
  readonly abilities: ReadonlyArray<Ability>
  readonly statusEffects: ReadonlyArray<ActiveStatusEffect>
  readonly capturable: boolean
  /** Active ability cooldowns for this combatant */
  readonly cooldowns: ReadonlyArray<AbilityCooldown>
  /** The last attack made, which Copy repeats. A null ability is the normal attack. */
  readonly lastMove?: Move
  readonly gearEffects?: GearEffects
  /** Set once worn gear has brought this fighter back, which it does once a fight. */
  readonly wasRevived?: boolean
}

export type BattleActionType = 'attack' | 'ability' | 'item' | 'capture' | 'flee' | 'defend' | 'power_up'

export interface BattleAction {
  readonly type: BattleActionType
  readonly actorId: string
  readonly targetId: string | null // Primary target for single-target actions
  readonly targetIds: ReadonlyArray<string> // All resolved targets for multi-target actions
  readonly abilityId: string | null
  readonly itemId: string | null
}

export interface ItemDrop {
  readonly itemId: string
  readonly quantity: number
}

export interface BattleRewards {
  readonly experience: number
  readonly gold: number
  readonly stardust: number
  readonly items: ReadonlyArray<ItemDrop>
  readonly capturedMonster: MonsterInstance | null
}

export interface Battle {
  readonly state: BattleState
  readonly turnOrder: ReadonlyArray<BattleCombatant>
  readonly currentTurnIndex: number
  readonly playerSquad: ReadonlyArray<BattleCombatant>
  readonly enemySquad: ReadonlyArray<BattleCombatant>
  readonly turnCount: number
  readonly canFlee: boolean
  readonly backgroundKey: string
  readonly rewards: BattleRewards | null
  /** Battle Spirit level (0-5). Increases each round, gives player bonuses. */
  readonly battleSpirit: number
}

// ── Capture ──

export interface CaptureModifier {
  readonly source: string
  readonly modifier: number
  readonly reason: string
}

export interface CaptureAttempt {
  readonly targetMonster: BattleCombatant
  readonly captureDevice: Item
  readonly baseSuccessRate: number
  readonly modifiers: ReadonlyArray<CaptureModifier>
  readonly finalSuccessRate: number
  readonly succeeded: boolean
}

// ── Traits ──

export type TraitRarity = 'common' | 'rare' | 'mutation'

export interface TraitDefinition {
  readonly traitId: string
  readonly name: string
  readonly description: string
  readonly statModifiers: Partial<CharacterStats>
  readonly rarity: TraitRarity
}

// ── Evolution ──

export interface EvolutionStageDefinition {
  readonly speciesId: string
  readonly order: number
  readonly evolvesTo: string | null
  readonly evolvesFrom: string | null
  readonly requiredLevel: number
  readonly stardustCost: number
}

export interface EvolutionChain {
  readonly chainId: string
  readonly name: string
  readonly stages: ReadonlyArray<EvolutionStageDefinition>
}

export interface EvolutionResult {
  readonly previousSpeciesId: string
  readonly newSpeciesId: string
  readonly stardustSpent: number
  readonly bonusTrait: string | null
  readonly statBoost: Partial<CharacterStats> | null
}

// ── World ──

export interface EncounterEntry {
  readonly speciesId: string
  readonly levelRange: { readonly min: number; readonly max: number }
  readonly weight: number
}

export interface EncounterTable {
  readonly zoneId: string
  readonly monsters: ReadonlyArray<EncounterEntry>
  readonly encounterRate: number
}

export type NpcType = 'quest' | 'shop' | 'info' | 'evolution_sage' | 'healer'

export interface NpcDefinition {
  readonly npcId: string
  readonly name: string
  readonly spriteKey: string
  readonly position: Position
  readonly dialogTreeId: string
  readonly type: NpcType
}

export interface AreaConnection {
  readonly targetAreaId: string
  readonly triggerZone: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  readonly spawnPosition: Position
}

export interface GameArea {
  readonly areaId: string
  readonly name: string
  readonly description: string
  readonly tilemapKey: string
  readonly tilesetKeys: ReadonlyArray<string>
  readonly backgroundMusicKey: string
  readonly encounters: ReadonlyArray<EncounterTable>
  readonly npcs: ReadonlyArray<NpcDefinition>
  readonly connections: ReadonlyArray<AreaConnection>
  readonly requiredLevel: number
  readonly isSafeZone: boolean
}

// ── Interactables ──

export type InteractableType = 'chest' | 'sign' | 'fountain' | 'waypoint'

export type WaypointType = 'return' | 'hub'

export interface InteractableObject {
  readonly objectId: string
  readonly type: InteractableType
  readonly position: Position
  readonly isOneTime: boolean
}

export interface ChestContents {
  readonly items: ReadonlyArray<ItemDrop>
  readonly gold: number
  readonly equipmentId?: string
}

export interface ChestObject extends InteractableObject {
  readonly type: 'chest'
  readonly contents: ChestContents
}

export interface SignObject extends InteractableObject {
  readonly type: 'sign'
  readonly message: ReadonlyArray<string>
}

export interface FountainObject extends InteractableObject {
  readonly type: 'fountain'
  readonly healPercent: number
  readonly healsSquad: boolean
}

export interface WaypointObject extends InteractableObject {
  readonly type: 'waypoint'
  readonly waypointType: WaypointType
  readonly targetAreaId?: string // For return waypoints only
}

// ── Area Transitions ──

export interface TransitionZone {
  readonly zoneId: string
  readonly targetAreaId: string
  readonly targetPosition: Position
  readonly triggerBounds: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  readonly requiredLevel?: number
  readonly requiredBossDefeated?: string
}

// ── Boss System ──

export interface BossRewards {
  readonly experience: number
  readonly gold: number
  readonly stardust: number
  readonly guaranteedItems: ReadonlyArray<ItemDrop>
  readonly unlocksArea?: string
  readonly equipmentId?: string
}

export interface BossDefinition {
  readonly bossId: string
  readonly speciesId: string
  readonly name: string
  readonly title: string
  readonly level: number
  /** Multiplies the health the species has at this level */
  readonly healthScale?: number
  readonly areaId: string
  readonly position: Position
  readonly introDialog: ReadonlyArray<string>
  readonly defeatDialog: ReadonlyArray<string>
  readonly rewards: BossRewards
}

// ── Extended Area Definition ──

export type TerrainType = 'village' | 'forest' | 'cave' | 'volcano' | 'grotto' | 'swamp'

export interface AreaEncounterEntry {
  readonly speciesId: string
  readonly weight: number
  readonly minLevel: number
  readonly maxLevel: number
}

export interface GameAreaDefinition {
  readonly areaId: string
  readonly name: string
  readonly description: string
  readonly recommendedLevel: number
  readonly isSafeZone: boolean
  readonly mapWidth: number
  readonly mapHeight: number
  readonly terrainType: TerrainType
  readonly encounters: ReadonlyArray<AreaEncounterEntry>
  readonly transitions: ReadonlyArray<TransitionZone>
  readonly interactables: ReadonlyArray<InteractableObject>
  readonly bossIds: ReadonlyArray<string>
  readonly ambientColor?: number
}

// ── Tutorial ──

export type TutorialTrigger =
  | 'first_battle'
  | 'first_capture'
  | 'first_menu'
  | 'first_shop'
  | 'first_evolution'
  | 'first_area_transition'
  | 'first_save_reminder'

export interface TutorialStep {
  readonly id: string
  readonly trigger: TutorialTrigger
  readonly title: string
  readonly message: string
  readonly position: 'top' | 'bottom' | 'center'
}

// ── Guidance System ──

export type GuidanceMilestoneId =
  | 'talk-to-npc'
  | 'leave-village'
  | 'win-battle'
  | 'capture-monster'
  | 'open-menu'
  | 'save-game'
  | 'visit-shop'
  | 'explore-new-area'

export type GuidanceMilestoneTarget =
  | 'npc'
  | 'exit-south'
  | 'menu-button'
  | 'save-tab'
  | 'shop'
  | null

export interface GuidanceMilestone {
  readonly id: GuidanceMilestoneId
  readonly message: string
  readonly target: GuidanceMilestoneTarget
  readonly celebrationMessage: string
}

// ── Save Game ──

export interface GameSettings {
  readonly musicVolume: number
  readonly sfxVolume: number
  readonly textSpeed: 'slow' | 'normal' | 'fast'
  readonly screenShake: boolean
}

export interface SaveGame {
  readonly version: string
  readonly timestamp: string
  readonly player: PlayerCharacter
  readonly inventory: Inventory
  readonly squad: ReadonlyArray<MonsterInstance>
  readonly monsterStorage: ReadonlyArray<MonsterInstance>
  readonly discoveredSpecies: ReadonlyArray<string>
  readonly visitedAreas: ReadonlyArray<string>
  readonly defeatedBosses: ReadonlyArray<string>
  readonly openedChests: ReadonlyArray<string>
  readonly currentAreaId: string
  readonly questFlags: Record<string, boolean>
  readonly playTime: number
  readonly settings: GameSettings
  readonly activeQuests: ReadonlyArray<QuestProgress>
  readonly completedQuestIds: ReadonlyArray<string>
  readonly achievements: ReadonlyArray<AchievementProgress>
  readonly achievementStats: AchievementStats
  readonly completedGuidanceMilestones: ReadonlyArray<GuidanceMilestoneId>
}

// ── Quest System ──

export type QuestType = 'defeat' | 'collect' | 'boss' | 'explore' | 'talk'
export type QuestStatus = 'available' | 'active' | 'completed' | 'turned_in'

export interface QuestObjective {
  readonly objectiveId: string
  readonly type: QuestType
  readonly targetId: string
  readonly targetName: string
  readonly requiredCount: number
  readonly description: string
}

export interface QuestRewardItem {
  readonly itemId: string
  readonly quantity: number
}

export interface QuestRewards {
  readonly experience: number
  readonly gold: number
  readonly items: ReadonlyArray<QuestRewardItem>
  readonly equipmentId: string | null
}

export interface QuestDefinition {
  readonly questId: string
  readonly name: string
  readonly description: string
  readonly giverNpcId: string
  readonly turnInNpcId: string
  readonly recommendedLevel: number
  readonly objectives: ReadonlyArray<QuestObjective>
  readonly rewards: QuestRewards
  readonly rewardEquipmentTier: number
  readonly rewardEquipmentSlots: ReadonlyArray<EquipmentSlot>
  readonly prerequisiteQuestIds: ReadonlyArray<string>
  readonly isRepeatable: boolean
  readonly celebrationMessage: string
}

export interface QuestProgress {
  readonly questId: string
  readonly status: QuestStatus
  readonly objectiveProgress: Record<string, number>
  readonly acceptedAt: string
  readonly completedAt: string | null
}

// ── Achievement System ──

export type AchievementCategory =
  | 'combat'
  | 'collection'
  | 'exploration'
  | 'social'
  | 'mastery'

export type AchievementRarity = 'bronze' | 'silver' | 'gold' | 'platinum'

export type AchievementConditionType = 'stat_threshold' | 'count' | 'flag'

export interface AchievementCondition {
  readonly type: AchievementConditionType
  readonly statKey: string
  readonly requiredValue: number
}

export interface AchievementRewardItem {
  readonly itemId: string
  readonly quantity: number
}

export interface AchievementDefinition {
  readonly achievementId: string
  readonly name: string
  readonly description: string
  readonly category: AchievementCategory
  readonly rarity: AchievementRarity
  readonly iconKey: string
  readonly conditions: ReadonlyArray<AchievementCondition>
  readonly rewardGold: number
  readonly rewardItems: ReadonlyArray<AchievementRewardItem>
  readonly isSecret: boolean
}

export interface AchievementProgress {
  readonly achievementId: string
  readonly isUnlocked: boolean
  readonly unlockedAt: string | null
  readonly currentProgress: Record<string, number>
}

export interface AchievementStats {
  readonly battlesWon: number
  readonly monstersDefeated: number
  readonly monstersCaptured: number
  readonly goldEarned: number
  readonly questsCompleted: number
  readonly bossesDefeated: number
  readonly areasVisited: number
  readonly speciesDiscovered: number
  readonly monstersEvolved: number
  readonly highestPlayerLevel: number
}

// ── Progress Clocks ──

export type ClockType = 'quest' | 'event' | 'ability' | 'boss'
export type ClockSegments = 4 | 6 | 8

export interface ProgressClock {
  readonly clockId: string
  readonly name: string
  readonly segments: ClockSegments
  readonly filled: number
  readonly clockType: ClockType
  readonly iconKey?: string
}

// ── Wave Mode ──

export interface WaveEnemyEntry {
  readonly speciesId: string
  readonly level: number
  readonly count: number
}

export interface WaveDefinition {
  readonly waveNumber: number
  readonly enemies: ReadonlyArray<WaveEnemyEntry>
  readonly difficultyMultiplier: number // 1.0, 1.2, 1.5
  readonly rewards: QuestRewards
}

export interface WaveChallengeDefinition {
  readonly challengeId: string
  readonly name: string
  readonly description: string
  readonly recommendedLevel: number
  readonly waves: ReadonlyArray<WaveDefinition>
  readonly finalRewards: QuestRewards
  readonly backgroundKey: string
}

export interface WaveBattleState {
  readonly challengeId: string
  readonly currentWave: number
  readonly totalWaves: number
  readonly accumulatedRewards: QuestRewards
}

// ── Bounty Board System ──

export type BountyTier = 'easy' | 'medium' | 'hard'

export interface BountyDefinition {
  readonly bountyId: string
  readonly name: string
  readonly description: string
  readonly tier: BountyTier
  readonly objectives: ReadonlyArray<QuestObjective>
  readonly baseRewards: QuestRewards
  readonly poolId: string
}

export interface BountyPool {
  readonly poolId: string
  readonly name: string
  readonly bountyIds: ReadonlyArray<string>
  readonly tier: BountyTier
}

export interface BountyProgress {
  readonly bountyId: string
  readonly status: 'active' | 'completed' | 'claimed'
  readonly objectiveProgress: Record<string, number>
  readonly acceptedAt: string
}

export interface BountyBoardState {
  readonly lastRefreshDate: string // ISO date (YYYY-MM-DD)
  readonly availableBounties: ReadonlyArray<string>
  readonly activeBounty: BountyProgress | null
  readonly completedToday: ReadonlyArray<string>
  readonly streakCount: number
  readonly lastStreakDate: string | null
}

export interface StreakReward {
  readonly streakDays: number
  readonly goldMultiplier: number
  readonly bonusItems: ReadonlyArray<QuestRewardItem>
}
