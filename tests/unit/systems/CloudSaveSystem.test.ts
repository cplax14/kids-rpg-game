import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { SaveGame } from '../../../src/models/types'
import type { CloudSaveInfo, ConflictInfo } from '../../../src/models/auth-types'

// Mock Phaser before any imports that depend on it
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Events: { EventEmitter: class {} },
  },
}))

// Mock EventBus to avoid Phaser dependency chain
vi.mock('../../../src/events/EventBus', () => ({
  EventBus: {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    once: vi.fn(),
    removeAllListeners: vi.fn(),
  },
}))

// Mock Supabase client
const mockFrom = vi.fn()
const mockSupabaseClient = {
  from: mockFrom,
}

vi.mock('../../../src/lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => mockSupabaseClient),
}))

const user = {
  id: 'user-123',
  email: 'test@example.com',
  name: 'Test User',
  avatarUrl: null,
  provider: 'google',
  createdAt: '2024-01-01T00:00:00Z',
}
let signedIn = true

vi.mock('../../../src/systems/AuthSystem', () => ({
  isAuthenticated: vi.fn(() => signedIn),
  getUser: vi.fn(() => (signedIn ? user : null)),
}))

vi.mock('../../../src/config', async (original) => ({
  ...(await original<typeof import('../../../src/config')>()),
  CLOUD_SAVE_ENABLED: true,
}))

vi.mock('../../../src/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

// Mock storage functions
const mockStorage: Record<string, string> = {}
vi.mock('../../../src/utils/storage', () => ({
  saveToStorage: vi.fn((key: string, value: unknown) => {
    mockStorage[key] = JSON.stringify(value)
    return true
  }),
  loadFromStorage: vi.fn((key: string) => {
    const data = mockStorage[key]
    return data ? JSON.parse(data) : null
  }),
  removeFromStorage: vi.fn((key: string) => {
    delete mockStorage[key]
  }),
}))

import {
  deleteInCloud,
  deleteSlot,
  detectConflict,
  resolveConflict,
  syncSlot,
  uploadSave,
} from '../../../src/systems/CloudSaveSystem'
import { loadSaveGame, saveGame, setSavePlace } from '../../../src/systems/SaveSystem'

describe('CloudSaveSystem', () => {
  const mockSaveGame: SaveGame = {
    version: '1.0.0',
    timestamp: '2024-06-15T10:00:00.000Z',
    player: {
      id: 'player-1',
      name: 'TestHero',
      level: 10,
      experience: 5000,
      experienceToNextLevel: 8000,
      stats: {
        maxHp: 150,
        currentHp: 150,
        maxMp: 80,
        currentMp: 80,
        attack: 35,
        defense: 25,
        magicAttack: 30,
        magicDefense: 22,
        speed: 20,
        luck: 15,
      },
      equipment: {
        weapon: null,
        armor: null,
        helmet: null,
        accessory: null,
      },
      position: { x: 200, y: 200 },
      currentAreaId: 'forest-path',
      gold: 1500,
    },
    inventory: {
      items: [],
      maxSlots: 30,
      equipment: [],
    },
    squad: [],
    monsterStorage: [],
    discoveredSpecies: ['mossbun', 'flamepup', 'bubblefin'],
    visitedAreas: ['sunlit-village', 'forest-path'],
    defeatedBosses: ['grove-guardian'],
    openedChests: ['chest-1', 'chest-2'],
    currentAreaId: 'forest-path',
    questFlags: {},
    playTime: 7200,
    settings: {
      musicVolume: 0.7,
      sfxVolume: 0.8,
      textSpeed: 'normal',
      screenShake: true,
    },
    activeQuests: [],
    completedQuestIds: [],
  }

  const mockCloudSaveInfo: CloudSaveInfo = {
    id: 'cloud-save-1',
    userId: 'user-123',
    slotNumber: 0,
    version: '1.0.0',
    playerName: 'TestHero',
    playerLevel: 10,
    playTime: 7200,
    currentAreaId: 'forest-path',
    savedAt: '2024-06-15T10:00:00.000Z',
    createdAt: '2024-06-15T10:00:00.000Z',
    updatedAt: '2024-06-15T10:00:00.000Z',
    save: mockSaveGame,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    Object.keys(mockStorage).forEach((key) => delete mockStorage[key])
    signedIn = true
    setSavePlace(null)
  })

  // Intent: a sync never puts the cloud's older save over the save here. When this computer has had the
  // cloud's save, it asks unless the one here was made after that by a few minutes.
  describe('detectConflict', () => {
    it('should return null when the save here is a few minutes newer', () => {
      const localSave = {
        ...mockSaveGame,
        timestamp: '2024-06-15T10:02:00.000Z',
      }

      const cloudInfo: CloudSaveInfo = {
        ...mockCloudSaveInfo,
        savedAt: '2024-06-15T10:00:00.000Z',
      }

      const conflict = detectConflict(localSave, cloudInfo)

      expect(conflict).toBeNull()
    })

    it('should detect conflict when the save here is newer by more than the threshold', () => {
      const localSave = {
        ...mockSaveGame,
        timestamp: '2024-06-15T10:10:00.000Z', // 10 minutes difference (> 5 min threshold)
      }

      const cloudInfo: CloudSaveInfo = {
        ...mockCloudSaveInfo,
        savedAt: '2024-06-15T10:00:00.000Z',
      }

      const conflict = detectConflict(localSave, cloudInfo)

      expect(conflict).not.toBeNull()
      expect(conflict?.slotNumber).toBe(0)
      expect(conflict?.localPlayerName).toBe('TestHero')
      expect(conflict?.cloudPlayerName).toBe('TestHero')
    })

    it('should include time difference in conflict info', () => {
      const localSave = {
        ...mockSaveGame,
        timestamp: '2024-06-15T10:00:00.000Z',
      }

      const cloudInfo: CloudSaveInfo = {
        ...mockCloudSaveInfo,
        savedAt: '2024-06-15T10:30:00.000Z', // 30 minutes difference
      }

      const conflict = detectConflict(localSave, cloudInfo)

      expect(conflict).not.toBeNull()
      expect(conflict?.timeDifferenceMs).toBe(30 * 60 * 1000) // 30 minutes in ms
    })

    it('should include play time in conflict info', () => {
      const localSave = {
        ...mockSaveGame,
        timestamp: '2024-06-15T10:00:00.000Z',
        playTime: 3600,
      }

      const cloudInfo: CloudSaveInfo = {
        ...mockCloudSaveInfo,
        savedAt: '2024-06-15T11:00:00.000Z',
        playTime: 7200,
      }

      const conflict = detectConflict(localSave, cloudInfo)

      expect(conflict).not.toBeNull()
      expect(conflict?.localPlayTime).toBe(3600)
      expect(conflict?.cloudPlayTime).toBe(7200)
    })
  })

  describe('a slot and its copy in the cloud', () => {
    type Row = { slot_number: number; save_data: SaveGame; updated_at: string; player_name: string }
    let row: Row | undefined
    /** What a read of the cloud's copy answers in place of the truth. */
    let misread: unknown
    let held: { kind: string; answer: Promise<void> } | undefined
    let answersLost = false
    /** What the cloud answers to a delete that it does not do. */
    let refusal: unknown

    /**
     * One request to the cloud. While its kind is held back, a write waits to be done, and a read waits
     * with the answer it had when it was sent.
     */
    const request = (
      kind: string,
      act: (filters: Record<string, unknown>) => unknown,
      writes = false,
    ) => {
      const filters: Record<string, unknown> = {}
      const send = async () => {
        const read = writes || act(filters)
        if (held?.kind === kind) await held.answer
        const answer = writes ? act(filters) : read
        if (writes && answersLost) throw new TypeError('Failed to fetch')
        return answer
      }
      const query = {
        eq: (column: string, value: unknown) => ((filters[column] = value), query),
        select: () => query,
        single: send,
        then: (...then: Parameters<Promise<unknown>['then']>) => send().then(...then),
      }
      return query
    }

    const holdBack = (kind: string): (() => void) => {
      let release = () => {}
      held = { kind, answer: new Promise((resolve) => (release = resolve)) }
      return release
    }

    const savedAt = (time: string): SaveGame => ({
      ...mockSaveGame,
      timestamp: `2024-06-15T${time}Z`,
    })
    const cloudRow = (save: SaveGame): Row => ({
      slot_number: 0,
      save_data: save,
      updated_at: save.timestamp,
      player_name: save.player.name,
    })

    /** The player saves, and the save goes to the cloud. */
    const play = (save: SaveGame): ReturnType<typeof uploadSave> => {
      saveGame(0, save, user.id)
      return uploadSave(0, user.id)
    }

    beforeEach(() => {
      row = undefined
      misread = undefined
      held = undefined
      answersLost = false
      refusal = undefined
      mockFrom.mockReturnValue({
        select: (columns: string) =>
          request(columns, () => {
            if (misread) return misread
            return row ? { data: row, error: null } : { data: null, error: { code: 'PGRST116' } }
          }),
        update: (next: Row) =>
          request(
            'upload',
            // Without a filter on it, an update replaces whatever save is there
            ({ 'save_data->>timestamp': replaced = row?.save_data.timestamp }) => {
              if (!row || row.save_data.timestamp !== replaced) return { data: [], error: null }
              row = next
              return { data: [{ slot_number: 0 }], error: null }
            },
            true,
          ),
        insert: (next: Row) =>
          request(
            'upload',
            () => {
              if (row) return { data: null, error: { code: '23505' } }
              row = next
              return { data: [{ slot_number: 0 }], error: null }
            },
            true,
          ),
        delete: () =>
          request(
            'delete',
            ({ 'save_data->>timestamp': named = row?.save_data.timestamp }) => {
              if (refusal) return refusal
              if (!row || row.save_data.timestamp !== named) return { data: [], error: null }
              row = undefined
              return { data: [{ slot_number: 0 }], error: null }
            },
            true,
          ),
      })
    })

    // Intent: Confirm on the Save page removes that save. A sync under way brought the deleted save back,
    // and wrote over a save made beside it.
    it.each([
      ['looks for the cloud copy', '*', undefined],
      ['reads the cloud copy', '*', savedAt('10:00:00.000')],
      ['uploads the save', 'upload', undefined],
      ['uploads it over an older copy', 'upload', savedAt('09:58:00.000')],
    ])('stays deleted when its sync %s', async (_, kind, cloudSave) => {
      if (cloudSave) await play(cloudSave)
      saveGame(0, savedAt('10:00:00.000'), user.id)
      mockFrom.mockClear()
      const release = holdBack(kind)
      const syncing = syncSlot(0, user.id)
      await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(kind === '*' ? 1 : 2))
      const removing = deleteSlot(0, user.id)
      release()
      await Promise.all([syncing, removing])
      expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
    })

    it('stays deleted when its sync waits for a save that is on its way', async () => {
      const release = holdBack('upload')
      const uploading = play(savedAt('10:00:00.000'))
      const syncing = syncSlot(0, user.id)
      await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(2))
      const removing = deleteSlot(0, user.id)
      release()
      await Promise.all([uploading, syncing, removing])
      expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
    })

    it('stays deleted when a sync starts before the cloud has deleted its copy', async () => {
      saveGame(0, savedAt('10:00:00.000'), user.id)
      row = cloudRow(savedAt('10:00:00.000'))
      const release = holdBack('delete')
      const removing = deleteSlot(0, user.id)
      const syncing = syncSlot(0, user.id)
      // Every answer not held back arrives before the next timer
      await new Promise((resolve) => setTimeout(resolve))
      release()
      await Promise.all([syncing, removing])
      expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
    })

    // Intent: when a signed-in player deletes a save and the cloud refuses, the save does not come back: a
    // later sync deletes it again. The next sync took it for another computer's save and brought it here.
    describe('deleted while the cloud refuses', () => {
      const [deleted, other] = [savedAt('10:00:00.000'), savedAt('12:00:00.000')]
      const unavailable = { data: null, error: { message: 'Service unavailable' } }

      const deleteRefused = async (answer: unknown = unavailable): Promise<void> => {
        refusal = answer
        await deleteSlot(0, user.id)
        refusal = undefined
      }

      it.each<[string, unknown]>([
        ['is unavailable', unavailable],
        ['cannot be reached', { data: null, error: { message: 'TypeError: Failed to fetch' } }],
        ['gets the delete signed out and finds nothing', { data: [], error: null }],
      ])('stays deleted, and leaves the cloud at the next sync, when it %s', async (_, answer) => {
        await play(deleted)
        await deleteRefused(answer)
        refusal = answer
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row?.save_data], 'still refused').toEqual([null, deleted])
        refusal = undefined
        expect(await syncSlot(0, user.id)).toEqual({ success: true, action: 'deleted' })
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })

      // As for a save older than the game's notes of the cloud saves it has seen
      it('stays deleted when nothing here notes that its copy is in the cloud', async () => {
        saveGame(0, deleted, user.id)
        row = cloudRow(deleted)
        await deleteRefused()
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })

      it('stays deleted with an older copy in the cloud, as after a failed upload', async () => {
        await play(savedAt('09:00:00.000'))
        saveGame(0, deleted, user.id)
        await deleteRefused()
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })

      it('stays deleted when its upload ends after the delete was confirmed', async () => {
        const release = holdBack('upload')
        const uploading = play(deleted)
        await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(2))
        const removing = deleteRefused()
        release()
        await Promise.all([uploading, removing])
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })

      it("brings another computer's save, and does not delete it", async () => {
        await play(deleted)
        await deleteRefused()
        row = cloudRow(other)
        expect(await syncSlot(0, user.id)).toEqual({ success: true, action: 'downloaded' })
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([other, other])
      })

      it("leaves another computer's save that lands before the later delete", async () => {
        await play(deleted)
        await deleteRefused()
        mockFrom.mockClear()
        const release = holdBack('delete')
        const syncing = syncSlot(0, user.id)
        await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(2))
        row = cloudRow(other)
        release()
        await syncing
        expect(row.save_data).toEqual(other)
      })

      it('gives its place to a save made hours later without asking, but only once', async () => {
        await play(deleted)
        await deleteRefused()
        saveGame(0, other, user.id)
        expect(await syncSlot(0, user.id)).toEqual({ success: true, action: 'uploaded' })
        expect([loadSaveGame(0, user.id), row?.save_data]).toEqual([other, other])

        // Another computer that still has the deleted save puts it back
        row = cloudRow(deleted)
        expect(await syncSlot(0, user.id)).toMatchObject({ success: false, action: 'conflict' })
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([other, deleted])
      })
    })

    it('keeps a save made while its sync downloads another, and asks about the two', async () => {
      const [other, played] = [savedAt('10:02:00.000'), savedAt('10:04:00.000')]
      row = cloudRow(other)
      const release = holdBack('*')
      const syncing = syncSlot(0, user.id)
      await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(1))
      const uploading = play(played)
      release()
      await syncing
      expect(await uploading).toMatchObject({ action: 'conflict' })
      expect([loadSaveGame(0, user.id), row.save_data]).toEqual([played, other])
    })

    // Intent: each save's cloud mark says how that save fares in the cloud. A save that reached the cloud
    // an hour late, as after a failed upload, was in conflict with its own copy from then on.
    it('finds a save synced when the cloud got it long after it was made', async () => {
      const save = savedAt('10:00:00.000')
      saveGame(0, save, user.id)
      row = { ...cloudRow(save), updated_at: '2024-06-15T11:00:00.000Z' }
      expect(await syncSlot(0, user.id)).toEqual({ success: true, action: 'skipped' })
    })

    // Intent: a sync that cannot read the cloud's copy leaves both saves as they are and fails. It took
    // each of these answers as an empty slot, and uploaded over a newer save from another computer.
    it.each([
      ['the cloud is unavailable', { message: 'Service unavailable' }],
      ['the connection is cut', { message: 'TypeError: Failed to fetch', code: '' }],
      ['the answer is empty', null],
      ['the read went out signed out and found nothing', { code: 'PGRST116' }],
    ])('leaves both saves when %s', async (_, error) => {
      const [here, newer] = [savedAt('10:00:00.000'), savedAt('12:00:00.000')]
      saveGame(0, here, user.id)
      row = cloudRow(newer)
      misread = { data: null, error }
      expect(await syncSlot(0, user.id)).toMatchObject({ success: false, action: 'error' })
      expect([loadSaveGame(0, user.id), row.save_data]).toEqual([here, newer])
    })

    // Intent: when the save here was made after the cloud's, a sync never replaces it with that older
    // one, even when the older one reached the cloud late or this computer's clock is behind.
    it('uploads the save here when an older one reached the cloud after it was made', async () => {
      const here = savedAt('10:04:00.000')
      await play(savedAt('10:00:00.000'))
      row!.updated_at = '2024-06-15T10:06:00.000Z'
      saveGame(0, here, user.id)
      expect(await syncSlot(0, user.id)).toEqual({ success: true, action: 'uploaded' })
      expect([loadSaveGame(0, user.id), row?.save_data]).toEqual([here, here])
    })

    it('asks when the save here looks a little older, as with a clock that is behind', async () => {
      const [here, other] = [savedAt('09:58:00.000'), savedAt('10:00:00.000')]
      row = { ...cloudRow(other), updated_at: '2024-06-15T10:01:00.000Z' }
      await syncSlot(0, user.id)
      saveGame(0, here, user.id)
      expect(await syncSlot(0, user.id)).toMatchObject({
        action: 'conflict',
        conflictInfo: { localTimestamp: here.timestamp, cloudTimestamp: other.timestamp },
      })
      expect([loadSaveGame(0, user.id), row.save_data]).toEqual([here, other])
    })

    // Intent: when a player saves to a slot whose cloud save was made on another computer and never
    // reached this one, the game asks which to keep before the cloud's is replaced. Every save went over
    // the cloud's, so a game played on a second computer was gone.
    describe('with a save from another computer in the cloud', () => {
      const [before, other, here] = ['10:00', '11:00', '11:02'].map((time) =>
        savedAt(`${time}:00.000`),
      )

      it.each([
        ['had no cloud save', undefined],
        ['had an earlier cloud save', before],
      ])('asks when a computer that %s saves', async (_, earlier) => {
        if (earlier) await play(earlier)
        row = cloudRow(other)
        expect(await play(here)).toMatchObject({
          action: 'conflict',
          conflictInfo: { localTimestamp: here.timestamp, cloudSave: other },
        })
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([here, other])
      })

      it('asks in the next sync as well', async () => {
        row = cloudRow(other)
        await play(here)
        expect(await syncSlot(0, user.id)).toMatchObject({ action: 'conflict' })
        expect(row.save_data).toEqual(other)
      })

      it('leaves it when it lands while a save is on its way', async () => {
        await play(before)
        mockFrom.mockClear()
        const release = holdBack('upload')
        const saving = play(here)
        await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(2))
        row = cloudRow(other)
        release()
        expect(await saving).toMatchObject({ success: false })
        expect(row.save_data).toEqual(other)
      })

      const askedAbout = async (save: SaveGame): Promise<ConflictInfo> => {
        const { conflictInfo } = await play(save)
        if (!conflictInfo) throw new Error('The save went to the cloud without a question')
        return conflictInfo
      }

      it('replaces it once the player picks the save here, but not one that came after', async () => {
        const [third, last] = [savedAt('11:03:00.000'), savedAt('11:04:00.000')]
        row = cloudRow(other)
        const question = await askedAbout(here)
        row = cloudRow(third)
        const again = await resolveConflict(question, 'use_local', user.id)
        expect(again.conflictInfo?.cloudSave).toEqual(third)
        expect(row.save_data).toEqual(third)

        await resolveConflict(again.conflictInfo!, 'use_local', user.id)
        expect(row.save_data).toEqual(here)
        await play(last)
        expect(row.save_data).toEqual(last)
      })

      // While a pick waits, the menu can close, and the old game would go on to save over it
      it.each<[string, () => Promise<unknown>]>([
        ['a sync', () => syncSlot(0, user.id)],
        ['another save', () => play(savedAt('11:03:00.000'))],
      ])(
        'keeps it from the moment the player picks it, also with %s under way',
        async (_, work) => {
          row = cloudRow(other)
          const question = await askedAbout(here)
          mockFrom.mockClear()
          const release = holdBack('*')
          const working = work()
          await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(1))
          const picking = resolveConflict(question, 'use_cloud', user.id)
          // Whatever does not wait for the cloud is done before the next timer
          await new Promise((resolve) => setTimeout(resolve))
          const atOnce = loadSaveGame(0, user.id)
          release()
          await Promise.all([working, picking])
          expect([atOnce, loadSaveGame(0, user.id), row.save_data]).toEqual([other, other, other])
        },
      )
    })

    // Intent: when a signed-in player deletes a slot whose cloud save was made on another computer and
    // never reached this one, the game says so before the cloud's save is deleted too. The delete removed
    // whatever the cloud held.
    describe("deleted here with another computer's save in the cloud", () => {
      const [before, here, other, third] = ['09:00', '10:00', '11:00', '11:30'].map((time) =>
        savedAt(`${time}:00.000`),
      )

      const deleteAndHear = async (): Promise<CloudSaveInfo> => {
        saveGame(0, here, user.id)
        row = cloudRow(other)
        const answer = await deleteSlot(0, user.id)
        if (!answer) throw new Error('The delete said nothing of the save in the cloud')
        return answer
      }

      it("tells of the cloud's save and leaves it there", async () => {
        expect((await deleteAndHear()).save).toEqual(other)
        expect([loadSaveGame(0, user.id), row?.save_data]).toEqual([null, other])
      })

      it('deletes it once the player was told of it, but not one that came after', async () => {
        const told = await deleteAndHear()
        row = cloudRow(third)
        const toldAgain = await deleteInCloud(0, user.id, told.savedAt)
        expect([toldAgain?.save, row.save_data]).toEqual([third, third])

        expect(await deleteInCloud(0, user.id, third.timestamp)).toBeNull()
        expect(row).toBeUndefined()
      })

      it('deletes it at a later sync when the cloud refuses after the player was told', async () => {
        const told = await deleteAndHear()
        refusal = { data: null, error: { message: 'Service unavailable' } }
        await deleteInCloud(0, user.id, told.savedAt)
        expect(row?.save_data, 'refused').toEqual(other)
        refusal = undefined
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })

      it('leaves it when it lands after the look at the cloud', async () => {
        await play(here)
        mockFrom.mockClear()
        const release = holdBack('delete')
        const deleting = deleteSlot(0, user.id)
        await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(2))
        row = cloudRow(other)
        release()
        await deleting
        expect(row.save_data).toEqual(other)
      })

      it('leaves it when the cloud cannot be read, and the next sync brings it', async () => {
        saveGame(0, here, user.id)
        row = cloudRow(other)
        misread = { data: null, error: { message: 'Service unavailable' } }
        expect(await deleteSlot(0, user.id)).toBeNull()
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([null, other])
        misread = undefined
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([other, other])
      })

      it("says nothing of the player's own older save there, and deletes it", async () => {
        await play(before)
        saveGame(0, here, user.id)
        expect(await deleteSlot(0, user.id)).toBeNull()
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })
    })

    // Intent: when another computer's save gets to the slot being played, as after that slot was deleted,
    // the next automatic save never replaces it without the player choosing. A sync put it in the empty
    // slot and took it for seen, so the game being played saved over it here and in the cloud.
    describe('with no save here in the slot being played', () => {
      const [before, other, here] = ['10:00', '11:00', '12:00'].map((time) =>
        savedAt(`${time}:00.000`),
      )

      it("leaves another computer's save in the cloud, and so does the next save", async () => {
        setSavePlace({ slot: 0, owner: user.id })
        row = cloudRow(other)
        const { success, leftInCloud } = await syncSlot(0, user.id)
        expect([success, leftInCloud?.save]).toEqual([false, other])
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([null, other])

        expect(await play(here)).toMatchObject({ action: 'conflict' })
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([here, other])
      })

      it('leaves the save deleted here when another computer has put it back', async () => {
        setSavePlace({ slot: 0, owner: user.id })
        await play(before)
        await deleteSlot(0, user.id)
        row = cloudRow(before)
        expect((await syncSlot(0, user.id)).leftInCloud?.save).toEqual(before)
        await play(here)
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([here, before])
      })

      it('leaves a save put back like that when the next save comes before any sync', async () => {
        await play(before)
        await deleteSlot(0, user.id)
        row = cloudRow(before)
        expect(await play(here)).toMatchObject({ action: 'conflict' })
        expect([loadSaveGame(0, user.id), row.save_data]).toEqual([here, before])
      })

      it.each([
        ['another slot', { slot: 1, owner: user.id }],
        ['the same slot of the set used signed out', { slot: 0, owner: null }],
      ])('brings the save here when the game being played has %s', async (_, place) => {
        setSavePlace(place)
        row = cloudRow(other)
        expect(await syncSlot(0, user.id)).toEqual({ success: true, action: 'downloaded' })
        expect(loadSaveGame(0, user.id)).toEqual(other)
      })
    })

    // Intent: a player is asked only about a save this computer never had. Asked about their own save, or
    // one it brought from the cloud, a child could pick the wrong one.
    it.each<[string, (save: SaveGame) => Promise<unknown>]>([
      ['a save made here', play],
      ['a save a sync brought here', (save) => ((row = cloudRow(save)), syncSlot(0, user.id))],
      [
        'a save made here whose answer was lost',
        async (save) => {
          answersLost = true
          await play(save)
          answersLost = false
        },
      ],
    ])('saves over %s without asking', async (_, reachCloud) => {
      const [earlier, here] = [savedAt('10:00:00.000'), savedAt('12:00:00.000')]
      await reachCloud(earlier)
      expect(row?.save_data).toEqual(earlier)
      expect(await play(here)).toEqual({ success: true, action: 'uploaded' })
      expect(row?.save_data).toEqual(here)
    })

    // Intent: work on a save stays with the slots it began with when the sign-in ends or comes back, and
    // the cloud holds nothing of a game played signed out. The work went on with the slots of whoever was
    // signed in by then.
    describe('when the sign-in changes', () => {
      const save = savedAt('10:00:00.000')

      it("brings the cloud's save to the player's slot when they sign out on the way", async () => {
        row = cloudRow(save)
        const release = holdBack('*')
        const syncing = syncSlot(0, user.id)
        await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(1))
        signedIn = false
        release()
        await syncing
        expect({ signedOut: loadSaveGame(0, null), player: loadSaveGame(0, user.id) }).toEqual({
          signedOut: null,
          player: save,
        })
      })

      it('sends no save of a game played signed out to the player who signs in', async () => {
        signedIn = false
        saveGame(0, save, null)
        signedIn = true
        await uploadSave(0, null)
        await syncSlot(0, null)
        expect([row, loadSaveGame(0, null)]).toEqual([undefined, save])
      })

      it('deletes a save in the cloud once the player is back, when they deleted it signed out', async () => {
        await play(save)
        signedIn = false
        await deleteSlot(0, user.id)
        expect(row?.save_data).toEqual(save)
        signedIn = true
        await syncSlot(0, user.id)
        expect([loadSaveGame(0, user.id), row]).toEqual([null, undefined])
      })
    })
  })
})
