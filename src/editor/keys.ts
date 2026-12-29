import type { CommitRow, Settings } from '../shared/protocol.ts'

export type Move = 'up' | 'down' | 'child' | 'parent' | 'childAlt' | 'parentAlt'
export type Command = 'find' | 'refresh' | 'head' | 'stashNext' | 'stashPrev' | Move
type Press = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/** What a key press asks for, or null when it is not one of ours. */
export function shortcut(press: Press, settings: Settings): Command | null {
  if (press.altKey) return null
  const mod = press.ctrlKey || press.metaKey
  if (press.key === 'ArrowUp' || press.key === 'ArrowDown') {
    const up = press.key === 'ArrowUp'
    if (!mod) return press.shiftKey ? null : up ? 'up' : 'down'
    return up ? (press.shiftKey ? 'childAlt' : 'child') : press.shiftKey ? 'parentAlt' : 'parent'
  }
  if (!mod) return null
  const letter = press.key.toUpperCase()
  const bound = (value: string) => value === `CTRL/CMD + ${letter}`
  if (bound(settings.keyScrollToStash)) return press.shiftKey ? 'stashPrev' : 'stashNext'
  if (press.shiftKey) return null
  return bound(settings.keyFind) ? 'find' : bound(settings.keyRefresh) ? 'refresh' : bound(settings.keyScrollToHead) ? 'head' : null
}

/** Keys a text field needs, whatever they have been bound to. */
const EDITING = ['A', 'C', 'V', 'X', 'Y', 'Z']

/** Whether a press is ours to act on, and whether it should be kept from the page and the host. */
export function claim(
  press: Press,
  where: { typing: boolean; layered: boolean; open: boolean },
  settings: Settings
): { command: Command | null; prevent: boolean } {
  const pass = { command: null, prevent: false }
  const name = shortcut(press, settings)
  if (!name) return pass
  // Arrows scroll the list until a commit is open, and belong to a field, a menu or a diff.
  if (press.key.startsWith('Arrow')) {
    return where.typing || where.layered || !where.open ? pass : { command: name, prevent: true }
  }
  if (where.typing && EDITING.includes(press.key.toUpperCase())) return pass
  // Kept from the host even when ignored: Ctrl+S in an editor tab means save.
  const run = !where.layered && (!where.typing || name === 'find')
  return { command: run ? name : null, prevent: true }
}

/** The row a move lands on. The alternative takes the other parent of a merge, or another child. */
export function neighbour(rows: CommitRow[], index: number, move: Move, lanes: number[] = []): number | null {
  const found = (i: number) => (i >= 0 && i < rows.length ? i : null)
  if (move === 'up' || move === 'down') return found(index + (move === 'up' ? -1 : 1))
  const [hash, parents] = rows[index]
  if (move === 'parent' || move === 'parentAlt') {
    const list = parents.split(' ').filter(Boolean)
    const wanted = move === 'parentAlt' ? list[1] ?? list[0] : list[0]
    return found(rows.findIndex((row) => row[0] === wanted))
  }
  // Those continuing this branch before those merging it in, then the one drawn in its lane, then the nearest.
  const children = rows.map((row, i) => ({ i, at: row[1].split(' ').indexOf(hash) })).filter((c) => c.at >= 0).reverse()
  const aside = (i: number) => Number(lanes[i] !== lanes[index])
  children.sort((a, b) => Number(a.at > 0) - Number(b.at > 0) || aside(a.i) - aside(b.i))
  const pick = move === 'childAlt' ? children[1] ?? children[0] : children[0]
  return pick ? pick.i : null
}
