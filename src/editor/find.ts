import { NESTED } from '../shared/config.ts'
import type { CommitRow } from '../shared/protocol.ts'

export type FindOptions = { caseSensitive: boolean; regex: boolean }

/** Something of every kind, to catch patterns that only ever match between characters. */
const SAMPLE = 'aZ 9_b-./:f'
/** A search still running after this many milliseconds gives up. */
const BUDGET = 500

/** null for nothing to look for; 'invalid' for a pattern that cannot be run, or should not be. */
export function matcher(query: string, { caseSensitive, regex }: FindOptions): RegExp | null | 'invalid' {
  if (!query) return null
  if (regex && NESTED.test(query)) return 'invalid'
  try {
    const re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi')
    if (re.test('') || [...SAMPLE.matchAll(re)].some((match) => !match[0])) return 'invalid'
    re.lastIndex = 0
    return re
  } catch {
    return 'invalid'
  }
}

/** Positions of the loaded commits that match, newest first. null when the pattern is too slow. */
export function findCommits(
  rows: CommitRow[],
  labels: (hash: string) => string[],
  re: RegExp,
  date: (row: CommitRow) => string,
  now: () => number = () => performance.now()
): number[] | null {
  const hit = (value: string) => {
    for (const match of value.matchAll(re)) if (match[0]) return true
    return false
  }
  const found: number[] = []
  const started = now()
  for (const [i, row] of rows.entries()) {
    if (now() - started > BUDGET) return null
    if ([row[6], row[2], date(row), row[0], ...labels(row[0])].some(hit)) found.push(i)
  }
  return found
}
