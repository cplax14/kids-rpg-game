import Phaser from 'phaser'
import { COLORS } from '../../config'
import { MAX_LEVEL } from '../../models/constants'
import { getEffectiveStats } from '../../systems/CharacterSystem'
import { getGameState } from '../../systems/GameStateManager'
import { addButton, addIcon, addWords, drawBox, MENU_COLORS, type Area } from './menuParts'
import { AROUND_DATA } from './MenuKeys'

const XP_COLOR = 0x9f7bff

const hpColor = (share: number): number =>
  share < 0.3 ? COLORS.HP_RED : share < 0.6 ? COLORS.HP_YELLOW : COLORS.HP_GREEN

/** Who the player is and what they have, with the button that closes the menu. */
export function createMenuHeader(
  scene: Phaser.Scene,
  area: Area,
  upright: boolean,
  onClose: () => void,
): Phaser.GameObjects.Container {
  const { player } = getGameState(scene)
  // What a fight gives the hero, worn gear and all
  const stats = getEffectiveStats(player)
  const header = scene.add.container(area.x, area.y)

  const back = scene.add.graphics()
  drawBox(back, { x: 0, y: 0, width: area.width, height: area.height }, MENU_COLORS.PANEL, MENU_COLORS.BORDER, 3, 18)
  header.add(back)

  const face = scene.add.image(upright ? 56 : 58, upright ? 50 : 48, 'hero-battle').setDisplaySize(84, 84)
  const nameX = upright ? 106 : 112
  const name = addWords(scene, nameX, upright ? 22 : 18, player.name, 24)
  // An imported save can bring any name. One too long for the room before the bars is cut short
  const nameRoom = (upright ? 204 : 213) - nameX - 8
  for (let kept = player.name.length - 1; name.width > nameRoom && kept > 0; kept--) {
    name.setText(`${player.name.slice(0, kept)}…`)
  }
  const level = addWords(scene, nameX, upright ? 52 : 50, `Level ${player.level}`, 24, { color: '#ffd54f' })
  header.add([face, name, level])

  const bar = (x: number, y: number, width: number, value: number, max: number, color: number): void => {
    const track = scene.add.graphics()
    track.fillStyle(MENU_COLORS.TRACK, 1)
    track.fillRoundedRect(x, y, width, 26, 13)
    const share = Math.min(Math.max(value / max, 0), 1)
    // Too narrow a fill cannot hold its round ends, so a little left still shows as a little
    if (share > 0) {
      track.fillStyle(color, 1)
      track.fillRoundedRect(x, y, Math.max(width * share, 26), 26, 13)
    }
    header.add(track)
  }
  const meter = (label: string, x: number, y: number, width: number, value: number, max: number, color: number): void => {
    header.add(addWords(scene, x, y + 13, label, 24).setOrigin(0, 0.5))
    bar(x + 50, y, width, value, max, color)
    header.add(addWords(scene, x + 62 + width, y + 13, `${value}/${max}`, 24).setOrigin(0, 0.5))
  }
  const xp = (x: number, y: number, width: number): void => {
    const top = player.level >= MAX_LEVEL
    header.add(addWords(scene, x, y, top ? 'Top level' : `To level ${player.level + 1}`, 24))
    bar(x, y + 34, width, top ? 1 : player.experience, top ? 1 : player.experienceToNextLevel, XP_COLOR)
  }
  const amount = (x: number, y: number, icon: 'coin' | 'stardust', value: number, color: string): void => {
    header.add([
      addIcon(scene, x, y, icon, 32),
      addWords(scene, x + 22, y, `${value}`, 24, { color }).setOrigin(0, 0.5),
    ])
  }

  const hp = stats.currentHp
  if (upright) {
    xp(204, 18, 330)
    meter('HP', 16, 102, 356, hp, stats.maxHp, hpColor(hp / stats.maxHp))
    meter('MP', 16, 142, 356, stats.currentMp, stats.maxMp, COLORS.MP_BLUE)
    amount(574, 115, 'coin', player.gold, '#ffffff')
    amount(574, 155, 'stardust', player.stardust, '#ffffff')
  } else {
    meter('HP', 213, 17, 280, hp, stats.maxHp, hpColor(hp / stats.maxHp))
    meter('MP', 213, 53, 280, stats.currentMp, stats.maxMp, COLORS.MP_BLUE)
    xp(660, 16, 170)
    amount(866, 30, 'coin', player.gold, '#ffffff')
    amount(866, 66, 'stardust', player.stardust, '#ffffff')
  }

  const close = { x: area.width - 132 - 7, y: 7, width: 132, height: 82 }
  const { button, press } = addButton(
    scene,
    close,
    { fill: MENU_COLORS.PANEL, edge: MENU_COLORS.QUIET },
    onClose,
    [addWords(scene, 66, 41, 'Close', 24).setOrigin(0.5)],
  )
  press.setData(AROUND_DATA, true)
  header.add(button)

  return header
}
