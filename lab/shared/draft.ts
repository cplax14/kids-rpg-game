import { z } from 'zod/v4'
import { AbilitySchema, MonsterSpeciesSchema } from '../../src/models/schemas'
import type { Ability, MonsterSpecies } from '../../src/models/types'
import { isSafeId, MAX_ID_LENGTH, SAFE_ID_PATTERN, slugify, uniqueId } from './draftId'
import {
  attackNumbers,
  buildAttack,
  createAttackRules,
  MAX_ATTACKS,
  type AttackRules,
} from './attackRules'
import {
  balancedNotches,
  createStatRules,
  growthFor,
  LAB_RARITIES,
  LAB_STATS,
  notchesToStats,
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

/** Check the shape, then everything that depends on the game's own data. */
export function checkDraft(rules: LabRules, input: unknown): DraftCheck {
  const parsed = LabDraftSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join('.') || 'draft'}: ${i.message}`),
    }
  }
  const draft = parsed.data
  const problems = [...checkSpecies(rules, draft), ...checkAttacks(rules, draft)]
  return problems.length > 0 ? { ok: false, problems } : { ok: true, draft }
}

function checkSpecies(rules: LabRules, { species }: LabDraft): string[] {
  const problems: string[] = []
  if (rules.gameSpeciesIds.has(species.speciesId)) {
    problems.push(`"${species.speciesId}" is already a monster in the game`)
  }
  if (species.spriteKey !== species.speciesId) {
    problems.push('spriteKey must match speciesId')
  }

  const { baseStats } = species
  for (const stat of LAB_STATS) {
    const { min, max } = rules.stats.ranges[stat]
    if (baseStats[stat] < min || baseStats[stat] > max) {
      problems.push(`${stat} must be between ${min} and ${max}`)
    }
  }
  if (baseStats.currentHp !== baseStats.maxHp || baseStats.currentMp !== baseStats.maxMp) {
    problems.push('a new monster must start with full health and magic')
  }

  const spent = totalNotches(statsToNotches(rules.stats.ranges, baseStats))
  const pool = rules.stats.pools[species.rarity]
  if (spent > pool) problems.push(`uses ${spent} stat points but only ${pool} are allowed`)
  return problems
}

function checkAttacks(rules: LabRules, { species, customAbilities }: LabDraft): string[] {
  const problems: string[] = []
  const picked = species.abilities.map((a) => a.abilityId)
  const customIds = customAbilities.map((a) => a.abilityId)

  if (picked.length < 1 || picked.length > MAX_ATTACKS) {
    problems.push(`pick between 1 and ${MAX_ATTACKS} attacks`)
  }
  if (new Set(picked).size !== picked.length || new Set(customIds).size !== customIds.length) {
    problems.push('the same attack is listed twice')
  }
  for (const id of picked) {
    if (!rules.gameAbilities.has(id) && !customIds.includes(id)) {
      problems.push(`attack "${id}" does not exist`)
    }
  }
  for (const ability of customAbilities) {
    const { abilityId } = ability
    if (!picked.includes(abilityId)) problems.push(`built attack "${abilityId}" is not used`)
    if (rules.gameAbilities.has(abilityId)) {
      problems.push(`attack "${abilityId}" is already in the game`)
    }
    if (!abilityId.startsWith(`${species.speciesId}-`)) {
      problems.push(`attack "${abilityId}" must start with "${species.speciesId}-"`)
    }
    const allowed = attackNumbers(rules.attacks, ability.power)
    const keys = ['power', 'mpCost', 'accuracy', 'cooldownTurns'] as const
    if (keys.some((key) => ability[key] !== allowed[key])) {
      problems.push(`attack "${ability.name}" has numbers outside the lab's limits`)
    }
  }
  return problems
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

/** Copy a draft under a new id. Built attacks get the new id too, so none clash. */
export function renameDraftId(draft: LabDraft, speciesId: string, name: string): LabDraft {
  if (!isSafeId(speciesId)) throw new Error('is not a safe id')
  const oldPrefix = `${draft.species.speciesId}-`
  const rename = (abilityId: string) =>
    draft.customAbilities.some((a) => a.abilityId === abilityId)
      ? `${speciesId}-${abilityId.slice(oldPrefix.length)}`
      : abilityId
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

/** The full attacks a draft knows, in the order it learns them. */
export function draftAttacks(rules: LabRules, draft: LabDraft): ReadonlyArray<Ability> {
  return draft.species.abilities
    .map(
      ({ abilityId }) =>
        draft.customAbilities.find((a) => a.abilityId === abilityId) ??
        rules.gameAbilities.get(abilityId),
    )
    .filter((a): a is Ability => a !== undefined)
}

/** Replace the attack list, keeping `customAbilities` and learn levels in step with it. */
export function withAttacks(
  rules: LabRules,
  draft: LabDraft,
  attacks: ReadonlyArray<Ability>,
): LabDraft {
  const kept = attacks.slice(0, MAX_ATTACKS)
  return {
    ...draft,
    species: {
      ...draft.species,
      abilities: kept.map((a, i) => ({ abilityId: a.abilityId, learnAtLevel: LEARN_LEVELS[i] })),
    },
    customAbilities: kept.filter(
      (a) => !rules.gameAbilities.has(a.abilityId),
    ) as LabDraft['customAbilities'],
  }
}

export function customAttackId(
  draft: LabDraft,
  name: string,
  isTaken: (id: string) => boolean,
): string {
  const base = `${draft.species.speciesId}-${slugify(name, 'attack')}`
  let id = base
  for (let n = 2; isTaken(id); n++) id = `${base}-${n}`
  return id
}

export { buildAttack }
