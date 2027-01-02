/**
 * Intent: only the listed events and fields leave the browser. The page address holds sign-in
 * tokens after Google sign-in, and error message text can quote a save.
 */
import { describe, expect, it } from 'vitest'
import { filterEvent } from '../../../src/analytics/allowList'

const out = (event: string, properties: Record<string, unknown>) => ({
  uuid: 'u1',
  event,
  properties,
})

describe('filterEvent', () => {
  it('drops every field that is not listed, and the person fields beside the event', () => {
    const kept = filterEvent({
      ...out('game_started', {
        kind: 'new',
        level: 1,
        nickname: 'Robin',
        $current_url: 'https://kids-rpg-game.vercel.app/#access_token=secret',
        $pathname: '/',
        $referrer: 'https://example.com/private/page',
        $host: 'kids-rpg-game.vercel.app',
        token: 'phc_abc',
        distinct_id: '$posthog_cookieless',
      }),
      $set_once: { $initial_current_url: 'https://x/#access_token=secret' },
    } as never)

    expect(kept).toEqual({
      uuid: 'u1',
      event: 'game_started',
      properties: {
        kind: 'new',
        level: 1,
        $host: 'kids-rpg-game.vercel.app',
        token: 'phc_abc',
        distinct_id: '$posthog_cookieless',
      },
    })
  })

  it('drops a listed field whose value is not of its kind', () => {
    const kept = filterEvent(
      out('area_entered', { area: 'Robin the Brave', first_time: 'yes', level: 'Robin' }),
    )
    expect(kept?.properties).toEqual({})
  })

  it('drops an event that is not listed', () => {
    expect(filterEvent(out('$pageview', {}))).toBeNull()
    expect(filterEvent(out('$identify', { distinct_id: 'account-1' }))).toBeNull()
    expect(filterEvent(out('toString', {}))).toBeNull()
  })

  it('never sends an account id', () => {
    const kept = filterEvent(out('account_created', { distinct_id: '7c2b-account', user_id: 'x' }))
    expect(kept?.properties).toEqual({})
  })

  it('rebuilds an error from its listed fields, so no message text can travel in it', () => {
    const kept = filterEvent(
      out('$exception', {
        type: 'TypeError',
        kind: 'Save of Robin failed',
        file: 'index-abc.js',
        line: 12,
        $exception_list: [{ type: 'TypeError', value: 'Save of Robin failed' }],
        $exception_message: 'Save of Robin failed',
      }),
    )
    expect(JSON.stringify(kept)).not.toContain('Robin')
    expect(kept?.properties.$exception_list).toEqual([
      {
        type: 'TypeError',
        value: '',
        stacktrace: {
          type: 'raw',
          frames: [
            {
              platform: 'web:javascript',
              function: '?',
              filename: 'index-abc.js',
              lineno: 12,
              colno: 1,
              in_app: true,
            },
          ],
        },
      },
    ])
  })
})
