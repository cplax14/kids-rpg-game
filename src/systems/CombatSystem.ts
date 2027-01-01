import type {
  Battle,
  BattleState,
  BattleCombatant,
  BattleAction,
  BattleRewards,
  ActiveStatusEffect,
  Ability,
  AbilityCooldown,
  CharacterStats,
  GearEffects,
  ItemDrop,
  MonsterElement,
  Move,
  StatusEffectType,
  TargetType,
} from '../models/types'
import {
  resolveTargets,
  getMultiTargetDamageMultiplier,
} from './TargetingSystem'
import {
  findPowerUp,
  POWER_UPS,
  isMatchingPet,
  STRIKE_POWER,
  MATCHING_STRIKE_POWER,
  VINE_POWER,
  GIANT_VINE_POWER,
  GIANT_VINE_COUNT,
  SPEED_TURNS,
  STRENGTH_TURNS,
  STRENGTH_MULTIPLIER,
  SIZE_TURNS,
  getSizeFactor,
} from './PowerUpSystem'
import {
  calculateDamage,
  calculateFleeChance,
  randomChance,
  randomInt,
  clamp,
  getElementMultiplier,
} from '../utils/math'
import {
  POISON_DAMAGE_PERCENT,
  BURN_DAMAGE_PERCENT,
  BURN_TURNS,
  REGEN_HEAL_PERCENT,
  SLOW_SPEED_MULTIPLIER,
  HASTE_SPEED_MULTIPLIER,
  SHIELD_DEFENSE_MULTIPLIER,
  ATTACK_UP_MULTIPLIER,
  DEFENSE_UP_MULTIPLIER,
  BATTLE_SPIRIT_MAX,
  BATTLE_SPIRIT_DAMAGE_BONUS,
  BATTLE_SPIRIT_ACCURACY_BONUS,
  STARDUST_PER_BATTLE,
} from '../models/constants'
import { generateId } from '../utils/id'

// ── Battle Creation ──

export function createBattle(
  playerCombatants: ReadonlyArray<BattleCombatant>,
  enemyCombatants: ReadonlyArray<BattleCombatant>,
  backgroundKey: string = 'battle-bg-forest',
): Battle {
  const allCombatants = [...playerCombatants, ...enemyCombatants]
  const turnOrder = calculateTurnOrder(allCombatants)

  return {
    state: 'start',
    turnOrder,
    currentTurnIndex: 0,
    playerSquad: playerCombatants,
    enemySquad: enemyCombatants,
    turnCount: 1,
    canFlee: true,
    backgroundKey,
    rewards: null,
    battleSpirit: 0,
  }
}

// ── Battle Spirit ──

/**
 * Increment battle spirit at the start of a new round.
 * Spirit level caps at BATTLE_SPIRIT_MAX.
 */
export function incrementBattleSpirit(battle: Battle): Battle {
  const newSpirit = Math.min(battle.battleSpirit + 1, BATTLE_SPIRIT_MAX)
  return {
    ...battle,
    battleSpirit: newSpirit,
  }
}

/**
 * Get the damage multiplier from battle spirit for player attacks.
 * Returns 1.0 + (spiritLevel * BATTLE_SPIRIT_DAMAGE_BONUS)
 */
export function getBattleSpiritDamageMultiplier(battle: Battle): number {
  return 1.0 + battle.battleSpirit * BATTLE_SPIRIT_DAMAGE_BONUS
}

/**
 * Get the accuracy bonus from battle spirit for player attacks.
 * Returns spiritLevel * BATTLE_SPIRIT_ACCURACY_BONUS
 */
export function getBattleSpiritAccuracyBonus(battle: Battle): number {
  return battle.battleSpirit * BATTLE_SPIRIT_ACCURACY_BONUS
}

// ── Turn Order ──

export function calculateTurnOrder(
  combatants: ReadonlyArray<BattleCombatant>,
): ReadonlyArray<BattleCombatant> {
  return [...combatants]
    .filter((c) => c.stats.currentHp > 0)
    .sort((a, b) => {
      // A Speed power-up goes first however slow its pet is.
      const first = Number(hasStatus(b, 'swift')) - Number(hasStatus(a, 'swift'))
      if (first !== 0) return first
      const speedA = getEffectiveSpeed(a)
      const speedB = getEffectiveSpeed(b)
      if (speedB !== speedA) return speedB - speedA
      // Tiebreak with small randomness
      return Math.random() - 0.5
    })
}

function hasStatus(combatant: BattleCombatant, type: StatusEffectType): boolean {
  return combatant.statusEffects.some((se) => se.effect.type === type)
}

/** What the attacker's Strength and Size power-ups do to its damage. */
function getPowerUpMultiplier(attacker: BattleCombatant): number {
  const strength = hasStatus(attacker, 'strong') ? STRENGTH_MULTIPLIER : 1.0
  return strength * getSizeFactor(attacker)
}

function getEffectiveSpeed(combatant: BattleCombatant): number {
  let speed = combatant.stats.speed
  for (const se of combatant.statusEffects) {
    if (se.effect.type === 'slow') speed = Math.floor(speed * SLOW_SPEED_MULTIPLIER)
    if (se.effect.type === 'haste') speed = Math.floor(speed * HASTE_SPEED_MULTIPLIER)
  }
  return speed
}

// ── Battle State Transitions ──

export function advanceTurn(battle: Battle): Battle {
  const nextIndex = (battle.currentTurnIndex + 1) % battle.turnOrder.length
  const isNewRound = nextIndex === 0

  // Increment battle spirit at the start of each new round
  const newSpirit = isNewRound
    ? Math.min(battle.battleSpirit + 1, BATTLE_SPIRIT_MAX)
    : battle.battleSpirit

  return {
    ...battle,
    currentTurnIndex: nextIndex,
    turnCount: isNewRound ? battle.turnCount + 1 : battle.turnCount,
    battleSpirit: newSpirit,
    state: determineNextState(battle),
  }
}

export function getCurrentCombatant(battle: Battle): BattleCombatant | undefined {
  return battle.turnOrder[battle.currentTurnIndex]
}

function determineNextState(battle: Battle): BattleState {
  const allEnemiesDead = battle.enemySquad.every((e) => e.stats.currentHp <= 0)
  const allAlliesDead = battle.playerSquad.every((p) => p.stats.currentHp <= 0)

  if (allEnemiesDead) return 'victory'
  if (allAlliesDead) return 'defeat'

  const next = battle.turnOrder[(battle.currentTurnIndex + 1) % battle.turnOrder.length]
  if (!next || next.stats.currentHp <= 0) return 'animating'
  return next.isPlayer ? 'player_turn' : 'enemy_turn'
}

// ── Action Execution ──

export interface TargetResult {
  readonly targetId: string
  readonly damage: number
  readonly isCritical: boolean
  readonly isEffective: 'super' | 'weak' | 'normal'
}

export interface ActionResult {
  readonly battle: Battle
  readonly damage: number // Total damage (for backwards compat)
  readonly isCritical: boolean
  readonly isEffective: 'super' | 'weak' | 'normal'
  readonly statusApplied: string | null
  readonly message: string
  readonly targetResults: ReadonlyArray<TargetResult> // Per-target results for multi-target abilities
  /** Set when Copy repeated a move: the move, and whose it was. */
  readonly copied?: Move & { readonly fromId: string }
  /** Set when the attack struck twice: each strike on its own, in order. */
  readonly strikes?: ReadonlyArray<ActionResult>
}

export interface ActionOptions {
  /** Minimum HP enemies can be reduced to (for tutorial protection) */
  readonly enemyMinHp?: number
}

export function executeAction(
  battle: Battle,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  const performed = performAction(battle, action, options)
  // A power-up strikes with what is in the bag, not with the weapon that is worn.
  const result =
    action.type === 'power_up'
      ? performed
      : burnTargets(strikeAgain(performed, action, options), action)
  const revival = describeRevival(battle, result.battle)
  return revival ? { ...result, message: `${result.message} ${revival}` } : result
}

function performAction(
  battle: Battle,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  switch (action.type) {
    case 'attack': {
      const result = executeBasicAttack(battle, action, options)
      return { ...result, battle: rememberMove(result.battle, action.actorId, null) }
    }
    case 'ability':
      return executeAbilityAction(battle, action, options)
    case 'defend':
      return executeDefend(battle, action)
    case 'flee':
      return executeFlee(battle, action)
    case 'capture':
      return executeCaptureAction(battle, action)
    case 'item':
      return executeItemAction(battle, action)
    case 'power_up':
      return executePowerUp(battle, action, options)
    default:
      return {
        battle,
        damage: 0,
        isCritical: false,
        isEffective: 'normal',
        statusApplied: null,
        message: 'Nothing happened.',
        targetResults: [],
      }
  }
}

// ── Worn Gear ──

/** The same attack once more, free of MP and recharge, on those of its targets still standing. */
function strikeAgain(
  first: ActionResult,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  const attacker = findCombatant(first.battle, action.actorId)
  const chance = attacker?.gearEffects?.secondStrikeChance
  if (!attacker || !chance) return first

  const targetIds = first.targetResults
    .map(({ targetId }) => targetId)
    .filter((id) => findCombatant(first.battle, id)!.stats.currentHp > 0)
  if (targetIds.length === 0 || !randomChance(chance)) return first

  const ability = attacker.abilities.find((a) => a.abilityId === action.abilityId)
  const second = ability
    ? executeDamageAbility(first.battle, attacker, ability, { ...action, targetIds }, options)
    : executeBasicAttack(first.battle, action, options)
  return {
    ...first,
    battle: second.battle,
    damage: first.damage + second.damage,
    isCritical: first.isCritical || second.isCritical,
    statusApplied: second.statusApplied ?? first.statusApplied,
    message: `${first.message} ${attacker.name} strikes again for ${second.damage} damage!${second.isCritical ? ' Critical hit!' : ''}`,
    targetResults: [...first.targetResults, ...second.targetResults],
    strikes: [first, second],
  }
}

function burnTargets(result: ActionResult, action: BattleAction): ActionResult {
  const chance = findCombatant(result.battle, action.actorId)?.gearEffects?.burnChance
  if (!chance) return result

  const burned = result.targetResults
    .map(({ targetId }) => findCombatant(result.battle, targetId)!)
    .filter((target) => target.stats.currentHp > 0 && randomChance(chance))
  if (burned.length === 0) return result

  const names = burned.map(({ name }) => name).join(' and ')
  return {
    ...result,
    battle: burned.reduce(
      (battle, { combatantId }) => setStatus(battle, combatantId, 'burn', 'Burn', BURN_TURNS),
      result.battle,
    ),
    statusApplied: 'Burn',
    message: `${result.message} ${names} ${burned.length > 1 ? 'are' : 'is'} burned!`,
  }
}

/** What to say when worn gear brought a fighter back between two moments of a fight. */
export function describeRevival(before: Battle, after: Battle): string | null {
  const revived = after.playerSquad.find(
    (c) => c.wasRevived && !findCombatant(before, c.combatantId)?.wasRevived,
  )
  return revived ? `${revived.name} rises like a phoenix with ${revived.stats.currentHp} HP!` : null
}

/** What the wearer's gear gives back as their turn starts. It does not bring anyone back. */
export function recoverFromGear(battle: Battle, combatantId: string): Battle {
  const wearer = findCombatant(battle, combatantId)
  if (!wearer?.gearEffects || wearer.stats.currentHp <= 0) return battle

  const { hpPerTurn, mpPerTurn } = wearer.gearEffects
  const { maxHp, currentHp, maxMp, currentMp } = wearer.stats
  return updateCombatantStats(battle, combatantId, {
    ...wearer.stats,
    currentHp: Math.min(maxHp, currentHp + shareOf(maxHp, hpPerTurn)),
    currentMp: Math.min(maxMp, currentMp + shareOf(maxMp, mpPerTurn)),
  })
}

/** A won fight's experience with what the players' gear adds. */
export function addGearExperience(battle: Battle, experience: number): number {
  return Math.round(experience * (1 + sumGear(battle.playerSquad, 'bonusExperience')))
}

function sumGear(squad: ReadonlyArray<BattleCombatant>, effect: keyof GearEffects): number {
  return squad.reduce((sum, { gearEffects }) => sum + (gearEffects?.[effect] ?? 0), 0)
}

/** A share of a fighter's full HP or MP: nothing without a share, and at least 1 with one. */
function shareOf(full: number, share: number | undefined): number {
  return share ? Math.max(1, Math.floor(full * share)) : 0
}

function squadOf(battle: Battle, { isPlayer }: BattleCombatant): ReadonlyArray<BattleCombatant> {
  return isPlayer ? battle.playerSquad : battle.enemySquad
}

/** What gear leaves of the damage of one hit. Rounded to the nearest, so a hit of 1 still hurts. */
function softenDamage(
  battle: Battle,
  target: BattleCombatant,
  damage: number,
  element: MonsterElement,
): number {
  const others = squadOf(battle, target).filter((c) => c.combatantId !== target.combatantId)
  const fireDamageCut = element === 'fire' ? (target.gearEffects?.fireDamageCut ?? 0) : 0
  return Math.round(damage * (1 - sumGear(others, 'allyDamageCut')) * (1 - fireDamageCut))
}

export function rememberMove(battle: Battle, actorId: string, ability: Ability | null): Battle {
  return updateCombatant(battle, actorId, (c) => ({ ...c, lastMove: { ability } }))
}

function executeCaptureAction(battle: Battle, action: BattleAction): ActionResult {
  // Capture logic is handled in BattleScene as it requires external systems
  // This just transitions to capture_attempt state
  return {
    battle: { ...battle, state: 'capture_attempt' },
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: null,
    message: 'Attempting to capture...',
    targetResults: [],
  }
}

function executeItemAction(battle: Battle, action: BattleAction): ActionResult {
  // Item logic is handled in BattleScene as it requires inventory system
  return {
    battle,
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: null,
    message: 'Used item.',
    targetResults: [],
  }
}

function executeBasicAttack(
  battle: Battle,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  const attacker = findCombatant(battle, action.actorId)
  const target = findCombatant(battle, action.targetId ?? '')

  if (!attacker || !target) {
    return createEmptyResult(battle, 'Invalid target.')
  }

  const attackStat = getEffectiveAttack(battle, attacker)
  const defenseStat = getEffectiveDefense(target)

  const { damage: rawDamage, isCritical } = calculateDamage(
    attackStat,
    40, // base attack power
    defenseStat,
    'neutral',
    'neutral',
    attacker.stats.luck,
    attacker.gearEffects?.criticalChance,
  )

  // Apply battle spirit damage bonus for player attacks
  const spiritMultiplier = attacker.isPlayer ? getBattleSpiritDamageMultiplier(battle) : 1.0
  const damage = softenDamage(
    battle,
    target,
    Math.floor(rawDamage * spiritMultiplier * getPowerUpMultiplier(attacker)),
    'neutral',
  )

  // Apply min HP protection for enemies (tutorial protection)
  const minHp = !target.isPlayer && options?.enemyMinHp ? options.enemyMinHp : 0
  const updatedBattle = applyCombatantDamage(battle, target.combatantId, damage, minHp)

  return {
    battle: updatedBattle,
    damage,
    isCritical,
    isEffective: 'normal',
    statusApplied: null,
    message: `${attacker.name} attacks ${target.name} for ${damage} damage!${isCritical ? ' Critical hit!' : ''}`,
    targetResults: [{
      targetId: target.combatantId,
      damage,
      isCritical,
      isEffective: 'normal',
    }],
  }
}

function executeAbilityAction(
  battle: Battle,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  const attacker = findCombatant(battle, action.actorId)
  if (!attacker || !action.abilityId) {
    return createEmptyResult(battle, 'Invalid ability.')
  }

  const ability = attacker.abilities.find((a) => a.abilityId === action.abilityId)
  if (!ability) {
    return createEmptyResult(battle, 'Unknown ability.')
  }

  // Check cooldown
  if (isAbilityOnCooldown(attacker, ability.abilityId)) {
    const turnsLeft = getAbilityCooldown(attacker, ability.abilityId)
    return createEmptyResult(battle, `${ability.name} is recharging! (${turnsLeft} turn${turnsLeft > 1 ? 's' : ''} left)`)
  }

  // Check MP
  if (attacker.stats.currentMp < ability.mpCost) {
    return createEmptyResult(battle, `${attacker.name} doesn't have enough MP!`)
  }

  // Recorded only once paid for, so an attack refused for MP or recharge is not one to Copy.
  const spent = spendAbility(battle, attacker.combatantId, ability)
  const paid = rememberMove(spent, attacker.combatantId, ability)
  return performAbility(paid, attacker, ability, action, options)
}

/** What an ability does once it is paid for: it can miss, and otherwise takes effect. */
function performAbility(
  battle: Battle,
  attacker: BattleCombatant,
  ability: Ability,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  if (!rollAbilityAccuracy(battle, attacker, ability)) {
    return {
      battle,
      damage: 0,
      isCritical: false,
      isEffective: 'normal',
      statusApplied: null,
      message: `${attacker.name} used ${ability.name} but it missed!`,
      targetResults: [],
    }
  }

  // Handle by ability type
  if (ability.type === 'healing') {
    return executeHealingAbility(battle, attacker, ability, action)
  }

  if (ability.type === 'status' && ability.power === 0) {
    return executeStatusAbility(battle, attacker, ability, action)
  }

  // Damage abilities
  return executeDamageAbility(battle, attacker, ability, action, options)
}

/** The MP and cooldown a use of the ability costs, whether or not it then lands. */
export function spendAbility(battle: Battle, actorId: string, ability: Ability): Battle {
  const actor = findCombatant(battle, actorId)
  if (!actor) return battle

  const paid = updateCombatantStats(battle, actorId, {
    ...actor.stats,
    currentMp: actor.stats.currentMp - ability.mpCost,
  })
  return startCooldownForCombatant(paid, actorId, ability)
}

/** Player attacks get the battle spirit bonus on top of the ability's accuracy. */
export function rollAbilityAccuracy(
  battle: Battle,
  attacker: BattleCombatant,
  ability: Ability,
): boolean {
  const bonus = attacker.isPlayer ? getBattleSpiritAccuracyBonus(battle) : 0
  return randomChance(Math.min(100, ability.accuracy + bonus) / 100)
}

function executeDamageAbility(
  battle: Battle,
  attacker: BattleCombatant,
  ability: Ability,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  const isPhysical = ability.type === 'physical'
  const attackStat = isPhysical
    ? getEffectiveAttack(battle, attacker)
    : getEffectiveMagicAttack(attacker)
  const attackerElement = ability.element

  // Resolve targets using the targeting system
  const targetIds = (action.targetIds && action.targetIds.length > 0)
    ? action.targetIds
    : resolveTargets(battle, ability.targetType, action.targetId, action.actorId)

  if (targetIds.length === 0) {
    return createEmptyResult(battle, 'No valid targets.')
  }

  // Calculate damage multiplier for multi-target
  const damageMultiplier = getMultiTargetDamageMultiplier(targetIds.length)

  let updatedBattle = battle
  let totalDamage = 0
  let anyCritical = false
  let overallEffectiveness: 'super' | 'weak' | 'normal' = 'normal'
  let statusApplied: string | null = null
  const targetResults: TargetResult[] = []

  for (const targetId of targetIds) {
    const target = findCombatant(updatedBattle, targetId)
    if (!target || target.stats.currentHp <= 0) continue

    const defenseStat = isPhysical
      ? getEffectiveDefense(target)
      : getEffectiveMagicDefense(target)

    const defenderElement = guessElement(target)

    const { damage: rawDamage, isCritical } = calculateDamage(
      attackStat,
      ability.power,
      defenseStat,
      attackerElement,
      defenderElement,
      attacker.stats.luck,
      attacker.gearEffects?.criticalChance,
    )

    // Apply battle spirit damage bonus for player attacks
    const spiritMultiplier = attacker.isPlayer ? getBattleSpiritDamageMultiplier(battle) : 1.0

    // Apply multi-target damage reduction, spirit bonus, Strength and Size
    const damage = softenDamage(
      battle,
      target,
      Math.floor(rawDamage * damageMultiplier * spiritMultiplier * getPowerUpMultiplier(attacker)),
      attackerElement,
    )

    const multiplier = getElementMultiplier(attackerElement, defenderElement)
    const effectiveness: 'super' | 'weak' | 'normal' =
      multiplier > 1.5 ? 'super' : multiplier < 0.75 ? 'weak' : 'normal'

    // Apply min HP protection for enemies (tutorial protection)
    const minHp = !target.isPlayer && options?.enemyMinHp ? options.enemyMinHp : 0
    updatedBattle = applyCombatantDamage(updatedBattle, target.combatantId, damage, minHp)
    totalDamage += damage

    if (isCritical) anyCritical = true
    if (effectiveness === 'super') overallEffectiveness = 'super'
    else if (effectiveness === 'weak' && overallEffectiveness !== 'super') overallEffectiveness = 'weak'

    targetResults.push({
      targetId: target.combatantId,
      damage,
      isCritical,
      isEffective: effectiveness,
    })

    // Apply status effect if ability has one (per target)
    if (ability.statusEffect && randomChance(0.5)) {
      updatedBattle = applyStatusEffect(updatedBattle, target.combatantId, {
        effect: ability.statusEffect,
        turnsRemaining: ability.statusEffect.duration,
        appliedBy: attacker.combatantId,
      })
      statusApplied = ability.statusEffect.name
    }
  }

  // Check if any targets were actually hit
  if (targetResults.length === 0) {
    return createEmptyResult(updatedBattle, 'No valid targets.')
  }

  const effectMsg =
    overallEffectiveness === 'super'
      ? " It's super effective!"
      : overallEffectiveness === 'weak'
        ? " It's not very effective..."
        : ''

  const targetCount = targetResults.length
  const message = targetCount > 1
    ? `${attacker.name} used ${ability.name}! ${totalDamage} total damage to ${targetCount} targets!${anyCritical ? ' Critical hit!' : ''}${effectMsg}`
    : `${attacker.name} used ${ability.name}! ${totalDamage} damage!${anyCritical ? ' Critical hit!' : ''}${effectMsg}`

  return {
    battle: updatedBattle,
    damage: totalDamage,
    isCritical: anyCritical,
    isEffective: overallEffectiveness,
    statusApplied,
    message,
    targetResults,
  }
}

function executeAoeAbility(
  battle: Battle,
  attacker: BattleCombatant,
  ability: Ability,
  attackStat: number,
  attackerElement: MonsterElement,
): ActionResult {
  const targets = attacker.isPlayer ? battle.enemySquad : battle.playerSquad
  let updatedBattle = battle
  let totalDamage = 0
  let anyCritical = false
  const isPhysical = ability.type === 'physical'
  const targetResults: TargetResult[] = []

  for (const target of targets) {
    if (target.stats.currentHp <= 0) continue

    const defenseStat = isPhysical
      ? getEffectiveDefense(target)
      : getEffectiveMagicDefense(target)
    const defenderElement = guessElement(target)

    const { damage, isCritical } = calculateDamage(
      attackStat,
      ability.power,
      defenseStat,
      attackerElement,
      defenderElement,
      attacker.stats.luck,
    )

    const multiplier = getElementMultiplier(attackerElement, defenderElement)
    const effectiveness: 'super' | 'weak' | 'normal' =
      multiplier > 1.5 ? 'super' : multiplier < 0.75 ? 'weak' : 'normal'

    updatedBattle = applyCombatantDamage(updatedBattle, target.combatantId, damage)
    totalDamage += damage
    if (isCritical) anyCritical = true

    targetResults.push({
      targetId: target.combatantId,
      damage,
      isCritical,
      isEffective: effectiveness,
    })
  }

  return {
    battle: updatedBattle,
    damage: totalDamage,
    isCritical: anyCritical,
    isEffective: 'normal',
    statusApplied: null,
    message: `${attacker.name} used ${ability.name}! ${totalDamage} total damage to all enemies!`,
    targetResults,
  }
}

function executeHealingAbility(
  battle: Battle,
  attacker: BattleCombatant,
  ability: Ability,
  action: BattleAction,
): ActionResult {
  if (ability.targetType === 'all_allies') {
    const allies = attacker.isPlayer ? battle.playerSquad : battle.enemySquad
    let updatedBattle = battle
    let totalHealed = 0

    for (const ally of allies) {
      if (ally.stats.currentHp <= 0) continue
      const healAmount = ability.power
      const newHp = Math.min(ally.stats.currentHp + healAmount, ally.stats.maxHp)
      const actualHeal = newHp - ally.stats.currentHp
      updatedBattle = updateCombatantStats(updatedBattle, ally.combatantId, {
        ...ally.stats,
        currentHp: newHp,
      })
      totalHealed += actualHeal
    }

    return {
      battle: updatedBattle,
      damage: 0,
      isCritical: false,
      isEffective: 'normal',
      statusApplied: null,
      message: `${attacker.name} used ${ability.name}! Healed all allies for ${totalHealed} HP!`,
      targetResults: [],
    }
  }

  // Single target heal
  const targetId = action.targetId ?? attacker.combatantId
  const target = findCombatant(battle, targetId)
  if (!target) return createEmptyResult(battle, 'Invalid target.')

  const healAmount = ability.power
  const newHp = Math.min(target.stats.currentHp + healAmount, target.stats.maxHp)
  const actualHeal = newHp - target.stats.currentHp
  const updatedBattle = updateCombatantStats(battle, target.combatantId, {
    ...target.stats,
    currentHp: newHp,
  })

  return {
    battle: updatedBattle,
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: null,
    message: `${attacker.name} used ${ability.name}! ${target.name} recovered ${actualHeal} HP!`,
    targetResults: [],
  }
}

function executeStatusAbility(
  battle: Battle,
  attacker: BattleCombatant,
  ability: Ability,
  action: BattleAction,
): ActionResult {
  if (!ability.statusEffect) return createEmptyResult(battle, 'No effect.')

  const targetId =
    ability.targetType === 'self' ? attacker.combatantId : (action.targetId ?? '')
  const target = findCombatant(battle, targetId)
  if (!target) return createEmptyResult(battle, 'Invalid target.')

  // Check if already has this status
  const alreadyHas = target.statusEffects.some(
    (se) => se.effect.type === ability.statusEffect!.type,
  )
  if (alreadyHas) {
    return {
      battle,
      damage: 0,
      isCritical: false,
      isEffective: 'normal',
      statusApplied: null,
      message: `${target.name} already has ${ability.statusEffect.name}!`,
      targetResults: [],
    }
  }

  const updatedBattle = applyStatusEffect(battle, target.combatantId, {
    effect: ability.statusEffect,
    turnsRemaining: ability.statusEffect.duration,
    appliedBy: attacker.combatantId,
  })

  return {
    battle: updatedBattle,
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: ability.statusEffect.name,
    message: `${attacker.name} used ${ability.name}! ${target.name} is now ${ability.statusEffect.name}!`,
    targetResults: [],
  }
}

// ── Power-ups ──

/** Lightning counts as wind and a vine as earth: the game has no element for either. */
const STRIKE_ELEMENTS = { fire: 'fire', lightning: 'wind', plant: 'earth' } as const

// The bag is kept outside the battle, so whoever runs the action takes the power-up out of it.
function executePowerUp(
  battle: Battle,
  action: BattleAction,
  options?: ActionOptions,
): ActionResult {
  const actor = findCombatant(battle, action.actorId)
  const used = findPowerUp(action.itemId ?? '')
  if (!actor || !used) return createEmptyResult(battle, 'Invalid power-up.')

  switch (used.id) {
    case 'speed':
      // Turn order is set as each round starts, so this counts the rounds that follow.
      return {
        ...createEmptyResult(
          setStatus(battle, actor.combatantId, 'swift', 'Speed', SPEED_TURNS),
          `${actor.name} is faster! It goes first for ${SPEED_TURNS} turns.`,
        ),
        statusApplied: 'Speed',
      }
    case 'strength':
      // A status loses a turn as its owner's turn starts, before the attack, so one more is set.
      return {
        ...createEmptyResult(
          setStatus(battle, actor.combatantId, 'strong', 'Strength', STRENGTH_TURNS + 1),
          `${actor.name} is stronger! Its attacks hit 30% harder for ${STRENGTH_TURNS} turns.`,
        ),
        statusApplied: 'Strength',
      }
    case 'size':
      return executeSize(battle, actor, action.targetId)
    case 'copy':
      return executeCopy(battle, actor, action.targetId, options)
    default:
      return executePowerUpStrike(battle, actor, used.id, action.targetId, options)
  }
}

/** Grows one of the actor's own side, or shrinks one of the other. */
function executeSize(battle: Battle, actor: BattleCombatant, targetId: string | null): ActionResult {
  const target = findCombatant(battle, targetId ?? '')
  if (!target) return createEmptyResult(battle, 'Invalid target.')

  const grows = target.isPlayer === actor.isPlayer
  const [type, name] = grows ? (['big', 'Big'] as const) : (['small', 'Small'] as const)
  // A status loses a turn as its owner's turn starts, before the attack, so one more is set.
  const sized = setStatus(battle, target.combatantId, type, name, SIZE_TURNS + 1)
  const message = grows
    ? `${target.name} grows bigger! Its attacks hit 30% harder for ${SIZE_TURNS} turns.`
    : `${target.name} shrinks! Its attacks hit 30% softer for ${SIZE_TURNS} turns.`
  return { ...createEmptyResult(sized, message), statusApplied: name }
}

/**
 * Repeats the chosen enemy's last attack with the actor's own strength, free of MP and recharge.
 * A heal or a boost it made on its own side goes to the actor's side.
 */
function executeCopy(
  battle: Battle,
  actor: BattleCombatant,
  targetId: string | null,
  options?: ActionOptions,
): ActionResult {
  const target = findCombatant(battle, targetId ?? '')
  const move = target?.lastMove
  if (!target || !move) return createEmptyResult(battle, 'There is no move to copy.')

  const { ability } = move
  const isFriendly =
    ability !== null && ['self', 'single_ally', 'all_allies'].includes(ability.targetType)
  const repeat: BattleAction = {
    type: ability ? 'ability' : 'attack',
    actorId: actor.combatantId,
    targetId: isFriendly ? actor.combatantId : target.combatantId,
    targetIds: [],
    abilityId: ability?.abilityId ?? null,
    itemId: null,
  }
  const result = ability
    ? performAbility(battle, actor, ability, repeat, options)
    : executeBasicAttack(battle, repeat, options)
  return {
    ...result,
    message: `Copy! ${result.message}`,
    copied: { ability, fromId: target.combatantId },
  }
}

// A strike is a magical attack on one enemy, so it goes through the attacks' own damage rules.
function executePowerUpStrike(
  battle: Battle,
  actor: BattleCombatant,
  id: 'fire' | 'lightning' | 'plant',
  targetId: string | null,
  options?: ActionOptions,
): ActionResult {
  const matching = isMatchingPet(actor, id)
  const giant = id === 'plant' && matching
  const attack: Ability = {
    abilityId: POWER_UPS[id].itemId,
    name: `the ${POWER_UPS[id].name} power-up`,
    description: '',
    element: STRIKE_ELEMENTS[id],
    type: 'magical',
    power: giant
      ? GIANT_VINE_POWER
      : id === 'plant'
        ? VINE_POWER
        : matching
          ? MATCHING_STRIKE_POWER
          : STRIKE_POWER,
    accuracy: 100,
    mpCost: 0,
    targetType: 'single_enemy',
    statusEffect: null,
    animation: '',
    cooldownTurns: 0,
  }
  const strike = (from: Battle, at: string | null) =>
    executeDamageAbility(
      from,
      actor,
      attack,
      {
        type: 'ability',
        actorId: actor.combatantId,
        targetId: at,
        targetIds: [],
        abilityId: attack.abilityId,
        itemId: null,
      },
      options,
    )
  if (!giant) return strike(battle, targetId)

  let updatedBattle = battle
  const vines: ActionResult[] = []
  for (let vine = 0; vine < GIANT_VINE_COUNT; vine++) {
    const opponents = (
      actor.isPlayer ? updatedBattle.enemySquad : updatedBattle.playerSquad
    ).filter((c) => c.stats.currentHp > 0)
    if (opponents.length === 0) break
    const result = strike(updatedBattle, opponents[randomInt(0, opponents.length - 1)].combatantId)
    updatedBattle = result.battle
    vines.push(result)
  }
  if (vines.length === 0) return createEmptyResult(battle, 'No valid targets.')

  const damage = vines.reduce((sum, v) => sum + v.damage, 0)
  const isCritical = vines.some((v) => v.isCritical)
  const isEffective = vines.some((v) => v.isEffective === 'super')
    ? 'super'
    : vines.some((v) => v.isEffective === 'weak')
      ? 'weak'
      : 'normal'
  const effectMsg =
    isEffective === 'super'
      ? " It's super effective!"
      : isEffective === 'weak'
        ? " It's not very effective..."
        : ''

  return {
    battle: updatedBattle,
    damage,
    isCritical,
    isEffective,
    statusApplied: null,
    message: `${actor.name} raised three giant vines! ${damage} damage!${isCritical ? ' Critical hit!' : ''}${effectMsg}`,
    targetResults: vines.flatMap((v) => v.targetResults),
  }
}

/** Sets a status for a number of turns, starting it over if it is already there. */
function setStatus(
  battle: Battle,
  combatantId: string,
  type: StatusEffectType,
  name: string,
  turns: number,
): Battle {
  const clear = (c: BattleCombatant): BattleCombatant =>
    c.combatantId === combatantId
      ? { ...c, statusEffects: c.statusEffects.filter((se) => se.effect.type !== type) }
      : c
  const cleared = {
    ...battle,
    playerSquad: battle.playerSquad.map(clear),
    enemySquad: battle.enemySquad.map(clear),
    turnOrder: battle.turnOrder.map(clear),
  }
  return applyStatusEffect(cleared, combatantId, {
    effect: { id: type, name, type, duration: turns, magnitude: 0 },
    turnsRemaining: turns,
    appliedBy: combatantId,
  })
}

function executeDefend(battle: Battle, action: BattleAction): ActionResult {
  const actor = findCombatant(battle, action.actorId)
  if (!actor) return createEmptyResult(battle, 'Invalid actor.')

  const updatedBattle = applyStatusEffect(battle, actor.combatantId, {
    effect: {
      id: 'defending',
      name: 'Defending',
      type: 'shield',
      duration: 1,
      magnitude: 0.5,
    },
    turnsRemaining: 1,
    appliedBy: actor.combatantId,
  })

  return {
    battle: updatedBattle,
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: 'Defending',
    message: `${actor.name} is defending!`,
    targetResults: [],
  }
}

function executeFlee(battle: Battle, action: BattleAction): ActionResult {
  if (!battle.canFlee) {
    return createEmptyResult(battle, "Can't flee from this battle!")
  }

  const actor = findCombatant(battle, action.actorId)
  if (!actor) return createEmptyResult(battle, 'Invalid actor.')

  const avgEnemySpeed =
    battle.enemySquad.reduce((sum, e) => sum + e.stats.speed, 0) / battle.enemySquad.length
  const fleeChance = calculateFleeChance(actor.stats.speed, avgEnemySpeed)

  if (randomChance(fleeChance)) {
    return {
      battle: { ...battle, state: 'fled' },
      damage: 0,
      isCritical: false,
      isEffective: 'normal',
      statusApplied: null,
      message: 'Got away safely!',
      targetResults: [],
    }
  }

  return {
    battle,
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: null,
    message: "Couldn't escape!",
    targetResults: [],
  }
}

// ── Status Effect Processing ──

export function processStatusEffects(
  battle: Battle,
  combatantId: string,
  options?: ActionOptions,
): Battle {
  const combatant = findCombatant(battle, combatantId)
  if (!combatant) return battle

  let updatedBattle = battle
  const minHp = combatant.isPlayer ? 0 : options?.enemyMinHp

  for (const se of combatant.statusEffects) {
    switch (se.effect.type) {
      case 'poison': {
        const poisonDmg = Math.max(1, Math.floor(combatant.stats.maxHp * POISON_DAMAGE_PERCENT))
        const softened = softenDamage(battle, combatant, poisonDmg, 'neutral')
        updatedBattle = applyCombatantDamage(updatedBattle, combatantId, softened, minHp)
        break
      }
      case 'burn': {
        const burnDmg = shareOf(combatant.stats.maxHp, BURN_DAMAGE_PERCENT)
        updatedBattle = applyCombatantDamage(updatedBattle, combatantId, burnDmg, minHp)
        break
      }
      case 'regen': {
        const regenHeal = Math.max(1, Math.floor(combatant.stats.maxHp * REGEN_HEAL_PERCENT))
        const current = findCombatant(updatedBattle, combatantId)
        if (current) {
          const newHp = Math.min(current.stats.currentHp + regenHeal, current.stats.maxHp)
          updatedBattle = updateCombatantStats(updatedBattle, combatantId, {
            ...current.stats,
            currentHp: newHp,
          })
        }
        break
      }
    }
  }

  // Decrement turn counters and remove expired effects
  updatedBattle = tickStatusEffects(updatedBattle, combatantId)

  return updatedBattle
}

function tickStatusEffects(battle: Battle, combatantId: string): Battle {
  const updateEffects = (combatant: BattleCombatant): BattleCombatant => {
    if (combatant.combatantId !== combatantId) return combatant
    return {
      ...combatant,
      statusEffects: combatant.statusEffects
        .map((se) => ({ ...se, turnsRemaining: se.turnsRemaining - 1 }))
        .filter((se) => se.turnsRemaining > 0),
    }
  }

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(updateEffects),
    enemySquad: battle.enemySquad.map(updateEffects),
    turnOrder: battle.turnOrder.map(updateEffects),
  }
}

export function isSleeping(combatant: BattleCombatant): boolean {
  return combatant.statusEffects.some((se) => se.effect.type === 'sleep')
}

// ── Ability Cooldowns ──

/**
 * Check if an ability is currently on cooldown for a combatant.
 */
export function isAbilityOnCooldown(combatant: BattleCombatant, abilityId: string): boolean {
  return combatant.cooldowns.some((cd) => cd.abilityId === abilityId && cd.turnsRemaining > 0)
}

/**
 * Get the remaining cooldown turns for an ability.
 * Returns 0 if the ability is not on cooldown.
 */
export function getAbilityCooldown(combatant: BattleCombatant, abilityId: string): number {
  const cooldown = combatant.cooldowns.find((cd) => cd.abilityId === abilityId)
  return cooldown?.turnsRemaining ?? 0
}

/**
 * Start the cooldown for an ability after it's used.
 * Only starts cooldown if the ability has cooldownTurns > 0.
 */
export function startAbilityCooldown(combatant: BattleCombatant, ability: Ability): BattleCombatant {
  const cooldownTurns = ability.cooldownTurns ?? 0
  if (cooldownTurns <= 0) {
    return combatant
  }

  // Remove any existing cooldown for this ability and add new one
  const filteredCooldowns = combatant.cooldowns.filter((cd) => cd.abilityId !== ability.abilityId)
  const newCooldown: AbilityCooldown = {
    abilityId: ability.abilityId,
    turnsRemaining: cooldownTurns,
  }

  return {
    ...combatant,
    cooldowns: [...filteredCooldowns, newCooldown],
  }
}

/**
 * Tick all cooldowns for a combatant, reducing turnsRemaining by 1.
 * Removes cooldowns that reach 0.
 */
export function tickCooldowns(combatant: BattleCombatant): BattleCombatant {
  const updatedCooldowns = combatant.cooldowns
    .map((cd) => ({ ...cd, turnsRemaining: cd.turnsRemaining - 1 }))
    .filter((cd) => cd.turnsRemaining > 0)

  return {
    ...combatant,
    cooldowns: updatedCooldowns,
  }
}

/**
 * Get all abilities that are currently usable (not on cooldown, has MP).
 */
export function getUsableAbilities(
  combatant: BattleCombatant,
): ReadonlyArray<Ability> {
  return combatant.abilities.filter((ability) => {
    const hasMp = combatant.stats.currentMp >= ability.mpCost
    const notOnCooldown = !isAbilityOnCooldown(combatant, ability.abilityId)
    return hasMp && notOnCooldown
  })
}

/**
 * Tick cooldowns for all combatants in the battle.
 * Call this at the start of a combatant's turn.
 */
export function tickCombatantCooldowns(battle: Battle, combatantId: string): Battle {
  const updateCooldowns = (c: BattleCombatant): BattleCombatant => {
    if (c.combatantId !== combatantId) return c
    return tickCooldowns(c)
  }

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(updateCooldowns),
    enemySquad: battle.enemySquad.map(updateCooldowns),
    turnOrder: battle.turnOrder.map(updateCooldowns),
  }
}

// ── Enemy AI ──

export function getEnemyAction(battle: Battle, enemy: BattleCombatant): BattleAction {
  const aliveTargets = battle.playerSquad.filter((p) => p.stats.currentHp > 0)
  if (aliveTargets.length === 0) {
    return { type: 'defend', actorId: enemy.combatantId, targetId: null, targetIds: [], abilityId: null, itemId: null }
  }

  // If HP is low and has healing, heal
  const hpPercent = enemy.stats.currentHp / enemy.stats.maxHp
  if (hpPercent < 0.3) {
    const healAbility = enemy.abilities.find(
      (a) => a.type === 'healing' &&
        enemy.stats.currentMp >= a.mpCost &&
        !isAbilityOnCooldown(enemy, a.abilityId)
    )
    if (healAbility) {
      return {
        type: 'ability',
        actorId: enemy.combatantId,
        targetId: enemy.combatantId,
        targetIds: [],
        abilityId: healAbility.abilityId,
        itemId: null,
      }
    }
  }

  // Try to use a damaging ability if MP available and not on cooldown
  const usableAbilities = enemy.abilities.filter(
    (a) =>
      (a.type === 'physical' || a.type === 'magical') &&
      a.power > 0 &&
      enemy.stats.currentMp >= a.mpCost &&
      !isAbilityOnCooldown(enemy, a.abilityId),
  )

  if (usableAbilities.length > 0 && randomChance(0.6)) {
    // Pick the best ability - prefer super effective against a random target
    const target = aliveTargets[randomInt(0, aliveTargets.length - 1)]
    const targetElement = guessElement(target)

    const scored = usableAbilities.map((a) => ({
      ability: a,
      score: a.power * getElementMultiplier(a.element, targetElement),
    }))
    scored.sort((a, b) => b.score - a.score)

    const chosen = scored[0].ability
    return {
      type: 'ability',
      actorId: enemy.combatantId,
      targetId: chosen.targetType === 'all_enemies' ? null : target.combatantId,
      targetIds: [],
      abilityId: chosen.abilityId,
      itemId: null,
    }
  }

  // Basic attack
  const target = aliveTargets[randomInt(0, aliveTargets.length - 1)]
  return {
    type: 'attack',
    actorId: enemy.combatantId,
    targetId: target.combatantId,
    targetIds: [],
    abilityId: null,
    itemId: null,
  }
}

// ── Battle Resolution ──

export function calculateBattleRewards(battle: Battle): BattleRewards {
  const baseXpPerEnemy = 25
  const baseGoldPerEnemy = 15

  const totalXp = battle.enemySquad.reduce((sum, enemy) => {
    // More XP for tougher enemies
    const statTotal = enemy.stats.maxHp + enemy.stats.attack + enemy.stats.defense
    return sum + baseXpPerEnemy + Math.floor(statTotal / 10)
  }, 0)

  const totalGold = battle.enemySquad.reduce((sum, enemy) => {
    return sum + baseGoldPerEnemy + randomInt(0, 10)
  }, 0)

  return {
    experience: totalXp,
    gold: totalGold,
    stardust: STARDUST_PER_BATTLE + randomInt(0, 10),
    items: [],
    capturedMonster: null,
  }
}

export function checkBattleEnd(battle: Battle): BattleState {
  const allEnemiesDead = battle.enemySquad.every((e) => e.stats.currentHp <= 0)
  if (allEnemiesDead) return 'victory'

  const allPlayersDead = battle.playerSquad.every((p) => p.stats.currentHp <= 0)
  if (allPlayersDead) return 'defeat'

  return battle.state
}

// ── Combatant Helpers ──

export function createCombatantFromPlayer(
  name: string,
  stats: CharacterStats,
  abilities: ReadonlyArray<Ability>,
  speciesId?: string,
): BattleCombatant {
  return {
    combatantId: `player-${generateId()}`,
    name,
    isPlayer: true,
    isMonster: !!speciesId,
    speciesId,
    stats: { ...stats },
    abilities,
    statusEffects: [],
    capturable: false,
    cooldowns: [],
  }
}

export function createCombatantFromEnemy(
  name: string,
  stats: CharacterStats,
  element: MonsterElement,
  abilities: ReadonlyArray<Ability>,
  capturable: boolean = true,
  speciesId?: string,
): BattleCombatant {
  return {
    combatantId: `enemy-${generateId()}`,
    name,
    isPlayer: false,
    isMonster: true,
    speciesId,
    stats: { ...stats },
    abilities,
    statusEffects: [],
    capturable,
    cooldowns: [],
  }
}

// ── Internal Helpers ──

function findCombatant(battle: Battle, combatantId: string): BattleCombatant | undefined {
  return (
    battle.playerSquad.find((c) => c.combatantId === combatantId) ??
    battle.enemySquad.find((c) => c.combatantId === combatantId)
  )
}

function updateCombatant(
  battle: Battle,
  combatantId: string,
  change: (combatant: BattleCombatant) => BattleCombatant,
): Battle {
  const update = (c: BattleCombatant): BattleCombatant =>
    c.combatantId === combatantId ? change(c) : c

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(update),
    enemySquad: battle.enemySquad.map(update),
    turnOrder: battle.turnOrder.map(update),
  }
}

export function applyCombatantDamage(
  battle: Battle,
  combatantId: string,
  damage: number,
  minHp: number = 0,
): Battle {
  const update = (c: BattleCombatant): BattleCombatant => {
    if (c.combatantId !== combatantId) return c
    // Ensure HP doesn't go below minHp (used for tutorial protection)
    const currentHp = Math.max(minHp, c.stats.currentHp - damage)
    const reviveHp = c.gearEffects?.reviveHp
    if (reviveHp && !c.wasRevived && currentHp <= 0 && c.stats.currentHp > 0) {
      const stats = { ...c.stats, currentHp: shareOf(c.stats.maxHp, reviveHp) }
      return { ...c, stats, wasRevived: true }
    }
    return { ...c, stats: { ...c.stats, currentHp } }
  }

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(update),
    enemySquad: battle.enemySquad.map(update),
    turnOrder: battle.turnOrder.map(update),
  }
}

function updateCombatantStats(
  battle: Battle,
  combatantId: string,
  newStats: CharacterStats,
): Battle {
  const update = (c: BattleCombatant): BattleCombatant => {
    if (c.combatantId !== combatantId) return c
    return { ...c, stats: newStats }
  }

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(update),
    enemySquad: battle.enemySquad.map(update),
    turnOrder: battle.turnOrder.map(update),
  }
}

function applyStatusEffect(
  battle: Battle,
  combatantId: string,
  effect: ActiveStatusEffect,
): Battle {
  const update = (c: BattleCombatant): BattleCombatant => {
    if (c.combatantId !== combatantId) return c
    return {
      ...c,
      statusEffects: [...c.statusEffects, effect],
    }
  }

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(update),
    enemySquad: battle.enemySquad.map(update),
    turnOrder: battle.turnOrder.map(update),
  }
}

function startCooldownForCombatant(
  battle: Battle,
  combatantId: string,
  ability: Ability,
): Battle {
  const update = (c: BattleCombatant): BattleCombatant => {
    if (c.combatantId !== combatantId) return c
    return startAbilityCooldown(c, ability)
  }

  return {
    ...battle,
    playerSquad: battle.playerSquad.map(update),
    enemySquad: battle.enemySquad.map(update),
    turnOrder: battle.turnOrder.map(update),
  }
}

function getEffectiveAttack(battle: Battle, combatant: BattleCombatant): number {
  let attack = combatant.stats.attack * (1 + sumGear(squadOf(battle, combatant), 'partyAttack'))
  for (const se of combatant.statusEffects) {
    if (se.effect.type === 'attack_up') attack = Math.floor(attack * ATTACK_UP_MULTIPLIER)
  }
  return attack
}

function getEffectiveMagicAttack(combatant: BattleCombatant): number {
  return combatant.stats.magicAttack
}

function getEffectiveDefense(combatant: BattleCombatant): number {
  let defense = combatant.stats.defense
  for (const se of combatant.statusEffects) {
    if (se.effect.type === 'shield') defense = Math.floor(defense * SHIELD_DEFENSE_MULTIPLIER)
    if (se.effect.type === 'defense_up') defense = Math.floor(defense * DEFENSE_UP_MULTIPLIER)
  }
  return defense
}

function getEffectiveMagicDefense(combatant: BattleCombatant): number {
  return combatant.stats.magicDefense
}

function guessElement(combatant: BattleCombatant): MonsterElement {
  // Determine element from first non-neutral elemental ability
  for (const ability of combatant.abilities) {
    if (ability.element !== 'neutral') return ability.element
  }
  return 'neutral'
}

function createEmptyResult(battle: Battle, message: string): ActionResult {
  return {
    battle,
    damage: 0,
    isCritical: false,
    isEffective: 'normal',
    statusApplied: null,
    message,
    targetResults: [],
  }
}
