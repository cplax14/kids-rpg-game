import Phaser from 'phaser'
import { GAME_WIDTH, GAME_HEIGHT, SCENE_KEYS } from './config'
import { drawWholeLetters } from './utils/wholeLetters'
import { startAnalytics } from './analytics'

// Import test exports for E2E testing (only in dev mode)
import './test-exports'
import { BootScene } from './scenes/BootScene'
import { PreloaderScene } from './scenes/PreloaderScene'
import { TitleScene } from './scenes/TitleScene'
import { WorldScene } from './scenes/WorldScene'
import { BattleScene } from './scenes/BattleScene'
import { MenuScene } from './scenes/MenuScene'
import { DialogScene } from './scenes/DialogScene'
import { ShopScene } from './scenes/ShopScene'
import { EvolutionScene } from './scenes/EvolutionScene'
import { DefeatRecoveryScene } from './scenes/DefeatRecoveryScene'

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-container',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  pixelArt: true,
  callbacks: { preBoot: drawWholeLetters },
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { x: 0, y: 0 },
      debug: false,
    },
  },
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [BootScene, PreloaderScene, TitleScene, WorldScene, BattleScene, MenuScene, DialogScene, ShopScene, EvolutionScene, DefeatRecoveryScene],
}

const game = new Phaser.Game(config)
startAnalytics(game)

// When a phone turns, Phaser fits the game to the screen's old size and only then measures the new
// one. If no frame came in between, it finds nothing left to fit, so the game stays the wrong size.
game.scale.on(Phaser.Scale.Events.ORIENTATION_CHANGE, () => game.scale.refresh())

// Expose game to window for debugging
;(window as unknown as { game: Phaser.Game }).game = game

export default game
