import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BATTLE_SPRITE_ICONS, MONSTER_ICON_NUMBERS } from '../../../src/config/spriteMapping'
import type { BossDefinition, GameAreaDefinition, MonsterSpecies } from '../../../src/models/types'

// Intent: every monster has its pictures, and every home names a real monster.

const ROOT = path.resolve(__dirname, '../../..')
const read = <T>(file: string): T[] =>
  JSON.parse(readFileSync(path.join(ROOT, 'public/assets/data', file), 'utf8'))
const species = read<MonsterSpecies>('monsters.json')
const areas = read<GameAreaDefinition>('areas.json')
const bosses = read<BossDefinition>('bosses.json')
const known = new Set(species.map((s) => s.speciesId))

/** Never had pictures of their own; the game shows the first icon for them. Only ever shrinks. */
const WITHOUT_PICTURES = [
  'bogwitch',
  'cinderbird',
  'coraldragon',
  'dreadwyrm',
  'emberlord',
  'gloomtoad',
  'glowjelly',
  'magmaslime',
  'mistweaver',
  'obsidiangolem',
  'pearlqueen',
  'shellwhisper',
  'umbralsovereign',
]

/** From this icon number up are the hand-drawn monsters, which all have a battle picture too. */
const FIRST_DRAWN_ICON = 51

const sprite = (file: string) => existsSync(path.join(ROOT, 'public/assets/sprites/monsters', file))

describe('monster data', () => {
  it('gives every monster its pictures', () => {
    const unmapped = species.filter((s) => MONSTER_ICON_NUMBERS[s.speciesId] === undefined)
    expect(unmapped.map((s) => s.speciesId).sort()).toEqual(WITHOUT_PICTURES)

    const missing = Object.entries(MONSTER_ICON_NUMBERS).flatMap(([id, n]) => [
      ...(sprite(`Icon${n}.png`) ? [] : [`${id}: icon`]),
      ...(n >= FIRST_DRAWN_ICON && !BATTLE_SPRITE_ICONS.has(n) ? [`${id}: battle entry`] : []),
      ...(BATTLE_SPRITE_ICONS.has(n) && !sprite(`battle/Battle${n}.png`) ? [`${id}: battle`] : []),
    ])
    expect(missing).toEqual([])
  })

  it('names a real monster in every home', () => {
    const homes = [
      ...areas.flatMap((a) => a.encounters.map((e) => e.speciesId)),
      ...bosses.map((b) => b.speciesId),
    ]
    expect(homes.filter((id) => !known.has(id))).toEqual([])
    const bossIds = new Set(bosses.map((b) => b.bossId))
    expect(areas.flatMap((a) => a.bossIds).filter((id) => !bossIds.has(id))).toEqual([])
  })
})
