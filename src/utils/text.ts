export function formatNumber(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`
  }
  return value.toString()
}

export function formatGold(amount: number): string {
  return `${formatNumber(amount)}G`
}

export function formatHpMp(current: number, max: number): string {
  return `${current}/${max}`
}

export function formatPercent(value: number): string {
  return `${Math.round(value)}%`
}

export function formatElementName(element: string): string {
  return element.charAt(0).toUpperCase() + element.slice(1)
}

export function formatStatName(stat: string): string {
  const names: Record<string, string> = {
    maxHp: 'HP',
    currentHp: 'HP',
    maxMp: 'MP',
    currentMp: 'MP',
    attack: 'ATK',
    defense: 'DEF',
    magicAttack: 'M.ATK',
    magicDefense: 'M.DEF',
    speed: 'SPD',
    luck: 'LCK',
  }
  return names[stat] ?? stat
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  return `${text.substring(0, maxLength - 3)}...`
}

export function padStart(value: string | number, length: number, char: string = ' '): string {
  return String(value).padStart(length, char)
}

// Phaser's plain wrap lets one long word run past the width, and leaves a trailing space on each
// line that pulls centered text off center.
export function wrapWithin(width: number): { width: number; useAdvancedWrap: boolean } {
  return { width, useAdvancedWrap: true }
}

/**
 * Where to center a text this wide so that its left edge is on a whole pixel. The game draws
 * without smoothing, so half a pixel off, small letters come out broken.
 */
export function wholePixelCenter(center: number, width: number): number {
  return center - (width % 2) / 2
}
