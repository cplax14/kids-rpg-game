import type { AchievementDefinition, AchievementStats } from '../models/types'
import {
  checkAndUnlockAchievements,
  incrementStat,
  initializeAchievementProgress,
  setStatIfHigher,
} from './AchievementSystem'
import { STARTING_GOLD, updatePlayerGold } from './CharacterSystem'
import { addFightFinds } from './FightFindsSystem'
import { updateAchievementStats, updatePlayer, type GameState } from './GameStateManager'

const HOME_AREA = 'sunlit-village'

/** Pays gold the player has earned. Every gold reward comes through here, since badges count it. */
export function earnGold(state: GameState, amount: number): GameState {
  return updateAchievementStats(
    updatePlayer(state, updatePlayerGold(state.player, amount)),
    incrementStat(state.achievementStats, 'goldEarned', amount),
  )
}

/**
 * The least each count can be, by what else the game remembers. Areas, species, bosses and the level
 * are counted only here. The others are counted as they happen, and this makes up for what a save
 * from before that holds: a hero starts with some gold, each won fight had a monster in it that was
 * beaten or caught, and each monster lists the forms it has evolved from.
 */
function leastCounts(state: GameState): Partial<AchievementStats> {
  const { player, achievementStats: counted } = state
  return {
    areasVisited: state.visitedAreas.filter((areaId) => areaId !== HOME_AREA).length,
    speciesDiscovered: state.discoveredSpecies.length,
    bossesDefeated: state.defeatedBosses.length,
    highestPlayerLevel: player.level,
    questsCompleted: state.completedQuestIds.length,
    goldEarned: player.gold - STARTING_GOLD,
    monstersDefeated: counted.battlesWon - counted.monstersCaptured,
    monstersEvolved: [...state.squad, ...state.monsterStorage].flatMap(
      ({ previousForms }) => previousForms,
    ).length,
  }
}

/**
 * Marks every badge the player has come to deserve as earned and pays what it lists, in one state, so
 * that a badge is never paid without being marked or the other way round. Answers the badges earned
 * just now.
 */
export function earnAchievements(state: GameState): {
  readonly state: GameState
  readonly earned: ReadonlyArray<AchievementDefinition>
} {
  const earned: AchievementDefinition[] = []
  let current = state

  // Again after each payment, since the gold of one badge can be what the next one asks for
  for (;;) {
    const counts = Object.entries(leastCounts(current)) as [keyof AchievementStats, number][]
    const achievementStats = counts.reduce(
      (stats, [key, least]) => setStatIfHigher(stats, key, least),
      current.achievementStats,
    )
    const { achievements, newlyUnlocked } = checkAndUnlockAchievements(
      // A new game has no entries, and only a badge with an entry can be marked
      initializeAchievementProgress(current.achievements),
      achievementStats,
    )
    current = { ...current, achievements, achievementStats }
    if (newlyUnlocked.length === 0) return { state: current, earned }

    for (const { rewardGold, rewardItems } of newlyUnlocked) {
      current = addFightFinds(earnGold(current, rewardGold), rewardItems, {
        pastMaxStack: true,
      }).state
    }
    earned.push(...newlyUnlocked)
  }
}
