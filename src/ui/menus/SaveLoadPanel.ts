import Phaser from 'phaser'
import { COLORS, TEXT_STYLES, DEPTH, SAVE_SLOTS, CLOUD_SAVE_ENABLED } from '../../config'
import {
  getSaveSlotInfo,
  loadSaveGame,
  saveCurrentGame,
  deleteSave,
  formatPlayTime,
  formatTimestamp,
  getSavePlace,
  type SaveOwner,
  type SavePlace,
  type SaveSlotInfo,
} from '../../systems/SaveSystem'
import { EventBus } from '../../events/EventBus'
import { GAME_EVENTS } from '../../events/GameEvents'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import {
  syncSlot,
  uploadSave,
  deleteSlot,
  deleteInCloud,
  resolveConflict,
  isSignedInAs,
} from '../../systems/CloudSaveSystem'
import type { CloudSaveInfo, SyncResult, SyncStatus, ConflictInfo } from '../../models/auth-types'
import { ConflictResolutionPanel } from './ConflictResolutionPanel'
import { SyncStatusIndicator } from '../components/SyncStatusIndicator'

export type SaveLoadMode = 'save' | 'load' | 'new'

const TITLES: Record<SaveLoadMode, string> = {
  save: 'Save Game',
  load: 'Load Game',
  new: 'Pick a slot for your new game',
}

interface SaveLoadPanelOptions {
  readonly mode: SaveLoadMode
  /**
   * The place to play from: the one loaded or picked for a new game, or on the Save page the one the
   * player gave to the cloud's save.
   */
  readonly onSelect?: (place: SavePlace) => void
  readonly onCancel?: () => void
  readonly playTime?: number
}

interface Answer {
  readonly label: string
  readonly onPick?: () => void
  /** The answer Escape gives, which changes nothing that is saved. */
  readonly isNo?: boolean
}

const PANEL_WIDTH = 600
const PANEL_HEIGHT = 420
const SLOT_HEIGHT = 90
// Past every edge of the screen, also where the menu shows this page scaled down
const EVERYWHERE = 4000

// A question closes on the first click of a double click, and the second lands on whatever lay under its
// button. An empty slot there would save, so the box sits low enough that both buttons clear every slot.
const QUESTION_X = PANEL_WIDTH / 2 - 150
const QUESTION_Y = 285

// The longest time between the two presses of a double click, as Windows has it unless changed
const DOUBLE_CLICK_MS = 500

// Two saves that differ are not a failure: loading or saving the slot asks the player which one to use
const markAfterSync = ({ success, action }: SyncResult): SyncStatus =>
  success ? 'synced' : action === 'conflict' ? 'idle' : 'error'

export class SaveLoadPanel {
  private scene: Phaser.Scene
  private container: Phaser.GameObjects.Container
  private mode: SaveLoadMode
  /** Whose slots the page shows, for as long as it is open, so that a press acts on the save it shows. */
  private readonly owner: SaveOwner
  private onSelect?: (place: SavePlace) => void
  private onCancel?: () => void
  private playTime: number
  /** The save the player pressed last, while its cloud copy is checked before it loads. */
  private slotToLoad: number | null = null
  private confirmDialog: Phaser.GameObjects.Container | null = null
  private answerNo: (() => void) | null = null
  private conflictPanel: ConflictResolutionPanel | null = null
  /** Questions the cloud's answers brought up while another was open. */
  private waitingQuestions: (() => void)[] = []
  private slots: Phaser.GameObjects.Container
  private slotRows: Phaser.GameObjects.Container[] = []
  private cloudMarks: (SyncStatusIndicator | undefined)[] = []
  private cloudStatus: SyncStatus[] = Array(SAVE_SLOTS).fill('idle')
  private cloudWork: Promise<unknown>[] = []
  private savedWords: Phaser.GameObjects.Text | null = null
  private lastPressTime: number

  constructor(scene: Phaser.Scene, x: number, y: number, options: SaveLoadPanelOptions) {
    this.scene = scene
    this.mode = options.mode
    this.owner = getSavePlace().owner
    this.onSelect = options.onSelect
    this.onCancel = options.onCancel
    this.playTime = options.playTime ?? 0
    // The title screen's Continue and New Game lie over a slot, so the press that opened the page counts as
    // the first of a double click. The menu's Save lies clear of the slots, and a quick press on one after it
    // is meant.
    this.lastPressTime = this.mode === 'save' ? -Infinity : scene.input.activePointer.downTime

    this.container = scene.add.container(x, y)
    this.container.setDepth(DEPTH.OVERLAY + 2)

    this.createBackground()
    // The slots keep their own layer, so that one drawn again stays under an open question
    this.slots = scene.add.container(0, 0)
    this.container.add(this.slots)
    this.createCancelButton()

    for (let slot = 0; slot < SAVE_SLOTS; slot++) {
      this.drawSlot(slot)
      if (isSignedInAs(this.owner)) this.syncOnOpening(slot)
    }
  }

  private async syncOnOpening(slot: number): Promise<void> {
    const wasEmpty = !getSaveSlotInfo(slot, this.owner).exists
    const { leftInCloud } = await this.markCloudWork(
      slot,
      syncSlot(slot, this.owner),
      markAfterSync,
    )
    if (leftInCloud) {
      this.askAboutCloudSave(
        leftInCloud,
        'Play it instead of this game?',
        { label: 'Not now', isNo: true },
        this.useCloudSave('Play it', leftInCloud),
      )
    }
    // A sync only ever fills an empty slot. Any other row stays, since one drawn again takes no press
    // until the game's next step.
    if (wasEmpty && getSaveSlotInfo(slot, this.owner).exists) this.drawSlot(slot)
  }

  /** Shows on the slot's mark that the cloud works on its save, and then how that ended. */
  private async markCloudWork<T>(
    slot: number,
    work: Promise<T>,
    markAfter: (result: T) => SyncStatus,
  ): Promise<T> {
    this.cloudWork[slot] = work
    this.setCloudStatus(slot, 'syncing')
    const result = await work
    // The end of an older sync says nothing about a save made since
    if (this.cloudWork[slot] === work) this.setCloudStatus(slot, markAfter(result))
    return result
  }

  private setCloudStatus(slot: number, status: SyncStatus): void {
    this.cloudStatus[slot] = status
    // A cloud answer can come after the page and its marks are gone
    if (this.container.active) this.cloudMarks[slot]?.setStatus(status)
  }

  private createBackground(): void {
    const bg = this.scene.add.graphics()
    bg.fillStyle(COLORS.PANEL_BG, 0.95)
    bg.fillRoundedRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT, 12)
    bg.lineStyle(2, COLORS.PRIMARY)
    bg.strokeRoundedRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT, 12)
    this.container.add(bg)

    const title = this.scene.add.text(PANEL_WIDTH / 2, 20, TITLES[this.mode], {
      ...TEXT_STYLES.HEADING,
      fontSize: '24px',
    })
    title.setOrigin(0.5, 0)
    this.container.add(title)

    // Cloud status indicator
    if (CLOUD_SAVE_ENABLED) {
      const cloudLabel = this.scene.add.text(
        PANEL_WIDTH - 25,
        25,
        isSignedInAs(this.owner) ? '☁️' : '📴',
        {
          fontSize: '18px',
        },
      )
      cloudLabel.setOrigin(1, 0.5)
      this.container.add(cloudLabel)
    }
  }

  /** Draws a slot as it is stored now, in place of what its row showed before. */
  private drawSlot(slot: number): void {
    // Drawn after the page is gone, the row would stay on the page the player went to
    if (!this.container.active) return

    this.slotRows[slot]?.destroy()
    this.cloudMarks[slot] = undefined
    this.slotRows[slot] = this.createSlot(slot, getSaveSlotInfo(slot, this.owner))
  }

  private createSlot(slotIndex: number, info: SaveSlotInfo): Phaser.GameObjects.Container {
    const slotContainer = this.scene.add.container(20, 60 + slotIndex * (SLOT_HEIGHT + 10))
    this.slots.add(slotContainer)

    // Background
    const bg = this.scene.add.graphics()
    bg.fillStyle(info.exists ? COLORS.SECONDARY : 0x333333, info.exists ? 0.3 : 0.2)
    bg.fillRoundedRect(0, 0, PANEL_WIDTH - 40, SLOT_HEIGHT, 10)
    slotContainer.add(bg)
    slotContainer.setData('bg', bg)

    // Slot label
    const slotLabel = this.scene.add.text(15, 10, `Slot ${slotIndex + 1}`, {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      color: info.exists ? '#ffffff' : '#888888',
    })
    slotContainer.add(slotLabel)

    if (info.exists) {
      // Cloud mark, beside the slot's name since Delete has the row's other end
      if (isSignedInAs(this.owner)) {
        const mark = new SyncStatusIndicator(
          slotContainer,
          slotLabel.x + slotLabel.width + 24,
          slotLabel.y + slotLabel.height / 2,
          { showLabel: true },
        )
        mark.setStatus(this.cloudStatus[slotIndex])
        this.cloudMarks[slotIndex] = mark
      }

      // Player name and level
      const playerInfo = this.scene.add.text(15, 35, `${info.playerName} - Lv.${info.level}`, {
        ...TEXT_STYLES.BODY,
        fontSize: '18px',
        color: '#ffd54f',
      })
      slotContainer.add(playerInfo)

      // Play time
      const playTimeText = this.scene.add.text(
        15,
        60,
        `Play time: ${formatPlayTime(info.playTime ?? 0)}`,
        {
          ...TEXT_STYLES.SMALL,
          fontSize: '13px',
          color: '#b0bec5',
        },
      )
      slotContainer.add(playTimeText)

      // Timestamp
      const timestampText = this.scene.add.text(
        PANEL_WIDTH - 60,
        35,
        formatTimestamp(info.timestamp ?? ''),
        {
          ...TEXT_STYLES.SMALL,
          fontSize: '12px',
          color: '#888888',
        },
      )
      timestampText.setOrigin(1, 0)
      slotContainer.add(timestampText)

      // Area
      if (info.areaId) {
        const areaText = this.scene.add.text(PANEL_WIDTH - 60, 55, info.areaId.replace(/-/g, ' '), {
          ...TEXT_STYLES.SMALL,
          fontSize: '12px',
          color: '#666666',
        })
        areaText.setOrigin(1, 0)
        slotContainer.add(areaText)
      }
    } else {
      // Empty slot message
      const emptyText = this.scene.add.text(15, 40, 'Empty Slot', {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
        color: '#666666',
      })
      slotContainer.add(emptyText)
    }

    // Click handler
    const hitArea = this.scene.add.rectangle(
      (PANEL_WIDTH - 40) / 2,
      SLOT_HEIGHT / 2,
      PANEL_WIDTH - 40,
      SLOT_HEIGHT,
    )
    hitArea.setInteractive({ useHandCursor: true })

    hitArea.on('pointerover', () => {
      bg.clear()
      bg.fillStyle(COLORS.PRIMARY, 0.4)
      bg.fillRoundedRect(0, 0, PANEL_WIDTH - 40, SLOT_HEIGHT, 10)
    })

    hitArea.on('pointerout', () => {
      bg.clear()
      bg.fillStyle(info.exists ? COLORS.SECONDARY : 0x333333, info.exists ? 0.3 : 0.2)
      bg.fillRoundedRect(0, 0, PANEL_WIDTH - 40, SLOT_HEIGHT, 10)
    })

    hitArea.on('pointerdown', () => {
      if (this.isSecondPress()) return
      playSfx(SFX_KEYS.MENU_SELECT)

      if (this.mode === 'load') {
        if (info.exists) {
          this.handleLoad(slotIndex)
        }
      } else if (this.mode === 'new') {
        this.pickForNewGame(slotIndex)
      } else {
        // Not by the row: a sync begun on an earlier page can have filled the slot since it was drawn
        if (getSaveSlotInfo(slotIndex, this.owner).exists) {
          this.confirmOverwrite(slotIndex, () => this.saveToSlot(slotIndex))
        } else {
          this.saveToSlot(slotIndex)
        }
      }
    })

    slotContainer.add(hitArea)

    // After the row's press area, which would otherwise lie on top of the word and take its press
    if (this.mode === 'save' && info.exists) {
      const deleteBtn = this.scene.add.text(PANEL_WIDTH - 60, 10, 'Delete', {
        ...TEXT_STYLES.SMALL,
        fontSize: '12px',
        color: '#ef5350',
      })
      deleteBtn.setOrigin(1, 0)
      deleteBtn.setInteractive({ useHandCursor: true })
      deleteBtn.on('pointerdown', () => {
        this.confirmDelete(slotIndex)
      })
      deleteBtn.on('pointerover', () => deleteBtn.setColor('#ff7043'))
      deleteBtn.on('pointerout', () => deleteBtn.setColor('#ef5350'))
      slotContainer.add(deleteBtn)
    }

    return slotContainer
  }

  /**
   * Whether this press is the second of a double click. The conflict box's buttons lie over a slot, so it
   * would land on what the first press brought up, or on the slot the first press uncovered.
   */
  private isSecondPress(): boolean {
    const { downTime } = this.scene.input.activePointer
    const sinceLastPress = downTime - this.lastPressTime
    this.lastPressTime = downTime
    return sinceLastPress < DOUBLE_CLICK_MS
  }

  private async handleLoad(slot: number): Promise<void> {
    if (isSignedInAs(this.owner)) {
      // Loading it now would skip the question that its running check can end with
      if (this.slotToLoad === slot) return

      this.slotToLoad = slot
      const result = await this.markCloudWork(slot, syncSlot(slot, this.owner), markAfterSync)
      // During the check the player can have left the page or pressed another save
      if (!this.container.active || this.slotToLoad !== slot) return
      this.slotToLoad = null

      if (result.conflictInfo) {
        this.showConflictResolution(result.conflictInfo)
        return
      }
    }

    this.onSelect?.(this.placeOf(slot))
  }

  private placeOf(slot: number): SavePlace {
    return { slot, owner: this.owner }
  }

  private pickForNewGame(slot: number): void {
    const pick = (): void => this.onSelect?.(this.placeOf(slot))
    if (getSaveSlotInfo(slot, this.owner).exists) {
      this.confirmOverwrite(slot, pick)
    } else if (this.isUnsure(slot)) {
      this.showConfirmDialog(`The cloud may have a save in slot ${slot + 1}.\nOverwrite it?`, pick)
    } else {
      pick()
    }
  }

  /** Whether a signed-in player's slot could have a save in the cloud that is not here. */
  private isUnsure(slot: number): boolean {
    return this.owner !== null && this.cloudStatus[slot] !== 'synced'
  }

  private showConflictResolution(conflict: ConflictInfo): void {
    // Two saves made in quick succession can both be in conflict. The second then stays Not synced.
    if (this.conflictPanel) return

    this.conflictPanel = new ConflictResolutionPanel(
      this.container,
      PANEL_WIDTH / 2,
      PANEL_HEIGHT / 2,
      {
        conflict,
        onResolve: (resolution) => {
          if (this.isSecondPress()) return

          this.conflictPanel?.destroy()
          this.conflictPanel = null

          if (resolution !== 'cancel') this.settleConflict(conflict, resolution)
          this.askNext()
        },
      },
    )
  }

  private async settleConflict(
    conflict: Pick<ConflictInfo, 'slotNumber' | 'cloudSave'>,
    resolution: 'use_local' | 'use_cloud',
  ): Promise<void> {
    const slot = conflict.slotNumber
    const result = await this.markCloudWork(
      slot,
      resolveConflict(conflict, resolution, this.owner),
      markAfterSync,
    )
    if (!this.container.active) return

    if (result.conflictInfo) {
      this.showConflictResolution(result.conflictInfo)
    } else if (result.success) {
      this.drawSlot(slot)
      if (this.mode === 'load' || resolution === 'use_cloud') {
        this.onSelect?.(this.placeOf(slot))
      }
    }
  }

  private confirmOverwrite(slot: number, onConfirm: () => void): void {
    this.showConfirmDialog(`Overwrite the save in slot ${slot + 1}?`, onConfirm)
  }

  private confirmDelete(slot: number): void {
    this.showConfirmDialog(`Delete the save in slot ${slot + 1}?`, () => {
      // Even once the sign-in has ended, for the next sync to find the save marked as deleted
      if (this.owner !== null) {
        this.askAfterDelete(slot, deleteSlot(slot, this.owner))
      } else {
        deleteSave(slot, this.owner)
      }
      this.drawSlot(slot)
    })
  }

  private async askAfterDelete(
    slot: number,
    deleting: Promise<CloudSaveInfo | null>,
  ): Promise<void> {
    const another = await deleting
    if (!another) return

    const { savedAt } = another
    // Keep it lies where Confirm was, so that pressing there once more deletes nothing
    this.askAboutCloudSave(
      another,
      'Delete it too?',
      {
        label: 'Delete it',
        onPick: () => this.askAfterDelete(slot, deleteInCloud(slot, this.owner, savedAt)),
      },
      { ...this.useCloudSave('Keep it', another), isNo: true },
    )
  }

  /** The answer that brings a cloud save into its slot. A game being played there goes on from it. */
  private useCloudSave(label: string, { slotNumber, save }: CloudSaveInfo): Answer {
    return {
      label,
      onPick: () => this.settleConflict({ slotNumber, cloudSave: save }, 'use_cloud'),
    }
  }

  /** Asks the next question that waits, unless one is open: it would replace that one under a press. */
  private askNext(): void {
    while (this.container.active && !this.confirmDialog && !this.conflictPanel) {
      const ask = this.waitingQuestions.shift()
      if (!ask) return
      ask()
    }
  }

  /** Asks about a save that only the cloud has, once no other question is open. */
  private askAboutCloudSave(
    { slotNumber, playerName, playerLevel, savedAt }: CloudSaveInfo,
    question: string,
    left: Answer,
    right: Answer,
  ): void {
    this.waitingQuestions.push(() => {
      // A save made in the slot since then comes with a question of its own, about it and the cloud's
      if (getSaveSlotInfo(slotNumber, this.owner).exists) return

      const message = [
        `The cloud has another save in slot ${slotNumber + 1}:`,
        `${playerName} - Lv.${playerLevel}`,
        formatTimestamp(savedAt),
        question,
      ].join('\n')
      this.showQuestion(message, left, right, { comesByItself: true })
    })
    this.askNext()
  }

  private showConfirmDialog(message: string, onConfirm: () => void): void {
    this.showQuestion(message, { label: 'Cancel', isNo: true }, { label: 'Confirm', onPick: onConfirm })
  }

  private showQuestion(
    message: string,
    left: Answer,
    right: Answer,
    { comesByItself = false } = {},
  ): void {
    if (this.confirmDialog) {
      this.confirmDialog.destroy()
    }

    this.confirmDialog = this.scene.add.container(QUESTION_X, QUESTION_Y)
    this.confirmDialog.setDepth(DEPTH.OVERLAY + 10)
    this.container.add(this.confirmDialog)

    // Dim background
    const dimBg = this.scene.add.graphics()
    dimBg.fillStyle(0x000000, 0.6)
    dimBg.fillRect(-EVERYWHERE, -EVERYWHERE, 2 * EVERYWHERE, 2 * EVERYWHERE)
    this.confirmDialog.add(dimBg)

    // Without it, a press on the box or the dimmed page reaches the slot there, and an empty one saves
    const pressBlocker = this.scene.add.rectangle(
      -EVERYWHERE,
      -EVERYWHERE,
      2 * EVERYWHERE,
      2 * EVERYWHERE,
    )
    this.confirmDialog.add(pressBlocker.setOrigin(0).setInteractive())

    const text = this.scene.add.text(150, 30, message, {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      align: 'center',
      lineSpacing: 6,
    })
    // More lines make the box grow upward, since its buttons have to stay clear of the slots
    const lines = message.split('\n').length
    const growth = (text.height * (lines - 1)) / lines
    text.setOrigin(0.5).setY(30 - growth / 2)

    // Dialog background
    const dialogBg = this.scene.add.graphics()
    dialogBg.fillStyle(COLORS.DARK_BG, 1)
    dialogBg.fillRoundedRect(0, -growth, 300, 120 + growth, 12)
    dialogBg.lineStyle(2, COLORS.WARNING)
    dialogBg.strokeRoundedRect(0, -growth, 300, 120 + growth, 12)
    this.confirmDialog.add(dialogBg)
    this.confirmDialog.add(text)

    // The press before it can be the first of a double click, whose second is no answer to this question
    if (comesByItself) this.lastPressTime = this.scene.input.activePointer.downTime

    const pick = ({ onPick }: Answer): void => {
      if (comesByItself && this.isSecondPress()) return

      this.confirmDialog?.destroy()
      this.confirmDialog = null
      onPick?.()
      this.askNext()
    }
    const no = [left, right].find((answer) => answer.isNo)
    this.answerNo = no ? () => pick(no) : null
    this.confirmDialog.add([
      this.createDialogButton(50, 75, left.label, COLORS.DANGER, () => pick(left)),
      this.createDialogButton(170, 75, right.label, COLORS.SUCCESS, () => pick(right)),
    ])
  }

  private createDialogButton(
    x: number,
    y: number,
    label: string,
    color: number,
    onClick: () => void,
  ): Phaser.GameObjects.Container {
    const container = this.scene.add.container(x, y)

    const bg = this.scene.add.graphics()
    bg.fillStyle(color, 0.8)
    bg.fillRoundedRect(0, 0, 80, 30, 6)
    container.add(bg)

    const text = this.scene.add.text(40, 15, label, {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
    })
    text.setOrigin(0.5)
    container.add(text)

    const hitArea = this.scene.add.rectangle(40, 15, 80, 30)
    hitArea.setInteractive({ useHandCursor: true })
    hitArea.on('pointerdown', () => {
      playSfx(SFX_KEYS.MENU_CONFIRM)
      onClick()
    })
    hitArea.on('pointerover', () => {
      bg.clear()
      bg.fillStyle(color, 1)
      bg.fillRoundedRect(0, 0, 80, 30, 6)
    })
    hitArea.on('pointerout', () => {
      bg.clear()
      bg.fillStyle(color, 0.8)
      bg.fillRoundedRect(0, 0, 80, 30, 6)
    })
    container.add(hitArea)

    return container
  }

  private async saveToSlot(slot: number): Promise<void> {
    try {
      const success = saveCurrentGame(this.scene, this.placeOf(slot), this.playTime)

      if (success) {
        EventBus.emit(GAME_EVENTS.SAVE_GAME, { slot })
        playSfx(SFX_KEYS.MENU_CONFIRM)
        this.drawSlot(slot)
        this.showSaveSuccess()

        if (isSignedInAs(this.owner)) {
          const { conflictInfo } = await this.markCloudWork(
            slot,
            uploadSave(slot, this.owner),
            markAfterSync,
          )
          if (conflictInfo && this.container.active) this.showConflictResolution(conflictInfo)
        }
      }
    } catch {
      // Game state not available
    }
  }

  private showSaveSuccess(): void {
    this.savedWords?.destroy()
    const text = this.scene.add.text(PANEL_WIDTH / 2, PANEL_HEIGHT - 30, 'Game saved!', {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      color: '#66bb6a',
    })
    text.setOrigin(0.5)
    this.container.add(text)
    this.savedWords = text

    this.scene.tweens.add({
      targets: text,
      alpha: 0,
      duration: 500,
      delay: 2000,
      ease: 'Power2',
      onComplete: () => text.destroy(),
    })
  }

  private createCancelButton(): void {
    const btnX = 20
    const btnY = PANEL_HEIGHT - 45

    const btnBg = this.scene.add.graphics()
    btnBg.fillStyle(COLORS.DANGER, 0.6)
    btnBg.fillRoundedRect(btnX, btnY, 90, 32, 8)
    this.container.add(btnBg)

    const btnText = this.scene.add.text(btnX + 45, btnY + 16, 'Cancel', {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
    })
    btnText.setOrigin(0.5)
    this.container.add(btnText)

    const hitArea = this.scene.add.rectangle(btnX + 45, btnY + 16, 90, 32)
    hitArea.setInteractive({ useHandCursor: true })
    hitArea.on('pointerover', () => {
      btnBg.clear()
      btnBg.fillStyle(COLORS.DANGER, 0.9)
      btnBg.fillRoundedRect(btnX, btnY, 90, 32, 8)
    })
    hitArea.on('pointerout', () => {
      btnBg.clear()
      btnBg.fillStyle(COLORS.DANGER, 0.6)
      btnBg.fillRoundedRect(btnX, btnY, 90, 32, 8)
    })
    hitArea.on('pointerdown', () => {
      playSfx(SFX_KEYS.MENU_SELECT)
      this.onCancel?.()
    })
    this.container.add(hitArea)
  }

  /** Closes an open question without changing a save. False when none is open. */
  back(): boolean {
    // A key is never the second click of a double click
    this.lastPressTime = -Infinity
    if (this.conflictPanel) {
      this.conflictPanel.cancel()
    } else if (this.confirmDialog) {
      this.answerNo?.()
    } else {
      return false
    }
    return true
  }

  destroy(): void {
    if (this.confirmDialog) {
      this.confirmDialog.destroy()
    }
    if (this.conflictPanel) {
      this.conflictPanel.destroy()
    }
    this.container.destroy()
  }
}
