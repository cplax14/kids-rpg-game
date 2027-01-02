/**
 * The whole of what may leave the browser. Every event passes through filterEvent on its way out,
 * and anything not named here is dropped: above all the page address, which holds sign-in tokens
 * after Google sign-in, and error message text, which can quote a save.
 */

export const GAME_NAME = 'kids-rpg'

/** What a caught logger.error is called. Its message and data never leave. */
export const ERROR_KINDS: Readonly<Record<string, string>> = {
  'Failed to load settings': 'settings_load_failed',
  'Failed to save settings': 'settings_save_failed',
  'Failed to save to storage': 'storage_save_failed',
  'Failed to load from storage': 'storage_load_failed',
  'SaveSystem: Failed to load save': 'load_failed',
  'SaveSystem: Failed to save game': 'save_failed',
  'SaveSystem: Failed to delete save': 'delete_failed',
  'SaveSystem: Failed to get slot info': 'slot_info_failed',
  'SaveSystem: Auto-save failed': 'autosave_failed',
  'SaveSystem: Failed to download save': 'download_failed',
  'CloudSaveSystem: Upload failed': 'cloud_upload_failed',
  'CloudSaveSystem: Delete failed': 'cloud_delete_failed',
  'CloudSaveSystem: Sync failed': 'cloud_sync_failed',
  'AuthSystem: Initialization failed': 'auth_init_failed',
  'AuthSystem: Listener callback failed': 'auth_listener_failed',
  'AuthSystem: Google sign-in failed': 'sign_in_failed',
  'AuthSystem: Sign out failed': 'sign_out_failed',
  'Supabase: Failed to initialize client': 'cloud_init_failed',
  'AudioSystem: Failed to play music': 'music_failed',
  'AudioSystem: Failed to crossfade music': 'music_failed',
  'AudioSystem: Failed to play SFX': 'sound_failed',
}

export const OTHER_ERROR_KIND = 'other_error'

const KINDS = new Set([...Object.values(ERROR_KINDS), OTHER_ERROR_KIND])

type Check = (value: unknown) => boolean

const matches =
  (pattern: RegExp): Check =>
  (value) =>
    typeof value === 'string' && pattern.test(value)
const oneOf =
  (...values: ReadonlyArray<string>): Check =>
  (value) =>
    typeof value === 'string' && values.includes(value)
const count: Check = (value) => Number.isInteger(value) && (value as number) >= 0
const flag: Check = (value) => typeof value === 'boolean'

/** Ids of the game's own areas, quests, steps and bosses. */
const id = matches(/^[a-z0-9_-]{1,48}$/)
const adTag = matches(/^[A-Za-z0-9_.-]{1,64}$/)
const domain = matches(/^[a-z0-9.-]{1,100}$/i)
const version = matches(/^[A-Za-z0-9_.-]{1,40}$/)
const scene = matches(/^[A-Za-z]{1,32}Scene$/)
const errorType = matches(/^(?:[A-Z][A-Za-z]{0,30})?(?:Error|Exception|Rejection)$/)
const scriptName = matches(/^[A-Za-z0-9_.-]{1,64}\.(?:js|ts)$/)
const short = matches(/^[A-Za-z0-9 ._/+:-]{1,64}$/)

export const EVENT_FIELDS: Readonly<Record<string, Readonly<Record<string, Check>>>> = {
  game_opened: {
    referrer: domain,
    utm_source: adTag,
    utm_medium: adTag,
    utm_campaign: adTag,
    version,
  },
  game_started: { kind: oneOf('new', 'continued'), level: count },
  account_created: {},
  play_time: { active_seconds: count, scene, area: id },
  area_entered: { area: id, first_time: flag, level: count },
  quest_step: { quest: id, step: id, state: oneOf('accepted', 'done', 'turned_in') },
  fight_ended: {
    fight: oneOf('boss', 'ordinary'),
    boss_id: id,
    area: id,
    outcome: oneOf('won', 'lost', 'fled'),
    try_number: count,
    level: count,
  },
  play_paused: { scene, area: id, quest: id, step: id, seconds_since_progress: count },
  $exception: {
    type: errorType,
    kind: (value) => typeof value === 'string' && KINDS.has(value),
    scene,
    area: id,
    version,
    file: scriptName,
    line: count,
  },
}

const COMMON_FIELDS: Readonly<Record<string, Check>> = {
  game: oneOf(GAME_NAME),
  $host: domain,
  $browser: short,
  $os: short,
  $device_type: short,
  $timezone: short,
  $insert_id: short,
  $time: (value) => typeof value === 'number',
  $lib: short,
  $lib_version: short,
}

// PostHog cannot take an event without these. It turns the browser description and the IP address
// into a code that changes daily, then drops both.
const DELIVERY_FIELDS: Readonly<Record<string, Check>> = {
  token: matches(/^phc_[A-Za-z0-9]{1,64}$/),
  distinct_id: oneOf('$posthog_cookieless'),
  $cookieless_mode: flag,
  $process_person_profile: (value) => value === false,
  $raw_user_agent: (value) => typeof value === 'string',
}

export interface OutgoingEvent {
  readonly uuid: string
  readonly event: string
  readonly properties: Record<string, unknown>
  readonly timestamp?: Date
}

/** Object.hasOwn is missing on Safari before 15.4. */
export const has = (of: object, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(of, name)

/**
 * The one stack frame an error is sent with. PostHog rejects a frame without a function name, and
 * drops the line of one without a column, so both are sent as fixed values.
 */
function exceptionList(properties: Record<string, unknown>) {
  const { type, kind, file, line } = properties
  const frames =
    typeof file === 'string'
      ? [
          {
            platform: 'web:javascript',
            function: '?',
            filename: file,
            lineno: line,
            colno: 1,
            in_app: true,
          },
        ]
      : []
  return [
    {
      type: type ?? 'Error',
      value: kind ?? '',
      ...(frames.length > 0 ? { stacktrace: { type: 'raw', frames } } : {}),
    },
  ]
}

/** The event with only its listed fields, or null when the event itself is not listed. */
export function filterEvent(outgoing: OutgoingEvent | null): OutgoingEvent | null {
  if (!outgoing || !has(EVENT_FIELDS, outgoing.event)) return null

  const fields = { ...EVENT_FIELDS[outgoing.event], ...COMMON_FIELDS, ...DELIVERY_FIELDS }
  const properties = Object.fromEntries(
    Object.entries(outgoing.properties).filter(
      ([name, value]) => has(fields, name) && fields[name](value),
    ),
  )
  if (outgoing.event === '$exception') properties.$exception_list = exceptionList(properties)

  // Rebuilt, so that person properties ($set, $set_once) beside the event do not go either
  const { uuid, event, timestamp } = outgoing
  return { uuid, event, properties, ...(timestamp ? { timestamp } : {}) }
}
