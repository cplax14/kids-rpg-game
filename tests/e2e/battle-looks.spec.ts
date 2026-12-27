import { test, expect, type Page } from '@playwright/test'
import { waitForScene, clickCanvas } from './game-helpers'

/**
 * Intent: an attack that hits several monsters shows on each one, from either
 * side, with at most one full-screen flash and no freeze for the fire, leaf and
 * lightning looks. A monster saved before those looks existed plays them too.
 */

const TEAM = ['fireflamer', 'plant-grower', 'thunder-wave']
const FOES = ['glue-globber', 'dirt-duster', 'lightning-electric']

async function startFight(page: Page): Promise<void> {
  await page.goto('/')
  // Every test loads all the game's pictures afresh, which can outlast
  // waitForScene's 15 seconds on a busy machine. The test's own limit applies here.
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game?.scene?.isActive('TitleScene') === true,
  )
  await clickCanvas(page, 640, 300) // New Game
  await waitForScene(page, 'WorldScene')
  await page.evaluate(
    ({ team, foes }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      const { CombatSystem, MonsterSystem } = window.__TEST_EXPORTS__!
      const fighter = (speciesId: string) => {
        const species = MonsterSystem.getSpecies(speciesId)!
        const base = MonsterSystem.calculateMonsterStats(species, 16)
        const stats = { ...base, maxHp: 9999, currentHp: 9999, maxMp: 999, currentMp: 999 }
        return { species, stats }
      }
      world.scene.start('BattleScene', {
        playerCombatants: team.map((id) => {
          const { species, stats } = fighter(id)
          return CombatSystem.createCombatantFromPlayer(species.name, stats, [], id)
        }),
        enemyCombatants: foes.map((id) => {
          const { species, stats } = fighter(id)
          return CombatSystem.createCombatantFromEnemy(
            `${species.name} Lv.16`,
            stats,
            species.element,
            [],
            true,
            id,
          )
        }),
        enemySpeciesIds: foes,
        areaId: 'whispering-forest',
      })
    },
    { team: TEAM, foes: FOES },
  )
  await waitForScene(page, 'BattleScene')
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    return scene.phase === 'player_input'
  })
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    // The test chooses every action, so no turn may follow on by itself
    scene.startNextTurn = () => {
      scene.turnEnded = true
    }
    scene.hud.hideCommandMenu()
  })
}

interface Attack {
  readonly side: 'team' | 'foes'
  readonly abilityId: string
  /** An older saved copy of the attack names its animation differently. */
  readonly savedAnimation?: string
  readonly isCritical?: boolean
  /** Movement runs at about a third of the speed of the effect's timers, as on slow frames. */
  readonly isLagging?: boolean
}

/** Plays one attack from the first monster of a side and reports what appeared. */
async function play(page: Page, attack: Attack) {
  return page.evaluate(async ({ side, abilityId, savedAnimation, isCritical, isLagging }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const { MonsterSystem } = window.__TEST_EXPORTS__!
    const ability = MonsterSystem.getAbility(abilityId)!
    const byTeam = side === 'team'
    const actor = (byTeam ? scene.battle.playerSquad : scene.battle.enemySquad)[0]
    actor.abilities = [
      { ...ability, accuracy: 100, animation: savedAnimation ?? ability.animation },
    ]
    const casterSprite = (byTeam ? scene.playerSprites : scene.enemySprites)[0]
    const targetSprites = byTeam ? scene.enemySprites : scene.playerSprites
    const targets = targetSprites.map((s: { x: number; y: number }) => ({ x: s.x, y: s.y }))
    const home = { x: casterSprite.x, y: casterSprite.y }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const added: any[] = []
    // Positions are read as each thing appears, before it floats or flies away
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onAdded = (object: any) => {
      const labels: string[] = (object.list ?? []).map((part: { text?: string }) => part.text)
      added.push({ object, labels, x: object.x, y: object.y })
    }
    scene.events.on('addedtoscene', onAdded)
    let flashes = 0
    const onFlash = () => flashes++
    scene.cameras.main.on('cameraflashstart', onFlash)
    let widestZoom = 1
    const onUpdate = () => (widestZoom = Math.max(widestZoom, scene.cameras.main.zoom))
    scene.events.on('postupdate', onUpdate)

    scene.tweens.timeScale = isLagging ? 0.35 : 1
    scene.turnEnded = false
    scene.phase = 'executing'
    const random = Math.random
    // Damage and criticals are rolled as the action starts: zero always crits,
    // and just under one never does
    Math.random = () => (isCritical ? 0 : 0.999)
    const first = (byTeam ? scene.battle.enemySquad : scene.battle.playerSquad)[0]
    scene.executeActionAndAnimate({
      type: 'ability',
      actorId: actor.combatantId,
      // An enemy's attack on everyone names no target, as in its own turn
      targetId: ability.targetType === 'all_enemies' && !byTeam ? null : first.combatantId,
      targetIds: [],
      abilityId,
      itemId: null,
    })
    Math.random = random
    await new Promise<void>((resolve) => {
      const poll = () => (scene.turnEnded ? resolve() : setTimeout(poll, 50))
      poll()
    })
    scene.events.off('addedtoscene', onAdded)
    scene.events.off('postupdate', onUpdate)
    scene.cameras.main.off('cameraflashstart', onFlash)

    /** Which targets, by position in their side, something appeared on. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const on = (matches: (seen: (typeof added)[number]) => boolean) =>
      targets.flatMap((t: { x: number; y: number }, i: number) =>
        added.some((a) => matches(a) && Math.abs(a.x - t.x) < 2 && Math.abs(a.y - t.y) < 200)
          ? [i]
          : [],
      )
    return {
      damageNumbers: on(({ object }) => object.type === 'Text' && /^-\d+$/.test(object.text)),
      bonks: on(({ labels }) => labels.includes('BONK!')),
      fireBursts: on(({ object }) => object.texture?.key === 'battle-fx-fire'),
      boltStrikes: on(({ object }) => object.texture?.key === 'battle-fx-star-burst'),
      darkenings: added.filter(
        (a) => a.object.type === 'Rectangle' && a.object.fillColor === 0x0a0830,
      ).length,
      flashes,
      widestZoom,
      casterMoved: Math.hypot(casterSprite.x - home.x, casterSprite.y - home.y),
      targetsMoved: Math.max(
        ...targetSprites.map((s: { x: number; y: number }, i: number) =>
          Math.hypot(s.x - targets[i].x, s.y - targets[i].y),
        ),
      ),
    }
  }, attack)
}

for (const side of ['team', 'foes'] as const) {
  test(`an attack on everyone from the ${side} shows on each monster it hits`, async ({ page }) => {
    await startFight(page)

    const fire = await play(page, { side, abilityId: 'flame-burst' })
    expect(fire.fireBursts).toEqual([0, 1, 2])
    expect(fire.damageNumbers).toEqual([0, 1, 2])
    expect(fire.flashes).toBe(1)

    const bonk = await play(page, { side, abilityId: 'earthquake' })
    expect(bonk.bonks).toEqual([0, 1, 2])
    expect(bonk.damageNumbers).toEqual([0, 1, 2])
    expect(bonk.fireBursts).toEqual([])
    expect(bonk.casterMoved).toBeLessThan(1)
  })
}

test('several criticals at once flash the screen once and never freeze it', async ({ page }) => {
  await startFight(page)

  const fire = await play(page, { side: 'team', abilityId: 'flame-burst', isCritical: true })
  expect(fire.damageNumbers).toEqual([0, 1, 2])
  expect(fire.flashes).toBe(1)
  expect(fire.widestZoom).toBe(1)

  const leaf = await play(page, {
    side: 'foes',
    abilityId: 'tornado',
    isCritical: true,
    isLagging: true,
  })
  expect(leaf.damageNumbers).toEqual([0, 1, 2])
  expect(leaf.flashes).toBe(1)
  expect(leaf.widestZoom).toBe(1)
  expect(leaf.targetsMoved).toBeLessThan(1)
})

test('a monster saved with an older copy of an attack still plays its look', async ({ page }) => {
  await startFight(page)

  const bolt = await play(page, {
    side: 'team',
    abilityId: 'thunder-wave-lightning-ball',
    savedAnimation: 'bonk',
  })
  expect(bolt.boltStrikes).toEqual([0])
  expect(bolt.darkenings).toBe(1)
  expect(bolt.bonks).toEqual([])
  expect(bolt.flashes).toBe(1)
})
