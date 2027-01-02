import Phaser from 'phaser'
import type { MonsterInstance } from '../../models/types'
import { COLORS, DEPTH, FONTS, MAX_SQUAD_SIZE } from '../../config'
import { MAX_LEVEL } from '../../models/constants'
import { getGameState, setGameState } from '../../systems/GameStateManager'
import { getSpecies } from '../../systems/MonsterSystem'
import { getXpToNextLevel } from '../../systems/CharacterSystem'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import { getMonsterIconKey, getMonsterBattleKey } from '../../config/spriteMapping'
import {
  applyBondBonus,
  isSquadFull,
  moveToSquad,
  sendToRest,
  setMonsterNickname,
  setStorageMonsterNickname,
  swapWithStorage,
} from '../../systems/SquadSystem'
import { addButton, addWords, drawBar, toWholeUnits, FRAME_DATA, MENU_COLORS, MIN_WORD, type Area } from './menuParts'
import { ARROW_DATA, AROUND_DATA, FIRST_DATA } from './MenuKeys'
import type { Direction } from './nearestInDirection'

/** What the player has picked on the page, kept while it is drawn again. */
export interface SquadPicks {
  /** The squad monster whose card is open. */
  openId: string | null
  /** The resting monster waiting for a place in a full squad. */
  joinId: string | null
  /** The first resting monster on the shelf. */
  first: number
  /** What the last move did. */
  message: string | null
}

export const newSquadPicks = (): SquadPicks => ({ openId: null, joinId: null, first: 0, message: null })

const PAD = 15
const GAP = 12
const ARROW_WIDTH = 82
const SHELF_GAP = 10
const SOFT = '#c5cfe6'
const HEADING = '#9fd8ff'
const GOOD = '#b9f6c6'
const DARK = '#0a0a14'
const GLOW = 'squad-glow'
/** A finger that moves this far over the shelf is dragging it, not pressing a monster. */
const DRAG = 24
/** A resting monster's picture is never smaller than this. */
const LEAST_PICTURE = 64
/** A second press this soon and this near after one that changed the page is part of a double click. */
const DOUBLE_CLICK_MS = 500
const SAME_SPOT = 60

const ELEMENT_COLORS: Record<string, number> = {
  fire: 0xff8a80,
  water: 0x7cc4ff,
  earth: 0xd3a78f,
  wind: 0x8be58f,
  light: 0xffe082,
  dark: 0xc3a5ff,
  neutral: 0xd6d6d6,
}

const nameOf = (monster: MonsterInstance): string =>
  monster.nickname ?? getSpecies(monster.speciesId)?.name ?? 'Unknown'

const elementOf = (monster: MonsterInstance): string => getSpecies(monster.speciesId)?.element ?? 'neutral'

const healthColor = (share: number): number =>
  share > 0.5 ? COLORS.HP_GREEN : share > 0.2 ? COLORS.HP_YELLOW : COLORS.HP_RED

/** A soft round light behind a monster, made once and tinted with its element's color. */
function ensureGlow(scene: Phaser.Scene): void {
  if (scene.textures.exists(GLOW)) return
  const texture = scene.textures.createCanvas(GLOW, 128, 128)!
  const context = texture.getContext()
  const light = context.createRadialGradient(64, 76, 0, 64, 76, 60)
  light.addColorStop(0, 'rgba(255,255,255,0.4)')
  light.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = light
  context.fillRect(0, 0, 128, 128)
  texture.refresh()
}

/**
 * A gray copy of a picture, made once. Phaser's own gray effect moves what is drawn after it out of
 * its place.
 */
function grayed(scene: Phaser.Scene, key: string): string {
  const gray = `${key}-gray`
  if (!scene.textures.exists(gray)) {
    const source = scene.textures.get(key).getSourceImage() as HTMLImageElement
    const texture = scene.textures.createCanvas(gray, source.width, source.height)!
    const context = texture.getContext()
    context.drawImage(source, 0, 0)
    // Worked out here, since Safari leaves the canvas's own gray filter switched off
    const picture = context.getImageData(0, 0, source.width, source.height)
    const { data } = picture
    for (let i = 0; i < data.length; i += 4) {
      const light = 0.75 * (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])
      data.fill(light, i, i + 3)
    }
    context.putImageData(picture, 0, 0)
    texture.refresh()
  }
  return gray
}

export class SquadPanel {
  private scene: Phaser.Scene
  private area: Area
  private upright: boolean
  private picks: SquadPicks
  private container: Phaser.GameObjects.Container
  /** The resting shelf on the screen, for a finger dragged along it. */
  private shelf: Area | null = null
  private tileStep = 0
  /** The resting monster a finger is down on, which joins when it lifts without dragging. */
  private held: string | null = null
  /** The last press that changed what the page shows. */
  private changed = { time: -Infinity, x: 0, y: 0 }

  constructor(scene: Phaser.Scene, area: Area, upright: boolean, picks: SquadPicks) {
    this.scene = scene
    this.area = area
    this.upright = upright
    this.picks = picks
    ensureGlow(scene)
    this.container = scene.add.container(area.x + PAD, area.y + PAD).setDepth(DEPTH.OVERLAY + 2)
    this.container.setData(FRAME_DATA, true)
    scene.input.on('pointerup', this.onRelease, this)
    this.draw()
  }

  private draw(): void {
    this.container.removeAll(true)
    const { squad, monsterStorage } = getGameState(this.scene)
    const width = this.area.width - 2 * PAD
    const height = this.area.height - 2 * PAD
    const open = squad.find((m) => m.instanceId === this.picks.openId) ?? null
    const joining = monsterStorage.find((m) => m.instanceId === this.picks.joinId) ?? null
    this.picks.openId = open?.instanceId ?? null
    this.picks.joinId = joining?.instanceId ?? null

    // The lower part takes the room its words need, and the cards above it get the rest
    const lower = this.drawLower(monsterStorage, joining, width)
    const cardsHeight = height - GAP - lower.height
    lower.part.setPosition(0, height - lower.height)
    if (this.shelf) this.shelf = { ...this.shelf, y: this.container.y + height - this.shelf.height }

    if (open) this.drawOpenCard(open, { x: 0, y: 0, width, height: cardsHeight }, squad.length > 1)
    else this.drawCards(squad, monsterStorage.length, joining !== null, width, cardsHeight)
    // Added after the cards, so the keyboard's ring starts on the squad
    this.container.add(lower.part)
    toWholeUnits(this.container)
  }

  // ── The squad's cards ──

  private drawCards(
    squad: ReadonlyArray<MonsterInstance>,
    resting: number,
    swapping: boolean,
    width: number,
    height: number,
  ): void {
    if (squad.length === 0 && resting === 0) {
      const words = addWords(this.scene, width / 2, height / 2, 'Catch a monster to start your squad.', 28, {
        color: SOFT,
        align: 'center',
        wordWrap: { width: width - 40 },
      })
      this.container.add(words.setOrigin(0.5))
      return
    }

    const across = this.upright ? 2 : MAX_SQUAD_SIZE
    const down = MAX_SQUAD_SIZE / across
    const cardWidth = (width - (across - 1) * GAP) / across
    const cardHeight = (height - (down - 1) * GAP) / down
    const place = (index: number): Area => ({
      x: (index % across) * (cardWidth + GAP),
      y: Math.floor(index / across) * (cardHeight + GAP),
      width: cardWidth,
      height: cardHeight,
    })
    squad.forEach((monster, index) => this.drawCard(monster, place(index), swapping, index === 0))

    if (squad.length < MAX_SQUAD_SIZE) {
      const { x, y } = place(squad.length)
      const words = resting ? 'Room for one more.\nPress a resting monster.' : 'Room for one more.'
      const hint = addWords(this.scene, x + cardWidth / 2, y + cardHeight / 2, words, 24, {
        color: SOFT,
        align: 'center',
        wordWrap: { width: cardWidth - 16 },
      })
      this.container.add(hint.setOrigin(0.5))
    }
  }

  private drawCard(monster: MonsterInstance, area: Area, swapping: boolean, first: boolean): void {
    const { width, height } = area
    const stats = applyBondBonus(monster)
    const share = stats.maxHp > 0 ? stats.currentHp / stats.maxHp : 0

    const barTop = height - 36
    const amount = addWords(this.scene, width - 10, barTop + 13, `${stats.currentHp}/${stats.maxHp}`, 24)
    amount.setOrigin(1, 0.5)
    const bar = this.scene.add.graphics()
    drawBar(bar, { x: 10, y: barTop, width: width - 30 - amount.width, height: 26 }, share, healthColor(share))
    const name = addWords(this.scene, width / 2, barTop - 6, nameOf(monster), 24, {
      align: 'center',
      wordWrap: { width: width - 16 },
    }).setOrigin(0.5, 1)

    const room = barTop - 6 - name.height - 6
    const glow = this.scene.add.image(width / 2, 3 + room / 2, GLOW)
    glow.setDisplaySize(width - 6, room).setTint(ELEMENT_COLORS[elementOf(monster)])
    const size = Math.min(this.upright ? 190 : 168, room - 12, width - 24)
    const picture = this.picture(monster, width / 2, 3 + room / 2 + 8, size)

    const chip = this.elementChip(elementOf(monster), 11, 11)
    const level = addWords(this.scene, width - 20, 28, `Lv ${monster.level}`, 24, { color: '#ffd54f' })
    level.setOrigin(1, 0.5)
    const levelBack = this.scene.add.graphics()
    levelBack.fillStyle(MENU_COLORS.TRACK, 1)
    levelBack.fillRoundedRect(width - 29 - level.width, 11, level.width + 18, 34, 9)

    const content = [glow, picture, ...chip.parts, levelBack, level, name, bar, amount]
    if (swapping) content.push(this.dashes(width, height))
    const { button, press } = addButton(
      this.scene,
      area,
      { fill: MENU_COLORS.TILE, edge: MENU_COLORS.TILE_BORDER },
      this.once(() => (swapping ? this.swap(monster) : this.open(monster))),
      content,
    )
    // With a monster waiting to join, the ring goes to the cards
    if (swapping && first) press.setData(FIRST_DATA, 'swap')
    this.container.add(button)
  }

  /** A gold broken edge, on the cards that can make room. */
  private dashes(width: number, height: number): Phaser.GameObjects.Graphics {
    const edge = this.scene.add.graphics()
    edge.lineStyle(5, 0xffd54f, 1)
    const line = (x: number, y: number, dx: number, dy: number, length: number): void => {
      for (let at = 0; at < length; at += 24) {
        const end = Math.min(at + 14, length)
        edge.lineBetween(x + dx * at, y + dy * at, x + dx * end, y + dy * end)
      }
    }
    line(12, 2.5, 1, 0, width - 24)
    line(12, height - 2.5, 1, 0, width - 24)
    line(2.5, 12, 0, 1, height - 24)
    line(width - 2.5, 12, 0, 1, height - 24)
    return edge
  }

  /** The monster's own picture, gray while it has no health left. */
  private picture(monster: MonsterInstance, x: number, y: number, size: number): Phaser.GameObjects.Image {
    const battle = getMonsterBattleKey(monster.speciesId)
    const key = battle && this.scene.textures.exists(battle) ? battle : getMonsterIconKey(monster.speciesId)
    const picture = this.scene.add.image(x, y, monster.stats.currentHp > 0 ? key : grayed(this.scene, key))
    picture.setScale(size / Math.max(picture.width, picture.height))
    return picture
  }

  /** The element's word on its color, with its left and top edge at the given place. */
  private elementChip(element: string, x: number, y: number) {
    const word = element.charAt(0).toUpperCase() + element.slice(1)
    const text = addWords(this.scene, 0, y + 17, word, MIN_WORD, { color: DARK }).setOrigin(0, 0.5)
    const width = text.width + 20
    const back = this.scene.add.graphics()
    back.fillStyle(ELEMENT_COLORS[element], 1)
    back.fillRoundedRect(x, y, width, 34, 9)
    text.setX(x + 10)
    return { parts: [back, text], width }
  }

  // ── The open card ──

  private drawOpenCard(monster: MonsterInstance, area: Area, canRest: boolean): void {
    const { width, height } = area
    const back = this.scene.add.graphics()
    back.fillStyle(MENU_COLORS.TILE, 1)
    back.fillRoundedRect(0, 0, width, height, 14)
    back.lineStyle(3, 0xffd54f, 1)
    back.strokeRoundedRect(1.5, 1.5, width - 3, height - 3, 12)
    this.container.add(back)

    // The picture, name, element and level
    const leftWidth = this.upright ? 310 : 260
    const middle = 16 + leftWidth / 2
    const name = addWords(this.scene, middle, 0, nameOf(monster), 31, {
      fontFamily: FONTS.HEADING,
      align: 'center',
      wordWrap: { width: leftWidth },
    }).setOrigin(0.5, 0)
    const size = Math.min(this.upright ? 156 : 220, height - 32 - name.height - 46)
    const top = this.upright ? 12 : Math.max(8, (height - size - name.height - 46) / 2)
    name.setY(top + size + 4)
    const levelTop = name.y + name.height + 6
    const level = addWords(this.scene, 0, levelTop + 17, `Level ${monster.level}`, 24, { fontStyle: 'normal' })
    level.setOrigin(0, 0.5)
    const chip = this.elementChip(elementOf(monster), 0, levelTop)
    const rowLeft = middle - (chip.width + 10 + level.width) / 2
    for (const part of chip.parts) part.x += rowLeft
    level.setX(rowLeft + chip.width + 10)
    this.container.add([this.picture(monster, middle, top + size / 2, size), name, ...chip.parts, level])

    const rightX = this.upright ? leftWidth + 32 : width - 332
    const rightWidth = width - 16 - rightX
    const buttonTop = height - 16 - 82
    // Down to the stats held upright, and to the upper buttons held wide
    const attacksEnd = this.upright ? levelTop + 40 : buttonTop - 82 - 8
    this.drawAttacks(monster, rightX, rightWidth, attacksEnd)

    const close = this.once(() => this.closeCard())
    // Pressing Nickname again and again is meant, so it changes nothing a later press is held against
    const nickname = this.once(() => this.toggleNickname(monster), false)
    const rest = this.once(() => this.rest(monster))
    if (this.upright) {
      const statsTop = levelTop + 40
      this.drawStats(monster, { x: 16, y: statsTop, width: width - 32, height: buttonTop - 6 - statsTop })
      if (canRest) this.quietButton('Send to rest', { x: 16, y: buttonTop, width: 200, height: 82 }, rest)
      this.quietButton('Nickname', { x: 226, y: buttonTop, width: 190, height: 82 }, nickname)
      this.backButton({ x: 426, y: buttonTop, width: width - 442, height: 82 }, close)
    } else {
      const statsX = leftWidth + 32
      this.drawStats(monster, { x: statsX, y: 12, width: rightX - statsX - 14, height: height - 24 })
      const above = buttonTop - 82 - 8
      const restWidth = 180
      if (canRest) this.quietButton('Send to rest', { x: rightX, y: above, width: restWidth, height: 82 }, rest)
      this.quietButton(
        'Nickname',
        { x: rightX + restWidth + 8, y: above, width: rightWidth - restWidth - 8, height: 82 },
        nickname,
      )
      this.backButton({ x: rightX, y: buttonTop, width: rightWidth, height: 82 }, close)
    }
  }

  private drawAttacks(monster: MonsterInstance, x: number, width: number, bottom: number): void {
    const heading = addWords(this.scene, x, 14, 'Attacks', 24, { fontFamily: FONTS.HEADING, color: HEADING })
    this.container.add(heading)
    const attacks = monster.learnedAbilities.map(({ name }) => name)
    // Up to three stand one under the other where there is room; otherwise they run on
    let words = addWords(this.scene, x, 48, attacks.join('\n'), 24, { wordWrap: { width }, lineSpacing: 4 })
    if (attacks.length > 3 || words.y + words.height > bottom) {
      words.destroy()
      words = addWords(this.scene, x, 48, attacks.join(', '), MIN_WORD, { wordWrap: { width } })
    }
    this.container.add(words)
  }

  private drawStats(monster: MonsterInstance, area: Area): void {
    const stats = applyBondBonus(monster)
    const top = monster.level >= MAX_LEVEL
    const toNext = getXpToNextLevel(monster.level) || 1
    // Bars of the fighting numbers share one scale, which grows past 60 with a strong monster
    const scale = Math.max(60, stats.attack, stats.defense, stats.magicAttack, stats.magicDefense, stats.speed)
    const health = stats.maxHp > 0 ? stats.currentHp / stats.maxHp : 0
    const number = (label: string, value: number) => [label, value / scale, 0xffd54f, `${value}`] as const
    const rows = [
      ['HP', health, healthColor(health), `${stats.currentHp}/${stats.maxHp}`],
      ['MP', stats.maxMp > 0 ? stats.currentMp / stats.maxMp : 0, COLORS.MP_BLUE, `${stats.currentMp}/${stats.maxMp}`],
      number('Attack', stats.attack),
      number('Defense', stats.defense),
      number('Magic attack', stats.magicAttack),
      number('Magic defense', stats.magicDefense),
      number('Speed', stats.speed),
      ['Friendship', monster.bondLevel / 100, 0xf48fb1, `${monster.bondLevel}`],
      [
        top ? 'Top level' : `To level ${monster.level + 1}`,
        top ? 1 : monster.experience / toNext,
        0x9f7bff,
        top ? '' : `${monster.experience}/${toNext}`,
      ],
    ] as const

    const step = Math.min(29, Math.floor(area.height / rows.length))
    const size = step < 29 ? MIN_WORD : 24
    const first = area.y + (area.height - step * rows.length) / 2 + step / 2
    const values = rows.map(([, , , value], i) =>
      addWords(this.scene, area.x + area.width, first + i * step, value, size).setOrigin(1, 0.5),
    )
    const barX = area.x + 172
    const barWidth = area.width - 172 - Math.max(44, ...values.map((value) => value.width)) - 10
    const bars = this.scene.add.graphics()
    rows.forEach(([label, share, color], i) => {
      const y = first + i * step
      this.container.add(addWords(this.scene, area.x, y, label, size, { fontStyle: 'normal' }).setOrigin(0, 0.5))
      drawBar(bars, { x: barX, y: y - 9, width: barWidth, height: 18 }, share, color)
    })
    this.container.add([bars, ...values])
  }

  private quietButton(label: string, area: Area, onPress: () => void): void {
    const words = addWords(this.scene, area.width / 2, area.height / 2, label, 24).setOrigin(0.5)
    const look = { fill: MENU_COLORS.TILE, edge: MENU_COLORS.QUIET }
    this.container.add(addButton(this.scene, area, look, onPress, [words]).button)
  }

  private backButton(area: Area, onPress: () => void): void {
    const words = addWords(this.scene, area.width / 2, area.height / 2, 'Back', 31, {
      fontFamily: FONTS.HEADING,
    }).setOrigin(0.5)
    const { button, press } = addButton(this.scene, area, { fill: 0x2e9e46, edge: 0x8ef0a0 }, onPress, [words])
    // The ring comes here as a card opens, and goes back to the card as it closes
    press.setData(FIRST_DATA, 'card')
    this.container.add(button)
  }

  // ── Resting monsters ──

  private drawLower(
    resting: ReadonlyArray<MonsterInstance>,
    joining: MonsterInstance | null,
    width: number,
  ): { part: Phaser.GameObjects.Container; height: number } {
    this.shelf = null
    const part = this.scene.add.container(0, 0)
    const line = this.scene.add.graphics()
    line.fillStyle(MENU_COLORS.BORDER, 1)
    line.fillRect(0, 0, width, 3)
    const title = addWords(this.scene, 0, 10, joining ? 'Swap' : 'Resting', 24, {
      fontFamily: FONTS.HEADING,
      color: HEADING,
    })
    part.add([line, title])
    let headingHeight = title.height
    if (!joining && this.picks.message) {
      const x = title.width + 20
      const message = addWords(this.scene, x, 11, this.picks.message, MIN_WORD, {
        color: GOOD,
        wordWrap: { width: width - x },
      })
      part.add(message)
      headingHeight = Math.max(headingHeight, message.height)
    }
    const top = 10 + headingHeight + 8
    // Tall enough for the longest resting name under its picture, so the shelf keeps its height as it moves
    const shelfHeight = Math.max(this.upright ? 160 : 152, this.tallestName(resting) + 16 + LEAST_PICTURE)

    if (joining) {
      return { part, height: top + this.drawJoinBar(part, joining, top, width, shelfHeight) }
    }
    if (resting.length === 0) {
      const none = addWords(this.scene, width / 2, top + shelfHeight / 2, 'No monsters are resting.', 24, {
        color: SOFT,
      })
      part.add(none.setOrigin(0.5))
    } else {
      this.drawShelf(part, resting, { x: 0, y: top, width, height: shelfHeight })
    }
    return { part, height: top + shelfHeight }
  }

  /** Who is waiting to join, and how to choose the monster that rests. Returns its height. */
  private drawJoinBar(
    part: Phaser.GameObjects.Container,
    monster: MonsterInstance,
    top: number,
    width: number,
    leastHeight: number,
  ): number {
    const stats = applyBondBonus(monster)
    const textX = 162
    const buttonWidth = this.upright ? 160 : 186
    const wordWrap = { width: width - textX - buttonWidth - 32 }
    const texts = [
      addWords(this.scene, textX, 0, nameOf(monster), 31, { fontFamily: FONTS.HEADING, wordWrap }),
      addWords(this.scene, textX, 0, `Level ${monster.level}, attack ${stats.attack}, speed ${stats.speed}`, 24, {
        fontStyle: 'normal',
        color: SOFT,
        wordWrap,
      }),
      addWords(this.scene, textX, 0, 'Press the card that should rest.', 24, { color: GOOD, wordWrap }),
    ]
    const textHeight = texts.reduce((sum, text) => sum + text.height, 0)
    const height = Math.max(leastHeight, textHeight + 16)

    const back = this.scene.add.graphics()
    back.fillStyle(MENU_COLORS.TILE, 1)
    back.fillRoundedRect(0, top, width, height, 16)
    back.lineStyle(3, 0xffd54f, 1)
    back.strokeRoundedRect(1.5, top + 1.5, width - 3, height - 3, 14)
    part.add([back, this.picture(monster, 78, top + height / 2, 124)])
    let y = top + (height - textHeight) / 2
    for (const text of texts) {
      part.add(text.setY(y))
      y += text.height
    }

    const words = addWords(this.scene, buttonWidth / 2, 41, 'Never mind', 24).setOrigin(0.5)
    part.add(
      addButton(
        this.scene,
        { x: width - buttonWidth - 16, y: top + (height - 82) / 2, width: buttonWidth, height: 82 },
        { fill: MENU_COLORS.TILE, edge: MENU_COLORS.QUIET },
        this.once(() => this.cancelSwap()),
        [words],
      ).button,
    )
    return height
  }

  private tallestName(monsters: ReadonlyArray<MonsterInstance>): number {
    const names = [...new Set(monsters.map(nameOf))]
    const words = addWords(this.scene, 0, 0, '', MIN_WORD, { wordWrap: { width: this.tileWidth() - 8 } })
    const height = Math.max(0, ...names.map((name) => words.setText(name).height))
    words.destroy()
    return height
  }

  private visibleTiles(): number {
    return this.upright ? 3 : 5
  }

  private tileWidth(): number {
    const inner = this.area.width - 2 * PAD - 2 * (ARROW_WIDTH + SHELF_GAP)
    return (inner - (this.visibleTiles() - 1) * SHELF_GAP) / this.visibleTiles()
  }

  private drawShelf(part: Phaser.GameObjects.Container, resting: ReadonlyArray<MonsterInstance>, area: Area): void {
    const visible = this.visibleTiles()
    const inner = area.width - 2 * (ARROW_WIDTH + SHELF_GAP)
    const tileWidth = this.tileWidth()
    this.tileStep = tileWidth + SHELF_GAP
    const last = Math.max(0, resting.length - visible)
    this.picks.first = Phaser.Math.Clamp(this.picks.first, 0, last)
    // Its place down the screen is set once the height above it is known
    this.shelf = {
      x: this.container.x + ARROW_WIDTH + SHELF_GAP,
      y: 0,
      width: inner,
      height: area.height,
    }

    resting.slice(this.picks.first, this.picks.first + visible).forEach((monster, index) => {
      const x = ARROW_WIDTH + SHELF_GAP + index * this.tileStep
      part.add(this.restingTile(monster, index, { x, y: area.y, width: tileWidth, height: area.height }))
    })

    const arrows: ReadonlyArray<readonly ['◀' | '▶', -1 | 1, number]> = [
      ['◀', -1, 0],
      ['▶', 1, area.width - ARROW_WIDTH],
    ]
    for (const [label, way, x] of arrows) {
      const canMove = way < 0 ? this.picks.first > 0 : this.picks.first < last
      const words = addWords(this.scene, ARROW_WIDTH / 2, area.height / 2, label, 40).setOrigin(0.5)
      const { button, press } = addButton(
        this.scene,
        { x, y: area.y, width: ARROW_WIDTH, height: area.height },
        { fill: MENU_COLORS.PANEL, edge: MENU_COLORS.QUIET },
        () => this.scroll(way * (visible - 1)),
        [words],
      )
      press.setData(AROUND_DATA, true)
      part.add(button.setAlpha(canMove ? 1 : 0.35))
    }
  }

  private restingTile(monster: MonsterInstance, index: number, area: Area): Phaser.GameObjects.Container {
    const name = addWords(this.scene, area.width / 2, area.height - 8, nameOf(monster), MIN_WORD, {
      align: 'center',
      wordWrap: { width: area.width - 8 },
    }).setOrigin(0.5, 1)
    const room = area.height - 16 - name.height
    const picture = this.picture(monster, area.width / 2, 8 + room / 2, Math.min(80, room))
    const { button, press } = addButton(
      this.scene,
      area,
      { fill: MENU_COLORS.TILE, edge: MENU_COLORS.TILE_BORDER },
      () => {},
      [picture, name],
    )
    // A finger joins the monster as it lifts, so that a drag along the shelf moves nobody
    press.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.isDown) this.held = monster.instanceId
      else this.join(monster.instanceId)
    })
    press.setData(ARROW_DATA, (direction: Direction): boolean => {
      if (direction === 'right' && index === this.visibleTiles() - 1) return this.scroll(1)
      if (direction === 'left' && index === 0) return this.scroll(-1)
      return false
    })
    return button
  }

  private onRelease(pointer: Phaser.Input.Pointer): void {
    const held = this.held
    this.held = null
    const { shelf } = this
    if (!shelf) return
    const { downX, downY, upX, upY } = pointer
    const inside = downX >= shelf.x && downX <= shelf.x + shelf.width && downY >= shelf.y && downY <= shelf.y + shelf.height
    if (!inside) return
    if (Math.hypot(upX - downX, upY - downY) < DRAG) {
      if (held && !this.isSecondPress(pointer)) {
        this.mark(pointer)
        this.join(held)
      }
    } else {
      this.scroll(Math.round((downX - upX) / this.tileStep))
    }
  }

  private scroll(tiles: number): boolean {
    const last = Math.max(0, getGameState(this.scene).monsterStorage.length - this.visibleTiles())
    const first = Phaser.Math.Clamp(this.picks.first + tiles, 0, last)
    if (first === this.picks.first) return false
    this.picks.first = first
    this.draw()
    return true
  }

  // ── Double clicks ──

  /**
   * A press that the second half of a double click cannot reach, since the first half may have put
   * this button under the pointer. The keyboard's presses are never part of one.
   */
  private once(action: () => void, changesPage = true): () => void {
    return () => {
      const pointer = this.scene.input.activePointer
      if (pointer.isDown) {
        if (this.isSecondPress(pointer)) return
        if (changesPage) this.mark(pointer)
      }
      action()
    }
  }

  private isSecondPress({ downTime, downX, downY }: Phaser.Input.Pointer): boolean {
    const { time, x, y } = this.changed
    return downTime - time < DOUBLE_CLICK_MS && Math.hypot(downX - x, downY - y) < SAME_SPOT
  }

  private mark({ downTime, downX, downY }: Phaser.Input.Pointer): void {
    this.changed = { time: downTime, x: downX, y: downY }
  }

  // ── Moves ──

  private open(monster: MonsterInstance): void {
    playSfx(SFX_KEYS.MENU_SELECT)
    Object.assign(this.picks, { openId: monster.instanceId, message: null })
    this.draw()
  }

  private closeCard(): void {
    playSfx(SFX_KEYS.MENU_SELECT)
    this.picks.openId = null
    this.draw()
  }

  private cancelSwap(): void {
    playSfx(SFX_KEYS.MENU_SELECT)
    this.picks.joinId = null
    this.draw()
  }

  /** A squad with room takes the monster at once. A full one asks who should rest. */
  private join(instanceId: string): void {
    const state = getGameState(this.scene)
    const monster = state.monsterStorage.find((m) => m.instanceId === instanceId)
    if (!monster) return

    this.picks.openId = null
    if (isSquadFull(state.squad)) {
      playSfx(SFX_KEYS.MENU_SELECT)
      Object.assign(this.picks, { joinId: instanceId, message: null })
    } else {
      this.move(moveToSquad(state.squad, state.monsterStorage, instanceId), `${nameOf(monster)} joined your squad.`)
    }
    this.draw()
  }

  private swap(leaving: MonsterInstance): void {
    const state = getGameState(this.scene)
    const joining = state.monsterStorage.find((m) => m.instanceId === this.picks.joinId)
    if (!joining) return

    this.picks.joinId = null
    this.move(
      swapWithStorage(state.squad, state.monsterStorage, leaving.instanceId, joining.instanceId),
      `${nameOf(joining)} is in. ${nameOf(leaving)} is resting.`,
    )
    this.draw()
  }

  private rest(monster: MonsterInstance): void {
    const state = getGameState(this.scene)
    this.picks.openId = null
    // The shelf goes to its start, where the monster now rests
    this.picks.first = 0
    this.move(sendToRest(state.squad, state.monsterStorage, monster.instanceId), `${nameOf(monster)} is resting.`)
    this.draw()
  }

  private move(
    moved: { squad: ReadonlyArray<MonsterInstance>; storage: ReadonlyArray<MonsterInstance> } | null,
    message: string,
  ): void {
    if (!moved) return
    playSfx(SFX_KEYS.MENU_CONFIRM)
    setGameState(this.scene, { ...getGameState(this.scene), squad: moved.squad, monsterStorage: moved.storage })
    this.picks.message = message
  }

  private toggleNickname(monster: MonsterInstance): void {
    // There is no way to type a name yet: the button gives one and takes it back
    const nickname = monster.nickname ? null : 'Fluffy'
    const state = getGameState(this.scene)
    playSfx(SFX_KEYS.MENU_SELECT)
    setGameState(this.scene, {
      ...state,
      squad: setMonsterNickname(state.squad, monster.instanceId, nickname),
      monsterStorage: setStorageMonsterNickname(state.monsterStorage, monster.instanceId, nickname),
    })
    this.draw()
  }

  /** Goes back one step, if there is one to go back. */
  back(): boolean {
    if (this.picks.joinId) this.cancelSwap()
    else if (this.picks.openId) this.closeCard()
    else return false
    return true
  }

  destroy(): void {
    this.scene.input.off('pointerup', this.onRelease, this)
    this.container.destroy()
  }
}
