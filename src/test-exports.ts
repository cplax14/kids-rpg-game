/**
 * Exports for E2E testing
 * This file exposes game systems to the window object for Playwright tests
 * Only included in development builds
 */

import * as MonsterSystem from './systems/MonsterSystem'
import * as EvolutionSystem from './systems/EvolutionSystem'
import * as CharacterSystem from './systems/CharacterSystem'
import * as WorldSystem from './systems/WorldSystem'
import * as TraitSystem from './systems/TraitSystem'
import * as CombatSystem from './systems/CombatSystem'
import * as TargetingSystem from './systems/TargetingSystem'
import * as MonsterGearSystem from './systems/MonsterGearSystem'
import * as WaveChallengeSystem from './systems/WaveChallengeSystem'
import * as BountySystem from './systems/BountySystem'
import * as SquadSystem from './systems/SquadSystem'
import * as RecoverySystem from './systems/RecoverySystem'
import * as GuidanceSystem from './systems/GuidanceSystem'
import * as SaveSystem from './systems/SaveSystem'
import * as GameStateManager from './systems/GameStateManager'
import * as TutorialSystem from './systems/TutorialSystem'
import * as Storage from './utils/storage'
import * as Constants from './models/constants'

// Type declaration for global test exports
declare global {
  interface Window {
    __TEST_EXPORTS__?: {
      MonsterSystem: typeof MonsterSystem
      EvolutionSystem: typeof EvolutionSystem
      CharacterSystem: typeof CharacterSystem
      WorldSystem: typeof WorldSystem
      TraitSystem: typeof TraitSystem
      CombatSystem: typeof CombatSystem
      TargetingSystem: typeof TargetingSystem
      MonsterGearSystem: typeof MonsterGearSystem
      WaveChallengeSystem: typeof WaveChallengeSystem
      BountySystem: typeof BountySystem
      SquadSystem: typeof SquadSystem
      RecoverySystem: typeof RecoverySystem
      GuidanceSystem: typeof GuidanceSystem
      SaveSystem: typeof SaveSystem
      GameStateManager: typeof GameStateManager
      TutorialSystem: typeof TutorialSystem
      Storage: typeof Storage
      Constants: typeof Constants
    }
  }
}

// Only expose in development mode
if (import.meta.env.DEV) {
  window.__TEST_EXPORTS__ = {
    MonsterSystem,
    EvolutionSystem,
    CharacterSystem,
    WorldSystem,
    TraitSystem,
    CombatSystem,
    TargetingSystem,
    MonsterGearSystem,
    WaveChallengeSystem,
    BountySystem,
    SquadSystem,
    RecoverySystem,
    GuidanceSystem,
    SaveSystem,
    GameStateManager,
    TutorialSystem,
    Storage,
    Constants,
  }
}

export {}
