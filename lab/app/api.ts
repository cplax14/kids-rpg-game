import type { LabDraft } from '../shared/draft'
import type { DraftEntry, DraftList } from '../server/draftStore'

export type { DraftEntry, DraftList }

const BASE = '/api/lab/drafts'

/** PNG and drawing data as base64, without the data: prefix. */
export interface ImagePayload {
  readonly battle: string
  readonly icon: string
  readonly source?: string
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(BASE + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error('The lab is not answering. Is "npm run lab" still running?')
  })
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = (result as { error?: string } | null)?.error
    throw new Error(message ?? 'The lab could not do that')
  }
  return result as T
}

export const listDrafts = () => request<DraftList>('GET', '')

export const saveDraft = (
  draft: LabDraft,
  options: { readonly images?: ImagePayload; readonly createOnly: boolean },
) => request<DraftEntry>('PUT', `/${draft.species.speciesId}`, { draft, ...options })

export const duplicateDraft = (id: string) => request<DraftEntry>('POST', `/${id}/duplicate`)

export const deleteDraft = (id: string) => request<{ ok: true }>('DELETE', `/${id}`)

export const imageUrl = (entry: DraftEntry, name: 'battle' | 'icon' | 'source') =>
  `${BASE}/${entry.draft.species.speciesId}/${name}?v=${entry.updatedAt}`
