/**
 * Draft ids double as folder names and species ids, so only lowercase words
 * joined by single dashes are allowed: no dots, slashes, spaces or drive names.
 */

export const MAX_ID_LENGTH = 40
export const SAFE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_ID_LENGTH && SAFE_ID_PATTERN.test(value)
}

/** Turn a typed name into a safe id. Falls back when nothing usable is left. */
export function slugify(name: string, fallback = 'monster'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_ID_LENGTH)
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

/** Add -2, -3, ... until the id is free. */
export function uniqueId(base: string, isTaken: (id: string) => boolean): string {
  if (!isTaken(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = base.slice(0, MAX_ID_LENGTH - suffix.length).replace(/-+$/, '') + suffix
    if (!isTaken(candidate)) return candidate
  }
}
