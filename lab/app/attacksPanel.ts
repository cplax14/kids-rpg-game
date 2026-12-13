import type { Ability, MonsterElement } from '../../src/models/types'
import {
  animationFor,
  attackNumbers,
  buildAttack,
  MAX_ATTACKS,
  POWER_STEP,
  snapPower,
  type BuiltAttackType,
} from '../shared/attackRules'
import {
  customAttackId,
  draftAttacks,
  MAX_NAME_LENGTH,
  withAttacks,
  type LabDraft,
  type LabRules,
} from '../shared/draft'
import { h } from './dom'
import { elementChip, ELEMENTS } from './statsPanel'

const ANIMATION_NAMES = { bonk: 'Bonk!', 'tidal-tiger-splash': 'Water splash' } as const

function describe(attack: Ability): string {
  const strength = attack.type === 'healing' ? 'heals' : 'power'
  const animation = animationFor(attack.element, attack.type)
  return [
    attack.type,
    ...(attack.power > 0 ? [`${strength} ${attack.power}`] : []),
    attack.mpCost > 0 ? `costs ${attack.mpCost} magic` : 'free',
    ...(animation ? [ANIMATION_NAMES[animation]] : []),
  ].join(', ')
}

/** The attack list, the picker and the builder. Re-renders itself after each change. */
export function createAttacksPanel(
  rules: LabRules,
  getDraft: () => LabDraft,
  onChange: (draft: LabDraft) => void,
): HTMLElement {
  const root = h('div', { className: 'attacks' })
  let mode: 'list' | 'pick' | 'build' = 'list'
  let editing: Ability | null = null

  const setAttacks = (attacks: ReadonlyArray<Ability>) => {
    onChange(withAttacks(rules, getDraft(), attacks))
    mode = 'list'
    editing = null
    render()
  }
  const open = (next: typeof mode, attack: Ability | null = null) => {
    mode = next
    editing = attack
    render()
  }

  function attackRow(attack: Ability, attacks: ReadonlyArray<Ability>): HTMLElement {
    const isBuilt = !rules.gameAbilities.has(attack.abilityId)
    return h(
      'li',
      {},
      elementChip(attack.element),
      h('span', { className: 'attack-name' }, attack.name),
      h('span', { className: 'hint' }, describe(attack)),
      h(
        'span',
        { className: 'row' },
        isBuilt && h('button', { type: 'button', onclick: () => open('build', attack) }, 'Change'),
        h(
          'button',
          {
            type: 'button',
            disabled: attacks.length === 1,
            title: attacks.length === 1 ? 'A monster needs at least one attack' : '',
            'aria-label': `Remove ${attack.name}`,
            onclick: () => setAttacks(attacks.filter((a) => a !== attack)),
          },
          'Remove',
        ),
      ),
    )
  }

  function picker(attacks: ReadonlyArray<Ability>): HTMLElement {
    const known = new Set(attacks.map((a) => a.abilityId))
    return h(
      'div',
      { className: 'panel' },
      h('h3', {}, 'Pick an attack from the game'),
      ...ELEMENTS.map((element) => {
        const choices = [...rules.gameAbilities.values()].filter(
          (a) => a.element === element && !known.has(a.abilityId),
        )
        if (choices.length === 0) return null
        return h(
          'div',
          { className: 'pick-group' },
          elementChip(element),
          h(
            'div',
            { className: 'pick-list' },
            ...choices.map((attack) =>
              h(
                'button',
                { type: 'button', onclick: () => setAttacks([...attacks, attack]) },
                h('strong', {}, attack.name),
                h('span', {}, describe(attack)),
              ),
            ),
          ),
        )
      }),
      h('button', { type: 'button', onclick: () => open('list') }, 'Cancel'),
    )
  }

  function builder(attacks: ReadonlyArray<Ability>): HTMLElement {
    const draft = getDraft()
    let power = snapPower(rules.attacks, editing?.power ?? 50)
    const name = h('input', {
      type: 'text',
      maxLength: MAX_NAME_LENGTH,
      value: editing?.name ?? '',
      placeholder: 'Super Stomp',
      required: true,
    })
    const element = h(
      'select',
      { onchange: show },
      ...ELEMENTS.map((e) =>
        h('option', { value: e, selected: e === (editing?.element ?? draft.species.element) }, e),
      ),
    )
    const type = h(
      'select',
      { onchange: show },
      h(
        'option',
        { value: 'physical', selected: editing?.type !== 'magical' },
        'physical (uses Attack)',
      ),
      h(
        'option',
        { value: 'magical', selected: editing?.type === 'magical' },
        'magical (uses Magic attack)',
      ),
    )
    const slider = h('input', {
      type: 'range',
      min: String(rules.attacks.minPower),
      max: String(rules.attacks.maxPower),
      step: String(POWER_STEP),
      value: String(power),
      oninput: () => {
        power = snapPower(rules.attacks, Number(slider.value))
        show()
      },
    })
    const readout = h('p', { className: 'readout', 'aria-live': 'polite' })

    function show(): void {
      const numbers = attackNumbers(rules.attacks, power)
      const animation = animationFor(element.value as MonsterElement, type.value as BuiltAttackType)
      const rest =
        numbers.cooldownTurns === 0
          ? 'can be used every turn'
          : `needs ${numbers.cooldownTurns} turn${numbers.cooldownTurns > 1 ? 's' : ''} of rest`
      readout.replaceChildren(
        h('strong', {}, `Power ${numbers.power}`),
        ` costs `,
        h('strong', {}, `${numbers.mpCost} magic`),
        `, hits ${numbers.accuracy} times out of 100, and ${rest}. `,
        `You will see: ${animation ? ANIMATION_NAMES[animation] : 'nothing'}`,
      )
    }
    show()

    const submit = (event: Event) => {
      event.preventDefault()
      const typed = name.value.trim()
      if (!typed) return name.focus()
      const taken = new Set(attacks.map((a) => a.abilityId))
      const built = buildAttack(rules.attacks, {
        abilityId:
          editing?.abilityId ??
          customAttackId(draft, typed, (id) => taken.has(id) || rules.gameAbilities.has(id)),
        name: typed,
        element: element.value as MonsterElement,
        type: type.value as BuiltAttackType,
        power,
      })
      setAttacks(
        editing
          ? attacks.map((a) => (a.abilityId === built.abilityId ? built : a))
          : [...attacks, built],
      )
    }

    return h(
      'form',
      { className: 'panel', onsubmit: submit },
      h('h3', {}, editing ? `Change ${editing.name}` : 'Build a new attack'),
      h('label', { className: 'field' }, h('span', {}, 'Name'), name),
      h('label', { className: 'field' }, h('span', {}, 'Element'), element),
      h('label', { className: 'field' }, h('span', {}, 'Kind'), type),
      h('label', { className: 'slider' }, h('span', {}, 'Power'), slider),
      readout,
      h(
        'div',
        { className: 'row' },
        h('button', { type: 'submit', className: 'main' }, editing ? 'Change it' : 'Add it'),
        h('button', { type: 'button', onclick: () => open('list') }, 'Cancel'),
      ),
    )
  }

  function render(): void {
    const attacks = draftAttacks(rules, getDraft())
    const isFull = attacks.length >= MAX_ATTACKS
    root.replaceChildren(
      h('ul', { className: 'attack-list' }, ...attacks.map((a) => attackRow(a, attacks))),
      mode === 'pick'
        ? picker(attacks)
        : mode === 'build'
          ? builder(attacks)
          : h(
              'div',
              { className: 'row' },
              h(
                'button',
                { type: 'button', disabled: isFull, onclick: () => open('pick') },
                'Pick one from the game',
              ),
              h(
                'button',
                { type: 'button', disabled: isFull, onclick: () => open('build') },
                'Build a new one',
              ),
              isFull &&
                h(
                  'span',
                  { className: 'hint' },
                  `That is all ${MAX_ATTACKS}. Remove one to make room.`,
                ),
            ),
    )
  }
  render()
  return root
}
