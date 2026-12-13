import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Plugin } from 'vite'
import { z } from 'zod/v4'
import { createLabRules, type LabRules } from '../shared/draft'
import { DraftError, DraftStore, type DraftImages, type ImageName } from './draftStore'

/**
 * The lab's file endpoint. It is a Vite dev-server plugin used only by
 * vite.lab.config.ts, so neither the game's dev server nor its build has it.
 */

export const API_PREFIX = '/api/lab/drafts'
const MAX_BODY_BYTES = 40 * 1024 * 1024
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const CONTENT_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const

const Base64Schema = z.base64().min(1)
const SaveBodySchema = z.object({
  draft: z.unknown(),
  createOnly: z.boolean().optional(),
  images: z
    .object({ battle: Base64Schema, icon: Base64Schema, source: Base64Schema.optional() })
    .optional(),
})

type RequestHeaders = Pick<IncomingMessage, 'method' | 'headers'>

/**
 * Only the lab page itself may call the endpoint. Checking Host stops a website
 * that points its own name at this computer; checking Origin and Sec-Fetch-Site
 * stops any other page open in the same browser.
 */
export function refusalFor({ method, headers }: RequestHeaders): string | null {
  const host = headers.host ?? ''
  if (!LOCAL_HOSTS.has(host.replace(/:\d+$/, ''))) return 'The lab only answers on this computer'

  const site = headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') {
    return 'Requests from other websites are not allowed'
  }
  const { origin } = headers
  if (origin !== undefined && origin !== `http://${host}`) {
    return 'Requests from other websites are not allowed'
  }
  if (method !== 'GET' && origin === undefined) return 'Changes must come from the lab page'
  return null
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
    throw new DraftError(415, 'Expected JSON')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new DraftError(413, 'That picture is too big')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new DraftError(400, 'That was not readable JSON')
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function isImageName(value: string): value is ImageName {
  return value === 'battle' || value === 'icon' || value === 'source'
}

function decodeImages(images: z.infer<typeof SaveBodySchema>['images']): DraftImages | undefined {
  if (!images) return undefined
  return {
    battle: Buffer.from(images.battle, 'base64'),
    icon: Buffer.from(images.icon, 'base64'),
    ...(images.source ? { source: Buffer.from(images.source, 'base64') } : {}),
  }
}

async function route(store: DraftStore, req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Split before decoding, so an encoded slash stays inside one part and fails the id check.
  const pathname = (req.url ?? '').split('?')[0]
  const parts = pathname.slice(API_PREFIX.length).split('/').filter(Boolean)
  const [id, action] = parts.map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      throw new DraftError(400, 'That is not a safe draft id')
    }
  })

  if (parts.length === 0 && req.method === 'GET') {
    return sendJson(res, 200, await store.list())
  }
  if (parts.length === 1 && req.method === 'PUT') {
    const body = SaveBodySchema.safeParse(await readJson(req))
    if (!body.success) throw new DraftError(400, 'That save request was not complete')
    const { draft, images, createOnly } = body.data
    return sendJson(res, 200, await store.save(id, draft, decodeImages(images), { createOnly }))
  }
  if (parts.length === 1 && req.method === 'DELETE') {
    await store.remove(id)
    return sendJson(res, 200, { ok: true })
  }
  if (parts.length === 2 && action === 'duplicate' && req.method === 'POST') {
    return sendJson(res, 200, await store.duplicate(id))
  }
  if (parts.length === 2 && isImageName(action) && req.method === 'GET') {
    const image = await store.readImage(id, action)
    res.setHeader('Content-Type', CONTENT_TYPES[image.type])
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.end(image.data)
    return
  }
  throw new DraftError(404, 'Not found')
}

export function createLabHandler(store: DraftStore) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const refusal = refusalFor(req)
    if (refusal) return sendJson(res, 403, { error: refusal })
    try {
      await route(store, req, res)
    } catch (error) {
      if (error instanceof DraftError) return sendJson(res, error.status, { error: error.message })
      console.error('[monster lab]', error)
      sendJson(res, 500, { error: 'The lab could not do that' })
    }
  }
}

export function loadLabRules(projectRoot: string): LabRules {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.join(projectRoot, 'public/assets/data', file), 'utf8'))
  return createLabRules(read('monsters.json'), read('abilities.json'), read('bosses.json'))
}

export function monsterLabApi(projectRoot: string): Plugin {
  return {
    name: 'monster-lab-api',
    apply: 'serve',
    configureServer(server) {
      const handle = createLabHandler(
        new DraftStore({
          startersDir: path.join(projectRoot, 'lab/starters'),
          draftsDir: path.join(projectRoot, 'lab/drafts'),
          rules: loadLabRules(projectRoot),
        }),
      )
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]
        if (pathname === '/') {
          res.writeHead(302, { Location: '/lab.html' }).end()
        } else if (pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`)) {
          void handle(req, res)
        } else {
          next()
        }
      })
    },
  }
}
