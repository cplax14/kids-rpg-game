import Phaser from 'phaser'
import { SCENE_KEYS, GAME_WIDTH, GAME_HEIGHT, COLORS, DEPTH, TEXT_STYLES } from '../config'
import {
  getDialogTree,
  getStartNode,
  getDialogNode,
  getNextNode,
  isEndNode,
  type DialogNode,
  type DialogTree,
  type DialogChoice,
} from '../systems/DialogSystem'
import {
  getGameState,
  setGameState,
  updatePlayer,
  updateAchievementStats,
  updateActiveQuests,
  updateCompletedQuests,
  updateInventory,
} from '../systems/GameStateManager'
import { earnGold } from '../systems/AchievementRewardSystem'
import { incrementStat } from '../systems/AchievementSystem'
import { fullHeal, addExperience } from '../systems/CharacterSystem'
import {
  getQuest,
  getAllQuests,
  getQuestsForNpc,
  acceptQuest,
  completeQuest,
  trackNpcTalk,
  syncCollectObjectivesWithInventory,
} from '../systems/QuestSystem'
import { addItem, getItemQuantity } from '../systems/InventorySystem'
import { getEquipment } from '../systems/EquipmentSystem'
import { EventBus } from '../events/EventBus'
import { GAME_EVENTS } from '../events/GameEvents'
import { playSfx, SFX_KEYS } from '../systems/AudioSystem'
import { atTextSpeed } from '../systems/SettingsManager'
import { QuestCelebration } from '../ui/overlays/QuestCelebration'
import type { FastTravelDestination } from '../systems/FastTravelSystem'

interface DialogSceneData {
  readonly dialogTreeId: string
  readonly npcName: string
  readonly npcType: string
  readonly npcId?: string
  readonly messages?: ReadonlyArray<string>
  readonly parentSceneKey?: string
  readonly unlockedDestinations?: ReadonlyArray<FastTravelDestination>
}

const TYPEWRITER_DELAY = 30

const BOX_WIDTH = 750
const BOX_HEIGHT = 300  // Much taller for mobile-friendly buttons
const CHOICE_TOP = 140
const CHOICE_HEIGHT = 60  // Much taller for easy mobile tapping
const CHOICE_GAP = 16
const BOX_PADDING = 24

export class DialogScene extends Phaser.Scene {
  private dialogTree!: DialogTree
  private currentNode!: DialogNode
  private npcName!: string
  private npcType!: string
  private npcId: string = ''
  private parentSceneKey: string = SCENE_KEYS.WORLD
  private dialogBox!: Phaser.GameObjects.Container
  private dialogBackground!: Phaser.GameObjects.Graphics
  private speakerText!: Phaser.GameObjects.Text
  private messageText!: Phaser.GameObjects.Text
  private choiceButtons: Phaser.GameObjects.Container[] = []
  private isTyping: boolean = false
  private fullText: string = ''
  private typewriterTimer: Phaser.Time.TimerEvent | null = null
  private pendingCelebration: { questId: string } | null = null
  private pendingFastTravel: string | null = null
  private pendingScreen: { key: string; data?: object } | null = null
  private unlockedDestinations: ReadonlyArray<FastTravelDestination> = []

  constructor() {
    super({ key: SCENE_KEYS.DIALOG })
  }

  create(data: DialogSceneData): void {
    this.npcName = data.npcName
    this.npcType = data.npcType
    this.npcId = data.npcId ?? ''
    this.parentSceneKey = data.parentSceneKey ?? SCENE_KEYS.WORLD
    this.pendingCelebration = null
    this.pendingFastTravel = null
    this.pendingScreen = null
    this.unlockedDestinations = data.unlockedDestinations ?? []

    // Track NPC talk for quest objectives
    if (this.npcId) {
      try {
        const state = getGameState(this)
        const updatedQuests = trackNpcTalk(state.activeQuests, this.npcId)
        if (updatedQuests !== state.activeQuests) {
          setGameState(this, updateActiveQuests(state, updatedQuests))
        }
      } catch {
        // No game state yet
      }
    }

    // Handle simple messages (for signs, boss dialogs, etc.)
    if (data.messages && data.messages.length > 0) {
      this.handleSimpleMessages(data)
      return
    }

    const tree = getDialogTree(data.dialogTreeId)
    if (!tree) {
      this.closeDialog()
      return
    }

    this.dialogTree = tree
    const startNode = getStartNode(tree)
    if (!startNode) {
      this.closeDialog()
      return
    }

    this.currentNode = startNode

    // Semi-transparent background
    const bg = this.add.graphics()
    bg.fillStyle(0x000000, 0.5)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT)
    bg.setDepth(DEPTH.OVERLAY)

    this.createDialogBox()
    this.showNode(this.currentNode)

    // Click/Space to advance
    this.input.on('pointerdown', () => this.handleAdvance())
    this.input.keyboard?.on('keydown-SPACE', () => this.handleAdvance())
    this.input.keyboard?.on('keydown-E', () => this.handleAdvance())
  }

  private createDialogBox(): void {
    const boxX = (GAME_WIDTH - BOX_WIDTH) / 2
    const boxY = (GAME_HEIGHT - BOX_HEIGHT) / 2  // Center vertically

    this.dialogBox = this.add.container(boxX, boxY)
    this.dialogBox.setDepth(DEPTH.OVERLAY + 1)

    // Background
    this.dialogBackground = this.add.graphics()
    this.drawDialogBackground(BOX_HEIGHT)
    this.dialogBox.add(this.dialogBackground)

    // Speaker name
    this.speakerText = this.add.text(24, 16, '', {
      ...TEXT_STYLES.BODY,
      fontSize: '22px',
      color: '#ffd54f',
      fontStyle: 'bold',
    })
    this.dialogBox.add(this.speakerText)

    // Message text
    this.messageText = this.add.text(24, 48, '', {
      ...TEXT_STYLES.BODY,
      fontSize: '20px',
      wordWrap: { width: BOX_WIDTH - 48 },
      lineSpacing: 6,
    })
    this.dialogBox.add(this.messageText)
  }

  private drawDialogBackground(height: number): void {
    this.dialogBackground.clear()
    this.dialogBackground.fillStyle(COLORS.PANEL_BG, 0.95)
    this.dialogBackground.fillRoundedRect(0, 0, BOX_WIDTH, height, 14)
    this.dialogBackground.lineStyle(3, COLORS.PRIMARY)
    this.dialogBackground.strokeRoundedRect(0, 0, BOX_WIDTH, height, 14)
  }

  private showNode(node: DialogNode): void {
    this.currentNode = node
    this.speakerText.setText(node.speaker)
    this.clearChoices()
    this.drawDialogBackground(BOX_HEIGHT)

    // Typewriter effect
    this.fullText = node.text
    this.messageText.setText('')
    this.isTyping = true

    let charIndex = 0
    this.typewriterTimer = this.time.addEvent({
      delay: atTextSpeed(TYPEWRITER_DELAY),
      callback: () => {
        charIndex++
        this.messageText.setText(this.fullText.substring(0, charIndex))
        if (charIndex >= this.fullText.length) {
          this.isTyping = false
          this.typewriterTimer?.remove()
          this.typewriterTimer = null
          this.showChoicesOrContinue()
        }
      },
      repeat: this.fullText.length - 1,
    })
  }

  private handleAdvance(): void {
    if (this.isTyping) {
      // Skip typewriter - show full text immediately
      this.typewriterTimer?.remove()
      this.typewriterTimer = null
      this.isTyping = false
      this.messageText.setText(this.fullText)
      this.showChoicesOrContinue()
      return
    }

    // If no choices and is end node, close dialog
    if (isEndNode(this.currentNode) && this.choiceButtons.length === 0) {
      this.closeDialog()
    }
  }

  private showChoicesOrContinue(): void {
    if (this.currentNode.choices.length === 0 || isEndNode(this.currentNode)) {
      // Show "tap to continue" hint
      const hint = this.add.text(726, 280, 'Tap to continue...', {
        ...TEXT_STYLES.SMALL,
        fontSize: '16px',
        color: '#b0bec5',
      })
      hint.setOrigin(1, 1)
      this.dialogBox.add(hint)
      return
    }

    // Filter choices based on quest completion status
    let filteredChoices = this.filterQuestChoices(this.currentNode.choices)

    // If we have unlocked destinations info, filter hub choices
    if (this.unlockedDestinations.length > 0) {
      filteredChoices = this.filterHubChoices(filteredChoices)

      // If no destinations available after filtering, show a message
      const hasFastTravelChoices = filteredChoices.some((c) => c.action === 'fast_travel')
      if (!hasFastTravelChoices && this.currentNode.choices.some((c) => c.action === 'fast_travel')) {
        // All fast travel options were filtered out - add a "no destinations" option
        filteredChoices = [
          {
            text: 'No destinations unlocked yet',
            nextNodeId: 'cancel',
            action: undefined,
            actionData: undefined,
          },
        ]
      }
    }

    this.showChoices(filteredChoices)
  }

  /**
   * Filter dialog choices to only show quests the player can actually interact with.
   * - complete_quest actions: Only show if quest is ready to turn in (status === 'completed')
   * - Choices offering quests: Only show if one of those quests is available from this villager
   */
  private filterQuestChoices(choices: ReadonlyArray<DialogChoice>): ReadonlyArray<DialogChoice> {
    try {
      const state = getGameState(this)

      // The marker over the villager's head reads the same list, so the two always agree
      const { available } = getQuestsForNpc(
        this.npcId,
        state.completedQuestIds,
        state.activeQuests,
        state.player.level,
      )

      // Filter choices based on quest status
      const filtered = choices.filter((choice) => {
        // Handle explicit quest actions
        if (choice.action === 'complete_quest') {
          const questId = choice.actionData
          if (!questId) return false
          // Only show if quest is ready to turn in
          const progress = state.activeQuests.find((q) => q.questId === questId)
          return progress?.status === 'completed'
        }

        const offered = this.questsOfferedBy(choice)
        return offered.length === 0 || available.some((q) => offered.includes(q.questId))
      })

      // Check if this is a quest-related node
      const hasCompleteQuestChoices = choices.some((c) => c.action === 'complete_quest')
      const hasAcceptQuestChoices = choices.some((c) => c.action === 'accept_quest')
      const hasQuestOfferLinks = choices.some((c) => this.questsOfferedBy(c).length > 0)

      // Handle empty quest turn-in list
      if (hasCompleteQuestChoices) {
        const completableQuests = filtered.filter((c) => c.action === 'complete_quest')
        if (completableQuests.length === 0) {
          // Find the "back" or "never mind" choice from original choices
          const backChoice = choices.find((c) =>
            c.action !== 'complete_quest' &&
            (c.text.toLowerCase().includes('back') ||
             c.text.toLowerCase().includes('never mind') ||
             c.nextNodeId === 'greeting' ||
             c.nextNodeId === 'quest-hub')
          )

          // Return only non-complete_quest choices plus a "no quests" message
          const nonCompleteChoices = filtered.filter((c) => c.action !== 'complete_quest')
          return [
            {
              text: 'No quests ready to turn in',
              nextNodeId: backChoice?.nextNodeId ?? null,
              action: undefined,
              actionData: undefined,
            },
            ...nonCompleteChoices,
          ]
        }
      }

      // Handle empty quest selection list
      if (hasQuestOfferLinks && !hasAcceptQuestChoices && !hasCompleteQuestChoices) {
        if (!filtered.some((c) => this.questsOfferedBy(c).length > 0)) {
          // Find the "back" choice
          const backChoice = filtered.find((c) =>
            c.text.toLowerCase().includes('back') ||
            c.text.toLowerCase().includes('never mind') ||
            c.nextNodeId === 'greeting' ||
            c.nextNodeId === 'quest-hub'
          )

          const allCompleted = getAllQuests()
            .filter((q) => q.giverNpcId === this.npcId)
            .every(
              ({ questId }) =>
                state.completedQuestIds.includes(questId) &&
                !state.activeQuests.some((q) => q.questId === questId),
            )

          // Return message plus back option
          return [
            {
              text: allCompleted ? 'All quests completed!' : 'No new quests right now',
              nextNodeId: backChoice?.nextNodeId ?? null,
              action: undefined,
              actionData: undefined,
            },
            ...filtered.filter((c) => c !== backChoice),
            ...(backChoice ? [backChoice] : []),
          ]
        }
      }

      return filtered
    } catch {
      // No game state, return original choices
      return choices
    }
  }

  /** The quests a choice accepts, or that the page it opens offers. */
  private questsOfferedBy(choice: DialogChoice): ReadonlyArray<string> {
    if (choice.action === 'accept_quest') return choice.actionData ? [choice.actionData] : []

    const nextNode = getNextNode(this.dialogTree, choice)
    if (!nextNode) return []

    // Links to a page that lists offers are marked in the data, because "Back" leads to such a page
    // too and has to stay when nothing on it is available.
    const listsOffers = choice.action === 'more_quests'
    return nextNode.choices.flatMap((c) =>
      listsOffers || c.action === 'accept_quest' ? this.questsOfferedBy(c) : [],
    )
  }

  private showChoices(choices: ReadonlyArray<DialogChoice>): void {
    this.clearChoices()

    // The box grows downward for a third row, so the words already read stay where they are
    const rows = Math.ceil(choices.length / 2)
    const choicesBottom = CHOICE_TOP + rows * (CHOICE_HEIGHT + CHOICE_GAP) - CHOICE_GAP
    this.drawDialogBackground(Math.max(BOX_HEIGHT, choicesBottom + BOX_PADDING))

    choices.forEach((choice, index) => {
      const btnWidth = 345
      const btnHeight = CHOICE_HEIGHT
      const col = index % 2
      const row = Math.floor(index / 2)
      const btnX = 24 + col * (btnWidth + 16)
      const btnY = CHOICE_TOP + row * (btnHeight + CHOICE_GAP)  // More vertical spacing

      const container = this.add.container(btnX, btnY)

      const bg = this.add.graphics()
      bg.fillStyle(COLORS.SECONDARY, 0.5)
      bg.fillRoundedRect(0, 0, btnWidth, btnHeight, 12)
      bg.lineStyle(2, COLORS.PRIMARY, 0.6)
      bg.strokeRoundedRect(0, 0, btnWidth, btnHeight, 12)
      container.add(bg)

      const text = this.add.text(btnWidth / 2, btnHeight / 2, choice.text, {
        ...TEXT_STYLES.BODY,
        fontSize: '18px',
      })
      text.setOrigin(0.5)
      container.add(text)

      const hitArea = this.add.rectangle(btnWidth / 2, btnHeight / 2, btnWidth, btnHeight)
      hitArea.setInteractive({ useHandCursor: true })
      hitArea.on('pointerover', () => {
        bg.clear()
        bg.fillStyle(COLORS.SECONDARY, 0.8)
        bg.fillRoundedRect(0, 0, btnWidth, btnHeight, 12)
        bg.lineStyle(2, COLORS.PRIMARY, 0.9)
        bg.strokeRoundedRect(0, 0, btnWidth, btnHeight, 12)
      })
      hitArea.on('pointerout', () => {
        bg.clear()
        bg.fillStyle(COLORS.SECONDARY, 0.5)
        bg.fillRoundedRect(0, 0, btnWidth, btnHeight, 12)
        bg.lineStyle(2, COLORS.PRIMARY, 0.6)
        bg.strokeRoundedRect(0, 0, btnWidth, btnHeight, 12)
      })
      hitArea.on('pointerdown', () => this.handleChoice(choice))
      container.add(hitArea)

      this.dialogBox.add(container)
      this.choiceButtons.push(container)
    })
  }

  private handleChoice(choice: DialogChoice): void {
    // Execute action if present
    if (choice.action) {
      this.executeAction(choice.action, choice.actionData)
    }

    // Navigate to next node or close
    if (choice.nextNodeId) {
      const nextNode = getDialogNode(this.dialogTree, choice.nextNodeId)
      if (nextNode) {
        this.showNode(nextNode)
        return
      }
    }

    this.closeDialog()
  }

  private executeAction(action: string, data?: string): void {
    switch (action) {
      case 'open_shop':
        this.pendingScreen = {
          key: SCENE_KEYS.SHOP,
          data: { shopId: 'village-shop', mode: data ?? 'buy' },
        }
        break
      case 'open_evolution':
        this.pendingScreen = { key: SCENE_KEYS.EVOLUTION }
        break
      case 'heal_party': {
        const state = getGameState(this)
        const healed = fullHeal(state.player)
        setGameState(this, updatePlayer(state, healed))
        break
      }
      case 'accept_quest': {
        if (!data) break
        this.handleAcceptQuest(data)
        break
      }
      case 'complete_quest': {
        if (!data) break
        this.handleCompleteQuest(data)
        break
      }
      case 'fast_travel': {
        if (!data) break
        this.pendingFastTravel = data
        break
      }
    }
  }

  private handleAcceptQuest(questId: string): void {
    const quest = getQuest(questId)
    if (!quest) return

    try {
      const state = getGameState(this)
      let newActiveQuests = acceptQuest(quest, state.activeQuests)

      // Sync collect objectives with current inventory (for items already owned)
      newActiveQuests = syncCollectObjectivesWithInventory(
        newActiveQuests,
        (itemId) => getItemQuantity(state.inventory, itemId),
      )

      setGameState(this, updateActiveQuests(state, newActiveQuests))

      // Play SFX
      playSfx(SFX_KEYS.QUEST_ACCEPT)

      // Emit event
      const newProgress = newActiveQuests.find((q) => q.questId === questId)
      if (newProgress) {
        EventBus.emit(GAME_EVENTS.QUEST_ACCEPTED, { quest, progress: newProgress })
      }
    } catch {
      // No game state yet
    }
  }

  private handleCompleteQuest(questId: string): void {
    const quest = getQuest(questId)
    if (!quest) return

    try {
      const state = getGameState(this)

      // Find the quest progress
      const progress = state.activeQuests.find((q) => q.questId === questId)
      if (!progress || progress.status !== 'completed') return

      // Complete the quest
      const result = completeQuest(state.activeQuests, state.completedQuestIds, questId)

      // Apply rewards
      const updatedPlayer = addExperience(state.player, quest.rewards.experience)

      // Add item rewards
      let inventory = state.inventory
      for (const reward of quest.rewards.items) {
        const newInv = addItem(inventory, reward.itemId, reward.quantity, {
          pastMaxStack: true,
        })
        if (newInv) inventory = newInv
      }

      // Add equipment reward as a key item (equipment grants are handled separately)
      // The equipmentId would be granted via EquipmentSystem when implementing equipment grants

      // Update state
      let newState = updateActiveQuests(state, result.activeQuests)
      newState = updateCompletedQuests(newState, result.completedIds)
      newState = updatePlayer(newState, updatedPlayer)
      newState = earnGold(newState, quest.rewards.gold)
      newState = updateInventory(newState, inventory)
      newState = updateAchievementStats(
        newState,
        incrementStat(newState.achievementStats, 'questsCompleted', 1),
      )

      setGameState(this, newState)

      // Play SFX
      playSfx(SFX_KEYS.QUEST_COMPLETE)

      // Emit event
      EventBus.emit(GAME_EVENTS.QUEST_COMPLETED, { quest, rewards: quest.rewards })

      // Set pending celebration (will be shown after dialog closes)
      this.pendingCelebration = { questId }
    } catch {
      // No game state yet
    }
  }

  private handleSimpleMessages(data: DialogSceneData): void {
    if (!data.messages || data.messages.length === 0) {
      this.closeDialog()
      return
    }

    // Semi-transparent background
    const bg = this.add.graphics()
    bg.fillStyle(0x000000, 0.5)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT)
    bg.setDepth(DEPTH.OVERLAY)

    this.createDialogBox()

    // Create simple nodes from messages
    const nodes: DialogNode[] = data.messages.map((msg, i) => ({
      nodeId: `msg-${i}`,
      speaker: data.npcName,
      text: msg,
      choices: [],
      isEnd: i === data.messages!.length - 1,
    }))

    // Create a synthetic dialog tree
    this.dialogTree = {
      treeId: 'simple-messages',
      startNodeId: 'msg-0',
      nodes,
    }

    this.currentNode = nodes[0]
    this.showNode(this.currentNode)

    // Override advance to go through messages
    let currentIndex = 0
    const advanceHandler = () => {
      if (this.isTyping) {
        this.typewriterTimer?.remove()
        this.typewriterTimer = null
        this.isTyping = false
        this.messageText.setText(this.fullText)
        return
      }

      currentIndex++
      if (currentIndex < nodes.length) {
        this.showNode(nodes[currentIndex])
      } else {
        this.closeDialog()
      }
    }

    this.input.off('pointerdown')
    this.input.keyboard?.off('keydown-SPACE')
    this.input.keyboard?.off('keydown-E')

    this.input.on('pointerdown', advanceHandler)
    this.input.keyboard?.on('keydown-SPACE', advanceHandler)
    this.input.keyboard?.on('keydown-E', advanceHandler)
  }

  private clearChoices(): void {
    for (const btn of this.choiceButtons) {
      btn.destroy()
    }
    this.choiceButtons = []
  }

  private closeDialog(): void {
    this.clearChoices()
    this.typewriterTimer?.remove()

    // Check if we need to show quest celebration
    if (this.pendingCelebration) {
      const quest = getQuest(this.pendingCelebration.questId)
      if (quest) {
        // Show celebration overlay, then resume parent scene when dismissed
        new QuestCelebration(this, quest, quest.rewards, () => {
          const parentScene = this.scene.get(this.parentSceneKey)
          if (parentScene) {
            this.scene.resume(this.parentSceneKey)
          }
          this.scene.stop()
        })
        this.pendingCelebration = null
        return
      }
    }

    // Check if fast travel was requested
    if (this.pendingFastTravel) {
      const targetAreaId = this.pendingFastTravel
      this.pendingFastTravel = null

      // Resume parent scene first
      const parentScene = this.scene.get(this.parentSceneKey)
      if (parentScene) {
        this.scene.resume(this.parentSceneKey)
      }

      // Emit fast travel event (WorldScene will handle the actual transition)
      EventBus.emit(GAME_EVENTS.FAST_TRAVEL_REQUESTED, { targetAreaId })

      this.scene.stop()
      return
    }

    // This screen covers the map, which stays paused until the screen closes and resumes it
    if (this.pendingScreen) {
      this.scene.launch(this.pendingScreen.key, this.pendingScreen.data)
      this.scene.stop()
      return
    }

    // Resume the parent scene (WorldScene or BattleScene)
    const parentScene = this.scene.get(this.parentSceneKey)
    if (parentScene) {
      this.scene.resume(this.parentSceneKey)
    }

    this.scene.stop()
  }

  /**
   * Filter hub dialog choices to only show unlocked destinations
   */
  private filterHubChoices(choices: ReadonlyArray<DialogChoice>): ReadonlyArray<DialogChoice> {
    if (this.unlockedDestinations.length === 0) {
      return choices
    }

    const unlockedAreaIds = new Set(this.unlockedDestinations.map((d) => d.areaId))

    return choices.filter((choice) => {
      // If it's a fast_travel action, check if destination is unlocked
      if (choice.action === 'fast_travel' && choice.actionData) {
        return unlockedAreaIds.has(choice.actionData)
      }
      // Keep non-fast-travel choices (like "Stay here")
      return true
    })
  }
}
