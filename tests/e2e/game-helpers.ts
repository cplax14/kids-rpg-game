import { readFileSync } from 'node:fs'
import { Page, Route, expect } from '@playwright/test'
import sharp from 'sharp'
import { menuLayout } from '../../src/ui/menus/menuLayout'
import type { CloudSaveRow } from '../../src/models/auth-types'
import type { QuestDefinition, QuestProgress, SaveGame } from '../../src/models/types'

/**
 * Helper functions for interacting with the Phaser game in E2E tests
 */

export async function waitForGameLoad(page: Page): Promise<void> {
  // Wait for the Phaser canvas to be present. No fixed limit: on a busy computer only the
  // test's own limit is long enough.
  await page.waitForSelector('canvas', { timeout: 0 })

  // Wait for the game to fully load (title screen should be active)
  // We check by waiting for game state to be initialized
  await page.waitForFunction(
    () => {
      const game = (window as unknown as { game?: { scene?: { scenes?: unknown[] } } }).game
      return game && game.scene && game.scene.scenes && game.scene.scenes.length > 0
    },
    { timeout: 30000 },
  )
}

export async function getGameState(page: Page): Promise<unknown> {
  return await page.evaluate(() => {
    const game = (window as unknown as { game?: unknown }).game
    return game
  })
}

export async function waitForScene(page: Page, sceneName: string): Promise<void> {
  await page.waitForFunction(
    (name: string) => {
      const game = (window as unknown as { game?: { scene?: { isActive?: (name: string) => boolean } } }).game
      return game?.scene?.isActive?.(name) === true
    },
    sceneName,
  )
}

/** Clicks a place on the canvas, in the game's own 1280 by 720 units. */
export async function clickCanvas(page: Page, x: number, y: number): Promise<void> {
  const canvas = page.locator('canvas')
  const { width } = (await canvas.boundingBox())!
  const scale = width / 1280
  await canvas.click({ position: { x: x * scale, y: y * scale } })
}

export async function pressKey(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key)
}

export async function typeText(page: Page, text: string): Promise<void> {
  await page.keyboard.type(text)
}

/**
 * Execute JavaScript in the game context
 */
export async function executeInGame<T>(page: Page, fn: () => T): Promise<T> {
  return await page.evaluate(fn)
}

/**
 * Get monster data from the game state manager
 */
export async function getSquadMonsters(page: Page): Promise<unknown[]> {
  return await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gameState = (window as any).__GAME_STATE__
    return gameState?.squad || []
  })
}

/**
 * Get evolution system state (squad monsters + stardust)
 */
export async function getEvolutionState(page: Page): Promise<unknown> {
  return await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gameState = (window as any).__GAME_STATE__
    return {
      squad: gameState?.squad || [],
      storage: gameState?.monsterStorage || [],
      stardust: gameState?.player?.stardust ?? 0,
    }
  })
}

/**
 * Wait for test exports to be available
 */
export async function waitForTestExports(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __TEST_EXPORTS__?: unknown }).__TEST_EXPORTS__ !== undefined,
    { timeout: 15000 },
  )
}

export async function resetTutorials(page: Page): Promise<void> {
  await page.evaluate(() => window.__TEST_EXPORTS__!.TutorialSystem.resetAllTutorials())
}

export async function markTutorialComplete(page: Page, tutorialId: string): Promise<void> {
  await page.evaluate(
    (id) => window.__TEST_EXPORTS__!.TutorialSystem.markTutorialComplete(id),
    tutorialId,
  )
}

/** Reads the stored record: the game also keeps one in memory, which a reload loses. */
export async function isTutorialComplete(page: Page, tutorialId: string): Promise<boolean> {
  return await page.evaluate((id) => {
    const { Storage, TutorialSystem } = window.__TEST_EXPORTS__!
    const completed = Storage.loadFromStorage<string[]>(TutorialSystem.TUTORIAL_STORAGE_KEY)
    return completed?.includes(id) ?? false
  }, tutorialId)
}

/** Starts a new game from a fresh page and waits for the village. */
export async function startNewGame(page: Page): Promise<void> {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await clickCanvas(page, 640, 300) // New Game
  await waitForScene(page, 'WorldScene')
}

/** Loads an area, the way the game does after a fight or a walk out of another area. */
export async function enterArea(page: Page, areaId: string): Promise<void> {
  await page.evaluate(
    (areaId) =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const scenes = (window as any).game.scene
        scenes.getScene('WorldScene').events.once('create', () => resolve())
        scenes.getScenes(true)[0].scene.start('WorldScene', {
          newGame: false,
          areaId,
        })
      }),
    areaId,
  )
}

/** Loads the village again, the way the game does after a fight. */
export async function enterWorld(page: Page): Promise<void> {
  await enterArea(page, 'sunlit-village')
}

/** Empties each area of monsters: one that meets the player opens a fight, which hides the map. */
export async function clearMonsters(page: Page): Promise<void> {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const clear = (): void => {
      world.roamingMonsters.forEach((monster: { destroy: () => void }) => monster.destroy())
      world.roamingMonsters = []
    }
    clear()
    world.events.on('create', clear)
  })
}

/**
 * Keeps every random roll the game makes during an action between two values.
 * Phaser names textures with Math.random, so a single fixed value must cover only
 * a click: left in place longer, the next texts it draws collide.
 */
export async function withRolls<T>(
  page: Page,
  [low, high]: readonly [number, number],
  action: () => Promise<T>,
): Promise<T> {
  await page.evaluate(
    ({ low, high }) => {
      const random = Math.random
      Object.assign(window, { restoreRandom: () => (Math.random = random) })
      Math.random = () => low + random() * (high - low)
    },
    { low, high },
  )
  try {
    return await action()
  } finally {
    await page.evaluate(() => (window as unknown as { restoreRandom: () => void }).restoreRandom())
  }
}

// Too high a roll as a fight starts to bring a second enemy
const ALONE = [0.9, 1] as const

/**
 * Puts the player on a roaming monster, which starts a fight the way walking into
 * it does. Whatever the village spawned, the monster met is the same each time.
 */
export async function meetMonster(
  page: Page,
  rolls: readonly [number, number] = ALONE,
): Promise<void> {
  await withRolls(page, rolls, async () => {
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      for (const monster of world.roamingMonsters) {
        Object.assign(monster, { speciesId: 'madcheeks', level: 1 })
      }
      const { x, y } = world.roamingMonsters[0].sprite
      world.player.sprite.body.reset(x, y)
    })
    await waitForScene(page, 'BattleScene')
  })
}

/** Starts a boss's fight the way walking into the boss does, and clicks through what the boss says. */
export async function meetBoss(page: Page, bossId: string): Promise<void> {
  await page.evaluate((bossId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    // A monster wandering into the player would start its own fight first
    world.roamingEncounterInProgress = true
    world.triggerBossEncounter(window.__TEST_EXPORTS__!.WorldSystem.getBoss(bossId))
  }, bossId)
  await expect
    .poll(
      async () => {
        await clickCanvas(page, 640, 360)
        return page.evaluate(() =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).game.scene.isActive('BattleScene'),
        )
      },
      { timeout: 0 },
    )
    .toBe(true)
}

/**
 * Waits for a teammate's turn, a still camera and still pictures, since a click can miss while either
 * moves. The camera keeps its own pace, so in a quick fight the turn starts while it still fades in or
 * shakes from a critical hit. Fighters sliding to their places can fall behind a quick fight when the
 * computer stalls.
 */
export async function waitForPlayerTurn(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    if (battle.phase !== 'player_input') return false
    const fighters: Phaser.GameObjects.Sprite[] = [...battle.playerSprites, ...battle.enemySprites]
    if (fighters.some((fighter) => battle.tweens.isTweening(fighter))) return false
    const { fadeEffect, flashEffect, panEffect, shakeEffect, zoomEffect } = battle.cameras
      .main as Phaser.Cameras.Scene2D.Camera
    return ![fadeEffect, flashEffect, panEffect, shakeEffect, zoomEffect].some(
      ({ isRunning }) => isRunning,
    )
  })
}

/** Runs the fight's messages and movement this many times faster, or holds them with 0. */
export async function setFightSpeed(page: Page, speed: number): Promise<void> {
  await page.evaluate((speed) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    battle.time.timeScale = speed
    battle.tweens.timeScale = speed
  }, speed)
}

export const QUICK_FIGHT = 10

interface BagEntry {
  readonly id: string
  readonly name: string
}

/**
 * Starts a fight with the hero and four monsters, the most a player can bring, and answers what is
 * in the bag: every kind of capsule and the first kinds of usable item, in the game's own data.
 * Unless a test brings its own team, the longest name in the game is at the bottom left, nearest the
 * lists. Everyone lasts, but for a monster brought in knocked out, and has HP and MP missing unless
 * rested. The fight runs fast, since each use holds it for a message.
 */
export async function startFullTeamFight(
  page: Page,
  usableKinds: number | 'every kind',
  {
    monsters = ['magmawyrm', 'thunder-wave', longestNamedMonster().speciesId, 'plant-grower'],
    wild = ['pebblit'],
    knockedOut,
    isRested = false,
  }: { monsters?: string[]; wild?: string[]; knockedOut?: string; isRested?: boolean } = {},
): Promise<{ usable: BagEntry[]; capsules: BagEntry[] }> {
  await startNewGame(page)
  // The tip for a first battle holds the fight until a click.
  await markTutorialComplete(page, 'tutorial-first-battle')
  const bag = await page.evaluate(({ usableKinds, monsters, wild, knockedOut, isRested }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { scene, cache } = (window as any).game
    const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem, SquadSystem } =
      window.__TEST_EXPORTS__!
    type State = ReturnType<typeof GameStateManager.getGameState>
    const items: State['inventory']['items'][number]['item'][] = cache.json.get('items-data')
    const attacks: ReturnType<typeof MonsterSystem.getLearnedAbilitiesAtLevel> =
      cache.json.get('abilities-data')
    const usable = items
      .filter(({ category }) => category === 'consumable')
      .slice(0, usableKinds === 'every kind' ? undefined : usableKinds)
    const capsules = items.filter(({ category }) => category === 'capture_device')
    const world = scene.getScene('WorldScene')
    const state = GameStateManager.getGameState(world)
    GameStateManager.setGameState(world, {
      ...state,
      // Before a save's first catch every throw succeeds.
      achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
      inventory: {
        ...state.inventory,
        items: [...usable, ...capsules].map((item) => ({ item, quantity: 5 })),
      },
    })
    const lasting = isRested
      ? { maxHp: 9999, currentHp: 9999, maxMp: 999, currentMp: 999 }
      : { maxHp: 9999, currentHp: 5000, maxMp: 999, currentMp: 500 }
    world.scene.start('BattleScene', {
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer(
          'Hero',
          CharacterSystem.calculateStatsForLevel(20),
          CharacterSystem.getPlayerAbilitiesAtLevel(20).map(
            (id) => attacks.find((attack) => attack.abilityId === id)!,
          ),
        ),
        ...SquadSystem.createSquadCombatants(
          monsters.map((speciesId) => MonsterSystem.createMonsterInstance(speciesId, 20)!),
        ),
      ].map((fighter) => ({
        ...fighter,
        stats: {
          ...fighter.stats,
          ...lasting,
          ...(knockedOut && fighter.speciesId === knockedOut ? { currentHp: 0 } : {}),
        },
      })),
      enemyCombatants: wild.map((speciesId) => {
        const species = MonsterSystem.getSpecies(speciesId)!
        return CombatSystem.createCombatantFromEnemy(
          `${species.name} Lv.1`,
          { ...MonsterSystem.calculateMonsterStats(species, 1), ...lasting },
          species.element,
          MonsterSystem.getLearnedAbilitiesAtLevel(species, 1),
          true,
          speciesId,
        )
      }),
      enemySpeciesIds: wild,
      areaId: 'sunlit-village',
    })
    const entries = (list: typeof items) => list.map(({ itemId, name }) => ({ id: itemId, name }))
    return { usable: entries(usable), capsules: entries(capsules) }
  }, { usableKinds, monsters, wild, knockedOut, isRested })
  await waitForScene(page, 'BattleScene')
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  return bag
}

const FIRST_CAPSULE = { x: 640, y: 529 }

/** Throws a capsule with the catch roll fixed, and returns what the game says happened. */
export async function throwCapsule(page: Page, roll: number): Promise<string> {
  await waitForPlayerTurn(page)
  await clickBattleCommand(page, 'capture')
  // The roll is made during the click
  await withRolls(page, [roll, roll], () => clickCanvas(page, FIRST_CAPSULE.x, FIRST_CAPSULE.y))
  const outcome = await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text: string = (window as any).game.scene.getScene('BattleScene').hud.messageText.text
    return /^Caught|broke free/.test(text) && text
  })
  return (await outcome.jsonValue()) as string
}

/**
 * Get battle state from BattleScene
 */
export async function getBattleState(page: Page): Promise<{
  isActive: boolean
  enemyCount: number
  enemies: Array<{ name: string; currentHp: number; maxHp: number; hpPercent: number }>
  playerCount: number
  phase: string
}> {
  return await page.evaluate(() => {
    const game = (window as unknown as { game?: Phaser.Game }).game
    if (!game) {
      return { isActive: false, enemyCount: 0, enemies: [], playerCount: 0, phase: 'unknown' }
    }

    const battleScene = game.scene.getScene('BattleScene') as Phaser.Scene & {
      battle?: {
        enemySquad: ReadonlyArray<{
          name: string
          stats: { currentHp: number; maxHp: number }
        }>
        playerSquad: ReadonlyArray<unknown>
      }
      phase?: string
    }

    const isActive = game.scene.isActive('BattleScene')
    if (!isActive || !battleScene?.battle) {
      return { isActive, enemyCount: 0, enemies: [], playerCount: 0, phase: 'unknown' }
    }

    const enemies = battleScene.battle.enemySquad.map((e) => ({
      name: e.name,
      currentHp: e.stats.currentHp,
      maxHp: e.stats.maxHp,
      hpPercent: e.stats.maxHp > 0 ? (e.stats.currentHp / e.stats.maxHp) * 100 : 0,
    }))

    return {
      isActive: true,
      enemyCount: enemies.length,
      enemies,
      playerCount: battleScene.battle.playerSquad.length,
      phase: battleScene.phase ?? 'unknown',
    }
  })
}

/**
 * Check if capture hint tooltip is currently visible
 */
export async function isCaptureHintVisible(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const game = (window as unknown as { game?: Phaser.Game }).game
    if (!game) return false

    const battleScene = game.scene.getScene('BattleScene') as Phaser.Scene & {
      activeTooltip?: { container?: Phaser.GameObjects.Container }
    }

    return battleScene?.activeTooltip?.container?.visible === true
  })
}

/**
 * Check if capture button is highlighted in battle HUD
 */
export async function isCaptureButtonHighlighted(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const game = (window as unknown as { game?: Phaser.Game }).game
    if (!game) return false

    const battleScene = game.scene.getScene('BattleScene') as Phaser.Scene & {
      hud?: {
        highlightGraphics?: Phaser.GameObjects.Graphics | null
      }
    }

    return (
      battleScene?.hud?.highlightGraphics !== null &&
      battleScene?.hud?.highlightGraphics !== undefined
    )
  })
}

/**
 * Clicks a place on the canvas, in the game's own 1280 by 720 units. A locator's click takes about
 * twelve frames, which is seconds on a busy computer, since each of its questions to the page waits
 * for a frame the game is drawing. This asks one. A button can be clicked only from the game's next
 * step after it appears, so that question waits for a step.
 */
async function clickDrawnCanvas(page: Page, x: number, y: number): Promise<void> {
  const canvas = await page.evaluate(
    () =>
      new Promise<{ left: number; top: number; scale: number }>((resolve) => {
        const { game } = window as unknown as { game: Phaser.Game }
        game.events.once('poststep', () => {
          const { left, top, width } = game.canvas.getBoundingClientRect()
          // The menu is 720 wide on a screen held upright, and 1280 otherwise
          resolve({ left, top, scale: width / game.scale.gameSize.width })
        })
      }),
  )
  await page.mouse.click(canvas.left + x * canvas.scale, canvas.top + y * canvas.scale)
}

/**
 * Click a battle command button by name
 * Commands layout: 2x3 grid (attack, ability, item, capture, defend, flee)
 */
export async function clickBattleCommand(
  page: Page,
  command: 'attack' | 'ability' | 'item' | 'capture' | 'defend' | 'flee',
): Promise<void> {
  const commands = ['attack', 'ability', 'item', 'capture', 'defend', 'flee']
  const index = commands.indexOf(command)
  if (index === -1) return

  const col = index % 2
  const row = Math.floor(index / 2)

  // Button dimensions from BattleHUD
  const btnWidth = 125
  const btnHeight = 52
  const btnSpacing = 60
  const menuX = 20
  const menuPadding = 15

  const menuY = 720 - 260

  const x = menuX + menuPadding + col * (btnWidth + 10) + btnWidth / 2
  const y = menuY + 12 + row * btnSpacing + btnHeight / 2

  await clickDrawnCanvas(page, x, y)
  await page.waitForTimeout(200)
}

export interface Box {
  readonly text: string
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

export type Area = Omit<Box, 'text'>

export const overlaps = (a: Area, b: Area): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

export const outside = (box: Area, area: Area): boolean =>
  box.left < area.left || box.right > area.right || box.top < area.top || box.bottom > area.bottom

/** The monster with the longest name in the game's own data. */
export function longestNamedMonster(): { speciesId: string; name: string } {
  const monsters: { speciesId: string; name: string }[] = JSON.parse(
    readFileSync('public/assets/data/monsters.json', 'utf8'),
  )
  return monsters.reduce((a, b) => (b.name.length > a.name.length ? b : a))
}

/**
 * Opens the menu with one monster in the squad and discovered in the Bestiary. Answers its name,
 * the attacks it knows and those its species can learn.
 */
export async function openMenuWith(page: Page, speciesId: string, level: number) {
  await page.goto('/')
  await waitForGameLoad(page)
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  const monster = await page.evaluate(
    async ({ speciesId, level }) => {
      const data = async (file: string) => (await fetch(`/assets/data/${file}`)).json()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game, __TEST_EXPORTS__ } = window as any
      const { MonsterSystem, GameStateManager } = __TEST_EXPORTS__
      MonsterSystem.loadSpeciesData(await data('monsters.json'))
      MonsterSystem.loadAbilityData(await data('abilities.json'))
      const monster = MonsterSystem.createMonsterInstance(speciesId, level)
      GameStateManager.setGameState(game, {
        ...GameStateManager.createInitialGameState('Hero'),
        squad: [monster],
        discoveredSpecies: [speciesId],
      })
      const species = MonsterSystem.getSpecies(speciesId)
      game.scene.getScene('TitleScene').scene.start('MenuScene')
      return {
        name: species.name as string,
        attacks: monster.learnedAbilities.map(({ name }: { name: string }) => name) as string[],
        learnable: species.abilities.map(
          ({ abilityId, learnAtLevel }: { abilityId: string; learnAtLevel: number }) => ({
            name: MonsterSystem.getAbility(abilityId).name,
            level: learnAtLevel,
          }),
        ) as { name: string; level: number }[],
      }
    },
    { speciesId, level },
  )
  await waitForScene(page, 'MenuScene')
  return monster
}

type TakenQuest = Pick<QuestProgress, 'questId'> & Partial<QuestProgress>

/** Every quest in the game's own data. */
export const questData = (): QuestDefinition[] =>
  JSON.parse(readFileSync('public/assets/data/quests.json', 'utf8'))

/** Opens the menu's Quests page in a new game with these quests taken, at no progress unless given. */
export async function openQuestsPage(
  page: Page,
  { active = [], completed = [] }: { active?: TakenQuest[]; completed?: string[] },
): Promise<void> {
  // The page looks quests and items up in lists that only entering the village fills.
  await startNewGame(page)
  await page.evaluate(
    ({ active, completed }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { GameStateManager } = window.__TEST_EXPORTS__!
      GameStateManager.setGameState(game, {
        ...GameStateManager.getGameState(game),
        activeQuests: active.map((quest) => ({
          status: 'active' as const,
          objectiveProgress: {},
          acceptedAt: '2026-01-01T00:00:00.000Z',
          completedAt: null,
          ...quest,
        })),
        completedQuestIds: completed,
      })
      game.scene.getScene('WorldScene').scene.start('MenuScene')
    },
    { active, completed },
  )
  await waitForScene(page, 'MenuScene')
  await clickText(page, 'Quests')
}

/** What the sign-in client keeps for a signed-in player. */
export const sessionOf = (name?: string) => ({
  access_token: 'access',
  refresh_token: 'refresh',
  token_type: 'bearer',
  expires_at: Date.now() / 1000 + 3600,
  user: {
    id: 'player',
    email: 'player@example.com',
    app_metadata: {},
    user_metadata: name ? { full_name: name } : {},
  },
})

/**
 * Signs a player in, with `answer` standing in for the cloud service. Call it before the page opens.
 * Cloud saves are set up when the server starts, and the tests' server starts without them. A player
 * without a name is shown by email address.
 */
export async function signIn(
  page: Page,
  answer: (route: Route) => Promise<void>,
  name?: string,
): Promise<void> {
  await page.route('**/src/config.ts*', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace(
      'import.meta.env = {',
      'import.meta.env = {"VITE_SUPABASE_URL": "http://cloud.test", "VITE_SUPABASE_ANON_KEY": "key", ',
    )
    await route.fulfill({ response, body })
  })
  await page.route('http://cloud.test/**', answer)
  await page.addInitScript(
    (session) => localStorage.setItem('kids-rpg-auth', JSON.stringify(session)),
    sessionOf(name),
  )
}

export type CloudRow = Omit<CloudSaveRow, 'id' | 'user_id' | 'created_at' | 'save_data'> & {
  save_data: SaveGame
}

/** A save as the cloud holds it. */
export const rowOf = (slot: number, save: SaveGame): CloudRow => ({
  slot_number: slot,
  save_data: save,
  version: save.version,
  player_name: save.player.name,
  player_level: save.player.level,
  play_time: save.playTime,
  current_area_id: save.currentAreaId,
  updated_at: save.timestamp,
})

/**
 * Signs in to a stand-in cloud, which holds back its answers about some slots until released. It
 * refuses every write to the slots in `refused`, and every read of those in `unreadable`. Like the
 * service, it adds a save only to an empty slot, updates or deletes only the save that the request
 * names, and answers with the rows it changed.
 */
export async function signInToCloud(page: Page, heldSlots: number[] = []) {
  const cloud = new Map<number, CloudRow>()
  const refused = new Set<number>()
  const unreadable = new Set<number>()
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await signIn(page, async (route: Route) => {
    const request = route.request()
    const method = request.method()
    const row: CloudRow | null = ['POST', 'PATCH'].includes(method) ? request.postDataJSON() : null
    const query = new URL(request.url()).searchParams
    const slot = row?.slot_number ?? Number(query.get('slot_number')?.replace('eq.', ''))
    if (heldSlots.includes(slot)) await released
    if ((method !== 'GET' && refused.has(slot)) || (method === 'GET' && unreadable.has(slot))) {
      return route.fulfill({ status: 503, json: { message: 'Service unavailable' } })
    }
    const held = cloud.get(slot)
    if (method === 'GET') {
      // The service's own answer when a slot has no save
      return route.fulfill(held ? { json: held } : { status: 406, json: { code: 'PGRST116' } })
    }
    if (method === 'POST' && held) {
      return route.fulfill({ status: 409, json: { code: '23505' } })
    }
    const named = query.get('save_data->>timestamp')
    if (method !== 'POST' && (!held || (named && named !== `eq.${held.save_data.timestamp}`))) {
      return route.fulfill({ json: [] })
    }
    if (row) cloud.set(slot, row)
    else cloud.delete(slot)
    return route.fulfill({ json: [{ slot_number: slot }] })
  })
  return { cloud, refused, unreadable, release }
}

/** Every text and click area a scene is showing, in the game's own 1280 by 720 units. */
export async function sceneBoxes(page: Page, scene: string): Promise<Box[]> {
  return page.evaluate((scene) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leaves = (list: any[]): any[] =>
      list
        .filter(({ visible }) => visible)
        .flatMap((object) => (object.list ? leaves(object.list) : [object]))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return leaves((window as any).game.scene.getScene(scene).children.list)
      .filter(({ type }) => type === 'Text' || type === 'Rectangle')
      .map((object) => {
        const { left, right, top, bottom } = object.getBounds()
        return { text: object.text ?? 'click area', left, right, top, bottom }
      })
  }, scene)
}

// The menu's older pages keep their places on the old 1280 by 720 menu, shown scaled inside its frame
const { oldPage } = menuLayout(false)

/** A length on one of those pages, as it is shown on a wide screen. */
export const oldSize = (length: number): number => length * oldPage.scale
export const oldX = (x: number): number => oldPage.x + oldSize(x)
export const oldY = (y: number): number => oldPage.y + oldSize(y)
export const onOldPage = ({ left, right, top, bottom }: Area): Area => ({
  left: oldX(left),
  right: oldX(right),
  top: oldY(top),
  bottom: oldY(bottom),
})

export const menuBoxes = (page: Page): Promise<Box[]> => sceneBoxes(page, 'MenuScene')

export const clickMiddle = (page: Page, { left, right, top, bottom }: Area): Promise<void> =>
  clickDrawnCanvas(page, (left + right) / 2, (top + bottom) / 2)

/** Waits for the victory message, which a quick fight shows for only part of a second. */
export async function victoryMessage(page: Page): Promise<string> {
  const message = await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text: string = (window as any).game.scene.getScene('BattleScene').hud.messageText.text
    return text.includes(' Gained ') && text
  })
  return (await message.jsonValue()) as string
}

/** The button nearest to the right of a row's name. */
export function buttonOf(texts: Box[], name: string, button: string): Box {
  const row = texts.find(({ text }) => text === name)
  if (!row) throw new Error(`The list does not show ${name}`)
  const [nearest] = texts
    .filter(
      ({ text, left, top, bottom }) =>
        text === button && left > row.right && top < row.bottom && bottom > row.top,
    )
    .sort((a, b) => a.left - b.left)
  return nearest
}

export async function clickText(page: Page, label: string, scene = 'MenuScene'): Promise<void> {
  const target = (await sceneBoxes(page, scene)).find(({ text }) => text === label)
  if (!target) throw new Error(`${scene} does not show ${label}`)
  await clickMiddle(page, target)
}

/** Waits until a scene shows a text, and clicks it. */
export async function press(page: Page, label: string, scene: string): Promise<void> {
  await expect
    .poll(async () => (await sceneBoxes(page, scene)).map(({ text }) => text), { timeout: 0 })
    .toContain(label)
  await clickText(page, label, scene)
}

/** Waits until a press counts: a page takes none that could be the second of a double click. */
export async function waitOutDoubleClick(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    return performance.now() - game.input.activePointer.downTime > 1000
  })
}

/** Opens the title screen's Load page and waits until a press on it counts. */
export async function pressContinue(page: Page): Promise<void> {
  await press(page, 'Continue', 'TitleScene')
  await waitOutDoubleClick(page)
}

/**
 * Presses a place at times the test sets, by the page's clock. A busy computer spreads two real clicks
 * further apart than the presses of a double click, and a quick one brings two separate clicks as close.
 * The game draws nothing between presses given together.
 */
export async function pressAtTime(page: Page, place: Area, ...times: number[]): Promise<void> {
  // A button can be clicked only from the game's next step after it appears
  await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    return new Promise<void>((resolve) => game.events.once('poststep', () => resolve()))
  })
  // Apart from that wait: Chromium can lose the answer of a page function that awaits, with "Promise was
  // collected", when the press in it starts another scene
  await page.evaluate(
    ({ x, y, times }) => {
      const { game } = window as unknown as { game: Phaser.Game }
      const { left, top, width } = game.canvas.getBoundingClientRect()
      const at = { clientX: left + (x * width) / 1280, clientY: top + (y * width) / 1280 }
      for (const time of times) {
        for (const type of ['mousedown', 'mouseup']) {
          const event = new MouseEvent(type, { ...at, bubbles: true })
          game.canvas.dispatchEvent(Object.defineProperty(event, 'timeStamp', { value: time }))
        }
      }
    },
    { x: (place.left + place.right) / 2, y: (place.top + place.bottom) / 2, times },
  )
}

/** The stored save of each slot, or null for an empty one. */
export type Slots = (string | null)[]

const slotKeys = (user?: string): string[] =>
  [0, 1, 2].map((slot) => `kids-rpg:save-slot-${user ? `${user}-` : ''}${slot}`)

export const readSlots = (page: Page, user?: string): Promise<Slots> =>
  page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), slotKeys(user))

/** A save the game made. */
export const storedSave: string = JSON.parse(
  readFileSync('tests/e2e/fixtures/pre-roaming-save.json', 'utf8'),
)['kids-rpg:save-slot-0']

/** The same save under this player's name, made at this time. */
export function saveNamed(name: string, timestamp?: string): SaveGame {
  const save: SaveGame = JSON.parse(storedSave)
  return {
    ...save,
    timestamp: timestamp ?? save.timestamp,
    player: { ...save.player, name },
  }
}

/**
 * Puts saves with these names, and any changes, in three slots of each page opened from now on: those used
 * signed out, or those of a signed-in user.
 */
export async function storeSaves(
  page: Page,
  names: (string | null)[],
  changes: Partial<SaveGame> = {},
  user?: string,
): Promise<Slots> {
  const saves = names.map((name) => name && JSON.stringify({ ...saveNamed(name), ...changes }))
  await page.addInitScript(
    ({ saves, keys }) =>
      saves.forEach((save, slot) => save && localStorage.setItem(keys[slot], save)),
    { saves, keys: slotKeys(user) },
  )
  return saves
}

/** Waits for the next save and answers which slots changed. */
export async function slotsSavedSince(
  page: Page,
  before: Slots,
  user?: string,
): Promise<number[]> {
  const changed = await page.waitForFunction(
    ({ before, keys }) => {
      const slots = [1, 2, 3].filter(
        (slot) => localStorage.getItem(keys[slot - 1]) !== before[slot - 1],
      )
      return slots.length > 0 && slots
    },
    { before, keys: slotKeys(user) },
  )
  return (await changed.jsonValue()) as number[]
}

/** Sets the hero down beside a person in the village and talks to them. */
export async function talkTo(page: Page, npcId: string): Promise<void> {
  await page.evaluate((npcId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const { x, y } = world.npcs
      .find((npc: { getNpcId(): string }) => npc.getNpcId() === npcId)
      .getInteractionZone()
    // A fight with a passing monster would take the place of the talk.
    for (const monster of world.roamingMonsters) monster.destroy()
    world.roamingMonsters = []
    // Behind them, since below the Village Guide the sign is nearer and E would read that
    world.player.sprite.body.reset(x, y - 34)
  }, npcId)
  await page.keyboard.press('KeyE')
  await waitForScene(page, 'DialogScene')
}

/** Skips the rest of a text that is still being typed out. */
export async function readToTheEnd(page: Page): Promise<void> {
  const typing = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const dialog = (window as any).game.scene.getScene('DialogScene')
      return dialog.isTyping as boolean
    })
  if (await typing()) await page.keyboard.press('Space')
  await expect.poll(typing).toBe(false)
}

/** Reads what a person says to the end, then gives them one of the answers on show. */
export async function answer(page: Page, choice: string): Promise<void> {
  await readToTheEnd(page)
  const shown = () => sceneBoxes(page, 'DialogScene')
  await expect.poll(async () => (await shown()).map(({ text }) => text)).toContain(choice)
  await clickMiddle(page, (await shown()).find(({ text }) => text === choice)!)
}

/**
 * Pictures of these boxes, by their text, cut from one frame the game drew. A browser screenshot of
 * each takes several times as long, which ran a test out of time on a busy computer.
 */
export async function pictureBoxes(
  page: Page,
  boxes: ReadonlyArray<Box>,
): Promise<Record<string, string>> {
  return page.evaluate(
    (boxes) =>
      new Promise((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { renderer } = (window as any).game
        renderer.snapshot((frame: HTMLImageElement) => {
          const canvas = document.createElement('canvas')
          const pictures = boxes.map(({ text, left, right, top, bottom }) => {
            canvas.width = Math.ceil(right - left)
            canvas.height = Math.ceil(bottom - top)
            canvas.getContext('2d')!.drawImage(frame, -Math.floor(left), -Math.floor(top))
            return [text, canvas.toDataURL()]
          })
          resolve(Object.fromEntries(pictures))
        })
      }),
    boxes,
  )
}

export type Color = readonly [red: number, green: number, blue: number]

/** The colors of one frame the game drew. */
export async function readFrame(page: Page): Promise<(x: number, y: number) => Color> {
  const { frame } = await pictureBoxes(page, [
    { text: 'frame', left: 0, right: 1280, top: 0, bottom: 720 },
  ])
  const pixels = await sharp(Buffer.from(frame.split(',')[1], 'base64'))
    .removeAlpha()
    .raw()
    .toBuffer()
  return (x, y) => {
    const [red, green, blue] = pixels.subarray((y * 1280 + x) * 3)
    return [red, green, blue]
  }
}

/** The edges of everything in an area whose color passes. */
export function edgesOf(
  colorAt: (x: number, y: number) => Color,
  { left, right, top, bottom }: Area,
  passes: (color: Color) => boolean,
): Area {
  const found = Array.from({ length: (right - left) * (bottom - top) }, (_, i) => ({
    x: left + (i % (right - left)),
    y: top + Math.floor(i / (right - left)),
  })).filter(({ x, y }) => passes(colorAt(x, y)))
  const xs = found.map(({ x }) => x)
  const ys = found.map(({ y }) => y)
  return {
    left: Math.min(...xs),
    right: Math.max(...xs) + 1,
    top: Math.min(...ys),
    bottom: Math.max(...ys) + 1,
  }
}

/** How wide the filled part of a menu bar is, 0 when the bar is empty. */
export function filledWidth(
  colorAt: (x: number, y: number) => Color,
  { left, top, width, height }: { left: number; top: number; width: number; height: number },
): number {
  // Round corners can draw past the ends of the track.
  const around = { left: left - 4, right: left + width + 4, top: top - 2, bottom: top + height + 2 }
  // The track and any words on it have no color and the page behind it a faint blue, 24 apart.
  const filled = edgesOf(colorAt, around, (color) => Math.max(...color) - Math.min(...color) > 60)
  // With no color at all, the right edge comes out left of the left one.
  return Math.max(0, filled.right - filled.left)
}

/** How far the middle of one area is from the middle of another. */
export const offMiddle = (area: Area, around: Area): { across: number; down: number } => ({
  across: (area.left + area.right - around.left - around.right) / 2,
  down: (area.top + area.bottom - around.top - around.bottom) / 2,
})

/** WCAG relative luminance of an sRGB color. */
export const luminance = (color: readonly number[]): number => {
  const [r, g, b] = color.map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * WCAG contrast of the clearest pixel of a text with what is behind it, from 1 for none to 21 for
 * white on black. The picture is cut to the text's box, whose top left corner no letter reaches.
 */
export async function contrastIn(picture: Buffer): Promise<number> {
  const pixels = await sharp(picture).removeAlpha().raw().toBuffer()
  const lights = Array.from({ length: pixels.length / 3 }, (_, i) =>
    luminance([...pixels.subarray(i * 3, i * 3 + 3)]),
  )
  const [behind] = lights
  return Math.max(
    ...lights.map((light) => (Math.max(light, behind) + 0.05) / (Math.min(light, behind) + 0.05)),
  )
}

/** The contrast inside each box, read from one frame the game drew. */
export async function contrasts(page: Page, boxes: ReadonlyArray<Box>): Promise<number[]> {
  const pictures = await pictureBoxes(
    page,
    boxes.map((box, index) => ({ ...box, text: String(index) })),
  )
  return Promise.all(
    boxes.map((_, index) => contrastIn(Buffer.from(pictures[index].split(',')[1], 'base64'))),
  )
}

/** Checks that only this tab is lit, and that every tab's word, given by its box, is easy to read. */
export async function expectReadableTabs(
  page: Page,
  tabs: ReadonlyArray<Box>,
  lit: string,
): Promise<void> {
  // Each of these pictures starts on the panel above a tab and ends on the tab, above its word.
  const edges = tabs.map((tab) => ({ ...tab, top: tab.top - 12, bottom: tab.top - 2 }))
  const readings = await contrasts(page, [...tabs, ...edges])
  const steps = readings.slice(tabs.length)
  expect(tabs.filter((_, index) => steps[index] >= 3).map(({ text }) => text)).toEqual([lit])
  for (const [index, { text }] of tabs.entries()) {
    expect.soft(readings[index], `${text} with ${lit} lit`).toBeGreaterThanOrEqual(4.5)
  }
}

/** Every text in the open battle list, attacks, items or capsules, or nothing while it is closed. */
export async function battleListTexts(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const menu = (window as any).game.scene.getScene('BattleScene').hud.elements.abilityMenu
    const parts: Phaser.GameObjects.Text[] = menu?.list ?? []
    return parts
      .filter(({ type }) => type === 'Text')
      .map((part) => {
        const { left, right, top, bottom } = part.getBounds()
        return { text: part.text, left, right, top, bottom }
      })
  })
}

/** The click areas of the open list's rows. */
export async function battleListRows(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const menu = (window as any).game.scene.getScene('BattleScene').hud.elements.abilityMenu
    return (menu.list as Phaser.GameObjects.Rectangle[])
      .filter(({ type }) => type === 'Rectangle')
      .map((row, index) => {
        const { left, right, top, bottom } = row.getBounds()
        return { text: `row ${index + 1}`, left, right, top, bottom }
      })
  })
}

export async function clickBattleListText(page: Page, label: string): Promise<void> {
  const target = (await battleListTexts(page)).find(({ text }) => text === label)
  if (!target) throw new Error(`The battle list does not show ${label}`)
  await clickDrawnCanvas(page, (target.left + target.right) / 2, (target.top + target.bottom) / 2)
}

/** Checks that every text is fully on the 1280 by 720 screen, with none over another. */
export function expectAllReadable(texts: Box[]): void {
  for (const text of texts) {
    expect(text.left, `${text.text} left edge`).toBeGreaterThanOrEqual(0)
    expect(text.top, `${text.text} top edge`).toBeGreaterThanOrEqual(0)
    expect(text.right, `${text.text} right edge`).toBeLessThanOrEqual(1280)
    expect(text.bottom, `${text.text} bottom edge`).toBeLessThanOrEqual(720)
    expect(
      texts.filter((other) => other !== text && overlaps(text, other)),
      `${text.text} covers nothing else`,
    ).toEqual([])
  }
}

/** The attack, item or capsule the last click picked. Opening the list clears the one before. */
export async function pickedFromBattleList(page: Page): Promise<string> {
  const picked = await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game.scene.getScene('BattleScene').lastCommandAbilityId,
    undefined,
    { timeout: 10000 },
  )
  return (await picked.jsonValue()) as string
}
