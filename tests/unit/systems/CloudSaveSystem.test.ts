import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { SaveGame } from '../../../src/models/types'
import type { CloudSaveInfo } from '../../../src/models/auth-types'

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
  isSupabaseConfigured: vi.fn(() => true),
}))

vi.mock('../../../src/systems/AuthSystem', () => ({
  isAuthenticated: vi.fn(() => true),
  getUser: vi.fn(() => ({
    id: 'user-123',
    email: 'test@example.com',
    name: 'Test User',
    avatarUrl: null,
    provider: 'google',
    createdAt: '2024-01-01T00:00:00Z',
  })),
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
  deleteCloudSave,
  detectConflict,
  syncSlot,
  uploadSave,
} from '../../../src/systems/CloudSaveSystem'
import { deleteSave, loadSaveGame, saveGame } from '../../../src/systems/SaveSystem'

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
  }

  beforeEach(() => {
    vi.clearAllMocks()
    Object.keys(mockStorage).forEach((key) => delete mockStorage[key])
  })

  // Intent: a sync never puts the cloud's older save over the save here. It asks about two saves unless
  // the one here was made after the cloud's by a few minutes.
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
    type Row = { save_data: SaveGame; updated_at: string; player_name: string }
    let row: Row | undefined
    /** What a read of the cloud's copy answers in place of the truth. */
    let misread: unknown
    let held: { kind: string; answer: Promise<void> } | undefined

    /**
     * One request to the cloud. While its kind is held back, a write waits to be done, and a read waits
     * with the answer it had when it was sent.
     */
    const request = (kind: string, act: () => unknown, writes = false) => {
      const send = async () => {
        const read = writes || act()
        if (held?.kind === kind) await held.answer
        return writes ? act() : read
      }
      const query = {
        eq: () => query,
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
      save_data: save,
      updated_at: save.timestamp,
      player_name: save.player.name,
    })

    const remove = (): Promise<boolean> => {
      deleteSave(0)
      return deleteCloudSave(0)
    }

    beforeEach(() => {
      row = undefined
      misread = undefined
      held = undefined
      mockFrom.mockReturnValue({
        select: (columns: string) =>
          request(columns, () => {
            if (misread) return misread
            return row ? { data: row, error: null } : { data: null, error: { code: 'PGRST116' } }
          }),
        upsert: (next: Row) => request('upload', () => ((row = next), { error: null }), true),
        insert: (next: Row) =>
          request(
            'upload',
            () => (row ? { error: { code: '23505' } } : ((row = next), { error: null })),
            true,
          ),
        delete: () => request('delete', () => ((row = undefined), { error: null }), true),
      })
    })

    // Intent: Confirm on the Save page removes that save. A sync under way brought the deleted save back,
    // and wrote over a save made beside it.
    it.each([
      ['looks for the cloud copy', '*', undefined],
      ['uploads the save', 'upload', undefined],
      ['uploads it over an older copy', 'upload', savedAt('09:58:00.000')],
    ])('stays deleted when its sync %s', async (_, kind, cloudSave) => {
      saveGame(0, savedAt('10:00:00.000'))
      row = cloudSave && cloudRow(cloudSave)
      const release = holdBack(kind)
      const syncing = syncSlot(0)
      await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(kind === '*' ? 1 : 2))
      const removing = remove()
      release()
      await Promise.all([syncing, removing])
      expect([loadSaveGame(0), row]).toEqual([null, undefined])
    })

    it('stays deleted when a sync starts before the cloud has deleted its copy', async () => {
      saveGame(0, savedAt('10:00:00.000'))
      row = cloudRow(savedAt('10:00:00.000'))
      const release = holdBack('delete')
      const removing = remove()
      const syncing = syncSlot(0)
      // Every answer not held back arrives before the next timer
      await new Promise((resolve) => setTimeout(resolve))
      release()
      await Promise.all([syncing, removing])
      expect([loadSaveGame(0), row]).toEqual([null, undefined])
    })

    it('keeps a save made while its sync downloads an older one', async () => {
      const played = savedAt('10:04:00.000')
      row = cloudRow(savedAt('10:02:00.000'))
      const release = holdBack('save_data')
      const syncing = syncSlot(0)
      await vi.waitFor(() => expect(mockFrom).toHaveBeenCalledTimes(2))
      saveGame(0, played)
      const uploading = uploadSave(0, played)
      release()
      await Promise.all([syncing, uploading])
      expect([loadSaveGame(0), row?.save_data]).toEqual([played, played])
    })

    // Intent: each save's cloud mark says how that save fares in the cloud. A save that reached the cloud
    // an hour late, as after a failed upload, was in conflict with its own copy from then on.
    it('finds a save synced when the cloud got it long after it was made', async () => {
      const save = savedAt('10:00:00.000')
      saveGame(0, save)
      row = { ...cloudRow(save), updated_at: '2024-06-15T11:00:00.000Z' }
      expect(await syncSlot(0)).toEqual({ success: true, action: 'skipped' })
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
      saveGame(0, here)
      row = cloudRow(newer)
      misread = { data: null, error }
      expect(await syncSlot(0)).toMatchObject({ success: false, action: 'error' })
      expect([loadSaveGame(0), row.save_data]).toEqual([here, newer])
    })

    // Intent: when the save here was made after the cloud's, a sync never replaces it with that older
    // one, even when the older one reached the cloud late or this computer's clock is behind.
    it('uploads the save here when an older one reached the cloud after it was made', async () => {
      const here = savedAt('10:04:00.000')
      saveGame(0, here)
      row = { ...cloudRow(savedAt('10:00:00.000')), updated_at: '2024-06-15T10:06:00.000Z' }
      expect(await syncSlot(0)).toEqual({ success: true, action: 'uploaded' })
      expect([loadSaveGame(0), row.save_data]).toEqual([here, here])
    })

    it('asks when the save here looks a little older, as with a clock that is behind', async () => {
      const [here, other] = [savedAt('09:58:00.000'), savedAt('10:00:00.000')]
      saveGame(0, here)
      row = { ...cloudRow(other), updated_at: '2024-06-15T10:01:00.000Z' }
      expect(await syncSlot(0)).toMatchObject({
        action: 'conflict',
        conflictInfo: { localTimestamp: here.timestamp, cloudTimestamp: other.timestamp },
      })
      expect([loadSaveGame(0), row.save_data]).toEqual([here, other])
    })
  })
})
