/**
 * Counts visits with PostHog, without cookies or anything else kept in the browser, and only on the
 * live site. The library loads after the game, and the game plays the same without it.
 */
import type Phaser from 'phaser'
import { filterEvent, GAME_NAME, type OutgoingEvent } from './allowList'
import { isCountingOff } from './countingChoice'
import * as tracker from './tracker'
import { logger } from '../utils/logger'
import { getSupabaseClient } from '../lib/supabase'

const LIVE_HOST = 'kids-rpg-game.vercel.app'
/** The project's public key: it can only send events. */
const PROJECT_TOKEN: string = 'phc_yh5PcAkFYSteFxv3fcEtnb6ge8mhjuzUo9FxPVydiZc3'
const API_HOST = 'https://us.i.posthog.com'
/** A first sign-in, which is a new account, has both times together. */
const NEW_ACCOUNT_MS = 60_000

interface Arrival {
  readonly fromSignIn: boolean
  /** Opened from another of the game's own pages, which is no arrival. */
  readonly fromOwnPage: boolean
  readonly source: Record<string, string>
}

/** Read at once: sign-in takes its tokens out of the address as soon as it has them. */
function readArrival(): Arrival {
  const query = new URLSearchParams(window.location.search)
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  const source: Record<string, string> = {}
  for (const name of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const value = query.get(name)
    if (value) source[name] = value
  }
  // The referring site only, never the page on it
  const referrer = document.referrer ? new URL(document.referrer).hostname : ''
  if (referrer) source.referrer = referrer
  return {
    fromSignIn: ['access_token', 'error'].some((name) => fragment.has(name)) || query.has('code'),
    fromOwnPage: referrer === window.location.hostname,
    source,
  }
}

async function noteNewAccount(): Promise<void> {
  const session = (await getSupabaseClient()?.auth.getSession())?.data.session
  const { created_at, last_sign_in_at } = session?.user ?? {}
  if (!created_at || !last_sign_in_at) return
  if (Math.abs(Date.parse(last_sign_in_at) - Date.parse(created_at)) < NEW_ACCOUNT_MS) {
    countEvent?.('account_created', {})
  }
}

let countEvent: tracker.Send | null = null

function watchPage(version: string): void {
  for (const type of ['keydown', 'pointerdown', 'pointerup']) {
    // Capture phase, so the game cannot keep an input from counting
    window.addEventListener(type, tracker.noteInput, { capture: true, passive: true })
  }
  window.setInterval(() => tracker.tick(document.visibilityState === 'visible'), 1000)

  // Closing a tab reports hidden and pagehide both: one leaving is one moment
  let away = false
  const leave = (): void => {
    if (away) return
    away = true
    tracker.pause()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leave()
    else away = false
  })
  window.addEventListener('pagehide', leave)
  window.addEventListener('pageshow', () => (away = false))

  window.addEventListener('error', (event) => tracker.errorThrown(event.error, version))
  window.addEventListener('unhandledrejection', (event) =>
    tracker.errorThrown(event.reason, version),
  )
  logger.onError((message) => tracker.errorLogged(message, version))
}

function watchGame(game: Phaser.Game): void {
  tracker.setSceneSource(() => {
    // The last one running is drawn on top: a talk or a menu over the map
    const scenes = game.scene.getScenes(true)
    return scenes[scenes.length - 1]?.scene.key ?? 'BootScene'
  })
  const stateChanged = (_parent: unknown, key: string, value: unknown): void => {
    if (key === 'gameState') tracker.gameStateChanged(value as never)
  }
  game.registry.events.on('setdata', stateChanged)
  game.registry.events.on('changedata', stateChanged)
}

async function load(token: string, arrival: Arrival, version: string): Promise<void> {
  const { default: posthog } = await import('posthog-js/dist/module.slim.no-external')
  posthog.init(token, {
    api_host: API_HOST,
    cookieless_mode: 'always',
    person_profiles: 'never',
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_performance: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    rageclick: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    save_referrer: false,
    save_campaign_params: false,
    respect_dnt: true,
    // Compressing takes a moment a closing tab does not have
    disable_compression: true,
    before_send: (event) =>
      isCountingOff() ? null : (filterEvent(event as OutgoingEvent | null) as typeof event),
  })

  countEvent = (event, properties) => {
    const leaving = event === 'play_paused' || document.visibilityState === 'hidden'
    posthog.capture(
      event,
      { ...properties, game: GAME_NAME },
      leaving ? { send_instantly: true, transport: 'sendBeacon' } : undefined,
    )
  }
  // A return from Google sign-in, or from the game's own pages, is not an arrival
  if (!arrival.fromSignIn && !arrival.fromOwnPage) {
    countEvent('game_opened', { ...arrival.source, version })
  }
  tracker.sendEventsTo(countEvent)
  // A failed look at the session must not end the counting
  if (arrival.fromSignIn) await noteNewAccount().catch(() => {})
}

export function startAnalytics(game: Phaser.Game): void {
  const counting =
    import.meta.env.PROD &&
    window.location.hostname === LIVE_HOST &&
    PROJECT_TOKEN !== '' &&
    navigator.doNotTrack !== '1' &&
    !isCountingOff()
  if (!counting) {
    tracker.sendEventsTo(null)
    return
  }

  const arrival = readArrival()
  const version = __GAME_VERSION__
  watchPage(version)
  game.events.once('ready', () => {
    watchGame(game)
    // After the game's own downloads have begun. A blocked library leaves the game as it was.
    window.setTimeout(() => {
      load(PROJECT_TOKEN, arrival, version).catch(() => tracker.sendEventsTo(null))
    }, 0)
  })
}
