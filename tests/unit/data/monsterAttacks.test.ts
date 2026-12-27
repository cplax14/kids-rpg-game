import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import type { Ability, MonsterSpecies } from '../../../src/models/types'
import { getAbility, loadAbilityData } from '../../../src/systems/MonsterSystem'

// Intent: every attack a monster names exists. The game leaves an unknown one out without a word.

const read = <T>(file: string): T[] =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../public/assets/data', file), 'utf8'))

it('gives every monster only attacks that exist', () => {
  loadAbilityData(read<Ability>('abilities.json'))
  const missing = read<MonsterSpecies>('monsters.json').flatMap((monster) =>
    monster.abilities
      .filter(({ abilityId }) => !getAbility(abilityId))
      .map(({ abilityId }) => `${monster.name}: ${abilityId}`),
  )
  expect(missing).toEqual([])
})
