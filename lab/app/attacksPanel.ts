import type { Ability, MonsterElement } from '../../src/models/types'
import {
  animationFor,
  attackNumbers,
  buildAttack,
  MAX_ATTACKS,
  POWER_STEP,
  snapPower,
  type AttackNumbers,
  type BuiltAttackType,
} from '../shared/attackRules'
import {
  ATTACK_LOOKS,
  isAttackLook,
  type HitEffect,
} from '../../src/ui/animations/battleEffectPlan'
import {
  attackProblems,
  customAttackId,
  isBuiltAttack,
  MAX_NAME_LENGTH,
  pickedAttacks,
  withAttacks,
  wrongNumbers,
  type LabDraft,
  type LabRules,
  type PickedAttack,
} from '../shared/draft'
import { h } from './dom'
import { elementChip, ELEMENTS } from './statsPanel'

const ANIMATION_NAMES: Readonly<Record<HitEffect, string>> = {
  bonk: 'Bonk!',
  'tidal-tiger-splash': 'Water splash',
  fire: 'Fire burst',
  leaf: 'Leaf swirl',
  lightning: 'Lightning strike',
}

function describe(attack: Ability): string {
  const strength = attack.type === 'healing' ? 'heals' : 'power'
  const animation = animationFor(attack.element, attack.type, attack.animation)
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
  let editing: number | null = null

  // The ids of built attacks change while the monster is being named, so every
  // action starts from the draft as it is now, not as it was drawn.
  const current = () => pickedAttacks(rules, getDraft())

  const setAttacks = (attacks: ReadonlyArray<PickedAttack>) => {
    onChange(withAttacks(rules, getDraft(), attacks))
    mode = 'list'
    editing = null
    render()
  }
  const open = (next: typeof mode, index: number | null = null) => {
    mode = next
    editing = index
    render()
  }

  function attackRow(attack: PickedAttack, index: number, isOnly: boolean): HTMLElement {
    const isMissing = 'isMissing' in attack
    const name = isMissing ? attack.abilityId : attack.name
    const problems = attackProblems(rules, attack)
    return h(
      'li',
      {},
      isMissing ? h('span') : elementChip(attack.element),
      h('span', { className: 'attack-name' }, name),
      h('span', { className: 'hint' }, isMissing ? 'not in the game' : describe(attack)),
      h(
        'span',
        { className: 'row' },
        isBuiltAttack(rules, attack) &&
          h('button', { type: 'button', onclick: () => open('build', index) }, 'Change'),
        h(
          'button',
          {
            type: 'button',
            disabled: isOnly,
            title: isOnly ? 'A monster needs at least one attack. Add another first.' : '',
            'aria-label': `Remove ${name}`,
            onclick: () => setAttacks(current().filter((_, i) => i !== index)),
          },
          'Remove',
        ),
      ),
      problems.length > 0 && h('small', { className: 'problem' }, problems.join('; ')),
    )
  }

  function picker(attacks: ReadonlyArray<PickedAttack>): HTMLElement {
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
                { type: 'button', onclick: () => setAttacks([...current(), attack]) },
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

  function builder(attacks: ReadonlyArray<PickedAttack>): HTMLElement {
    const picked = editing === null ? null : attacks[editing]
    const old = picked && isBuiltAttack(rules, picked) ? picked : null
    let numbers: AttackNumbers = old ?? attackNumbers(rules.attacks, 50)
    const name = h('input', {
      type: 'text',
      maxLength: MAX_NAME_LENGTH,
      value: old?.name ?? '',
      placeholder: 'Super Stomp',
      required: true,
    })
    const element = h(
      'select',
      { onchange: show },
      ...ELEMENTS.map((e) =>
        h('option', { value: e, selected: e === (old?.element ?? getDraft().species.element) }, e),
      ),
    )
    const type = h(
      'select',
      { onchange: show },
      h(
        'option',
        { value: 'physical', selected: old?.type !== 'magical' },
        'physical (uses Attack)',
      ),
      h(
        'option',
        { value: 'magical', selected: old?.type === 'magical' },
        'magical (uses Magic attack)',
      ),
    )
    const look = h(
      'select',
      { onchange: show },
      h('option', { value: '' }, 'usual (Bonk!, or a splash for water)'),
      ...ATTACK_LOOKS.map((l) =>
        h('option', { value: l, selected: old?.animation === l }, ANIMATION_NAMES[l]),
      ),
    )
    const chosenLook = () => (isAttackLook(look.value) ? look.value : undefined)
    const slider = h('input', {
      type: 'range',
      min: String(rules.attacks.minPower),
      max: String(rules.attacks.maxPower),
      step: String(POWER_STEP),
      value: String(snapPower(rules.attacks, numbers.power)),
      oninput: () => {
        numbers = attackNumbers(rules.attacks, Number(slider.value))
        show()
      },
    })
    const readout = h('p', { className: 'readout', 'aria-live': 'polite' })
    const problem = h('p', { className: 'problem' })

    function show(): void {
      const wrong = wrongNumbers(rules, numbers)
      problem.hidden = wrong.length === 0
      problem.textContent = `Outside the lab's limits: ${wrong.join(', ')}. Move the power slider to fix it.`
      const animation = animationFor(
        element.value as MonsterElement,
        type.value as BuiltAttackType,
        chosenLook(),
      )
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
      const now = current()
      const oldId = editing === null ? null : now[editing].abilityId
      const { power, mpCost, accuracy, cooldownTurns } = numbers
      const built: Ability = {
        ...buildAttack(rules.attacks, {
          abilityId:
            oldId !== null && !rules.gameAbilities.has(oldId)
              ? oldId
              : customAttackId(
                  rules,
                  getDraft().species.speciesId,
                  typed,
                  new Set(now.map((a) => a.abilityId)),
                ),
          name: typed,
          element: element.value as MonsterElement,
          type: type.value as BuiltAttackType,
          power,
          look: chosenLook(),
        }),
        power,
        mpCost,
        accuracy,
        cooldownTurns,
      }
      setAttacks(
        editing === null ? [...now, built] : now.map((a, i) => (i === editing ? built : a)),
      )
    }

    return h(
      'form',
      { className: 'panel', onsubmit: submit },
      h('h3', {}, old ? `Change ${old.name}` : 'Build a new attack'),
      h('label', { className: 'field' }, h('span', {}, 'Name'), name),
      h('label', { className: 'field' }, h('span', {}, 'Element'), element),
      h('label', { className: 'field' }, h('span', {}, 'Kind'), type),
      h('label', { className: 'field' }, h('span', {}, 'Look'), look),
      h('label', { className: 'slider' }, h('span', {}, 'Power'), slider),
      readout,
      problem,
      h(
        'div',
        { className: 'row' },
        h('button', { type: 'submit', className: 'main' }, old ? 'Change it' : 'Add it'),
        h('button', { type: 'button', onclick: () => open('list') }, 'Cancel'),
      ),
    )
  }

  function render(): void {
    const attacks = current()
    const isFull = attacks.length >= MAX_ATTACKS
    root.replaceChildren(
      h(
        'ul',
        { className: 'attack-list' },
        ...attacks.map((a, i) => attackRow(a, i, attacks.length === 1)),
      ),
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
