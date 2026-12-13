import { z } from 'zod/v4'
import { AbilitySchema, MonsterSpeciesSchema } from '../../src/models/schemas'
import type { Ability, MonsterSpecies } from '../../src/models/types'
import { isSafeId, MAX_ID_LENGTH, SAFE_ID_PATTERN, slugify, uniqueId } from './draftId'
import {
  attackNumbers,
  createAttackRules,
  MAX_ATTACKS,
  type AttackNumbers,
  type AttackRules,
} from './attackRules'
import {
  balancedNotches,
  createStatRules,
  growthFor,
  isInRange,
  LAB_RARITIES,
  LAB_STATS,
  notchesToStats,
  STAT_LABELS,
  statsToNotches,
  totalNotches,
  type StatRules,
} from './statRules'

/**
 * A lab draft is the game's own species record plus any attacks built for it.
 * Approving one later means moving `species` into monsters.json and
 * `customAbilities` into abilities.json; nothing has to be reshaped.
 */

export const MAX_NAME_LENGTH = 24

/** Levels at which a monster learns its first, second, third and fourth attack. */
export const LEARN_LEVELS = [1, 3, 8, 16] as const

const SafeIdSchema = z.string().max(MAX_ID_LENGTH).regex(SAFE_ID_PATTERN, 'is not a safe id')
const NameSchema = z.string().trim().min(1, 'is missing').max(MAX_NAME_LENGTH, 'is too long')

const CustomAbilitySchema = AbilitySchema.extend({
  abilityId: z
    .string()
    .max(MAX_ID_LENGTH * 2)
    .regex(SAFE_ID_PATTERN, 'is not a safe id'),
  name: NameSchema,
  description: z.string().max(240),
  type: z.enum(['physical', 'magical']),
  targetType: z.literal('single_enemy'),
  statusEffect: z.null(),
  cooldownTurns: z.number().int().min(0),
})

const DraftSpeciesSchema = MonsterSpeciesSchema.extend({
  speciesId: SafeIdSchema,
  name: NameSchema,
  description: z.string().max(240),
  rarity: z.enum(LAB_RARITIES),
  spriteKey: SafeIdSchema,
  evolutionChainId: z.null(),
})

export const LabDraftSchema = z.object({
  formatVersion: z.literal(1),
  status: z.literal('draft'),
  species: DraftSpeciesSchema,
  customAbilities: z.array(CustomAbilitySchema).max(MAX_ATTACKS),
  /** True while the picture is a stand-in waiting for the real pixel art. */
  temporaryArt: z.boolean(),
})

export type LabDraft = z.infer<typeof LabDraftSchema>

export interface LabRules {
  readonly stats: StatRules
  readonly attacks: AttackRules
  readonly gameSpeciesIds: ReadonlySet<string>
  readonly gameAbilities: ReadonlyMap<string, Ability>
}

export function createLabRules(
  species: ReadonlyArray<MonsterSpecies>,
  abilities: ReadonlyArray<Ability>,
  bosses: ReadonlyArray<{ readonly speciesId: string }>,
): LabRules {
  return {
    stats: createStatRules(
      species,
      bosses.map((b) => b.speciesId),
    ),
    attacks: createAttackRules(abilities),
    gameSpeciesIds: new Set(species.map((s) => s.speciesId)),
    gameAbilities: new Map(abilities.map((a) => [a.abilityId, a])),
  }
}

export type DraftCheck =
  | { readonly ok: true; readonly draft: LabDraft }
  | { readonly ok: false; readonly problems: ReadonlyArray<string> }

const ATTACK_NUMBER_LABELS = {
  power: 'power',
  mpCost: 'magic cost',
  accuracy: 'accuracy',
  cooldownTurns: 'rest turns',
} as const

/** Everything that must hold whatever the game's data says: shape, safe ids, matching parts. */
export function parseDraft(input: unknown): DraftCheck {
  const parsed = LabDraftSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join('.') || 'draft'}: ${i.message}`),
    }
  }
  const draft = parsed.data
  const problems = mismatches(draft)
  return problems.length > 0 ? { ok: false, problems } : { ok: true, draft }
}

/** Check a draft for saving: sound in itself, and within the game's current limits. */
export function checkDraft(rules: LabRules, input: unknown): DraftCheck {
  const parsed = parseDraft(input)
  if (!parsed.ok) return parsed
  const problems = limitProblems(rules, parsed.draft)
  return problems.length > 0 ? { ok: false, problems } : parsed
}

function mismatches({ species, customAbilities }: LabDraft): string[] {
  const problems: string[] = []
  const { baseStats } = species
  if (species.spriteKey !== species.speciesId) {
    problems.push('spriteKey must match speciesId')
  }
  if (baseStats.currentHp !== baseStats.maxHp || baseStats.currentMp !== baseStats.maxMp) {
    problems.push('a new monster must start with full health and magic')
  }

  const picked = species.abilities.map((a) => a.abilityId)
  const customIds = customAbilities.map((a) => a.abilityId)

  if (picked.length < 1 || picked.length > MAX_ATTACKS) {
    problems.push(`pick between 1 and ${MAX_ATTACKS} attacks`)
  }
  if (new Set(picked).size !== picked.length || new Set(customIds).size !== customIds.length) {
    problems.push('the same attack is listed twice')
  }
  for (const abilityId of customIds) {
    if (!picked.includes(abilityId)) problems.push(`built attack "${abilityId}" is not used`)
    if (!abilityId.startsWith(`${species.speciesId}-`)) {
      problems.push(`attack "${abilityId}" must start with "${species.speciesId}-"`)
    }
  }
  return problems
}

/**
 * What no longer fits the game's own data. The limits move whenever that data
 * changes, so a saved draft can pick these up without being touched.
 */
export function limitProblems(rules: LabRules, draft: LabDraft): ReadonlyArray<string> {
  const { species } = draft
  const problems: string[] = []
  if (rules.gameSpeciesIds.has(species.speciesId)) {
    problems.push(`"${species.speciesId}" is already a monster in the game`)
  }

  const { baseStats } = species
  for (const stat of LAB_STATS) {
    const range = rules.stats.ranges[stat]
    if (!isInRange(range, baseStats[stat])) {
      const [label] = STAT_LABELS[stat]
      problems.push(
        `${label} must be between ${range.min} and ${range.max}, not ${baseStats[stat]}`,
      )
    }
  }
  const spent = totalNotches(statsToNotches(rules.stats.ranges, baseStats))
  const pool = rules.stats.pools[species.rarity]
  if (spent > pool) problems.push(`uses ${spent} stat points but only ${pool} are allowed`)

  return [
    ...problems,
    ...pickedAttacks(rules, draft).flatMap((attack) => attackProblems(rules, attack)),
  ]
}

export function attackProblems(rules: LabRules, attack: PickedAttack): ReadonlyArray<string> {
  if ('isMissing' in attack) return [`attack "${attack.abilityId}" does not exist`]
  if (!isBuiltAttack(rules, attack)) return []
  const wrong = wrongNumbers(rules, attack)
  return [
    ...(rules.gameAbilities.has(attack.abilityId)
      ? [`attack "${attack.abilityId}" is already in the game`]
      : []),
    ...(wrong.length > 0
      ? [`attack "${attack.name}" has numbers outside the lab's limits: ${wrong.join(', ')}`]
      : []),
  ]
}

export function wrongNumbers(rules: LabRules, numbers: AttackNumbers): ReadonlyArray<string> {
  const allowed = attackNumbers(rules.attacks, numbers.power)
  const keys = ['power', 'mpCost', 'accuracy', 'cooldownTurns'] as const
  return keys
    .filter((key) => numbers[key] !== allowed[key])
    .map((key) => `${ATTACK_NUMBER_LABELS[key]} is ${numbers[key]}, should be ${allowed[key]}`)
}

// ── Building and changing drafts ──

export function createDraft(rules: LabRules, name: string, isTaken: (id: string) => boolean) {
  const speciesId = freeDraftId(rules, name, isTaken)
  const notches = balancedNotches(rules.stats, 'common')
  const draft: LabDraft = {
    formatVersion: 1,
    status: 'draft',
    species: {
      speciesId,
      name,
      description: '',
      element: 'neutral',
      rarity: 'common',
      baseStats: notchesToStats(rules.stats, notches),
      statGrowth: growthFor(rules.stats, notches),
      abilities: [{ abilityId: 'tackle', learnAtLevel: 1 }],
      captureBaseDifficulty: rules.stats.captureDifficulty.common,
      spriteKey: speciesId,
      evolutionChainId: null,
      obtainableVia: 'wild',
    },
    customAbilities: [],
    temporaryArt: true,
  }
  return draft
}

export function freeDraftId(
  rules: LabRules,
  name: string,
  isTaken: (id: string) => boolean,
): string {
  return uniqueId(slugify(name), (id) => rules.gameSpeciesIds.has(id) || isTaken(id))
}

/** Copy a draft under a new id. Built attacks get new ids too, so none clash. */
export function renameDraftId(
  rules: LabRules,
  draft: LabDraft,
  speciesId: string,
  name: string,
): LabDraft {
  if (!isSafeId(speciesId)) throw new Error('is not a safe id')
  const newIds = new Map<string, string>()
  for (const attack of draft.customAbilities) {
    const used = new Set(newIds.values())
    newIds.set(attack.abilityId, customAttackId(rules, speciesId, attack.name, used))
  }
  const rename = (abilityId: string) => newIds.get(abilityId) ?? abilityId
  return {
    ...draft,
    species: {
      ...draft.species,
      speciesId,
      spriteKey: speciesId,
      name: name.slice(0, MAX_NAME_LENGTH).trim(),
      abilities: draft.species.abilities.map((a) => ({ ...a, abilityId: rename(a.abilityId) })),
    },
    customAbilities: draft.customAbilities.map((a) => ({ ...a, abilityId: rename(a.abilityId) })),
  }
}

/** A picked attack the game no longer has. Only its id is left. */
export interface MissingAttack {
  readonly abilityId: string
  readonly isMissing: true
}

export type PickedAttack = Ability | MissingAttack

/** Every attack a draft picked, in the order it learns them. */
export function pickedAttacks(rules: LabRules, draft: LabDraft): ReadonlyArray<PickedAttack> {
  return draft.species.abilities.map(
    ({ abilityId }) =>
      draft.customAbilities.find((a) => a.abilityId === abilityId) ??
      rules.gameAbilities.get(abilityId) ?? { abilityId, isMissing: true },
  )
}

/** The attacks a draft can really use in a fight. */
export function draftAttacks(rules: LabRules, draft: LabDraft): ReadonlyArray<Ability> {
  return pickedAttacks(rules, draft).filter((a): a is Ability => !('isMissing' in a))
}

/** True for the draft's own attack, even when the game has one with the same id. */
export function isBuiltAttack(rules: LabRules, attack: PickedAttack): attack is Ability {
  return !('isMissing' in attack) && rules.gameAbilities.get(attack.abilityId) !== attack
}

/** Replace the attack list, keeping `customAbilities` and learn levels in step with it. */
export function withAttacks(
  rules: LabRules,
  draft: LabDraft,
  attacks: ReadonlyArray<PickedAttack>,
): LabDraft {
  const kept = attacks.slice(0, MAX_ATTACKS)
  return {
    ...draft,
    species: {
      ...draft.species,
      abilities: kept.map((a, i) => ({ abilityId: a.abilityId, learnAtLevel: LEARN_LEVELS[i] })),
    },
    customAbilities: kept.filter((a) => isBuiltAttack(rules, a)) as LabDraft['customAbilities'],
  }
}

/** An id for a built attack that neither the game nor the monster's other attacks use. */
export function customAttackId(
  rules: LabRules,
  speciesId: string,
  name: string,
  used: ReadonlySet<string>,
): string {
  const base = `${speciesId}-${slugify(name, 'attack')}`
  let id = base
  for (let n = 2; used.has(id) || rules.gameAbilities.has(id); n++) id = `${base}-${n}`
  return id
}
