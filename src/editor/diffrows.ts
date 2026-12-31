export type DiffSide = { n: number; text: string; type: 'ctx' | 'del' | 'add' }
export type DiffRow = { left?: DiffSide; right?: DiffSide }

/** Unified-diff body lines into side-by-side rows. */
export function pairLines(lines: string[]): DiffRow[] {
  const rows: DiffRow[] = []
  let left = 0
  let right = 0
  let removed: DiffSide[] = []
  let added: DiffSide[] = []
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const row: DiffRow = {}
      if (removed[i]) row.left = removed[i]
      if (added[i]) row.right = added[i]
      rows.push(row)
    }
    removed = []
    added = []
  }
  for (const line of lines) {
    const text = line.slice(1)
    if (line[0] === '-') removed.push({ n: ++left, text, type: 'del' })
    else if (line[0] === '+') added.push({ n: ++right, text, type: 'add' })
    else {
      flush()
      rows.push({ left: { n: ++left, text, type: 'ctx' }, right: { n: ++right, text, type: 'ctx' } })
    }
  }
  flush()
  return rows
}

/** Rows `from` up to, not including, `to`; `hidden` ones are folded away. */
export type Segment = { from: number; to: number; hidden: boolean }

/**
 * Splits rows into shown and folded runs: a row is shown when a change is within `context` rows of
 * it. A single row is not worth folding, and a file with no changes is shown whole.
 */
export function segments(changed: boolean[], context = 3): Segment[] {
  const near = changed.map(() => !changed.includes(true))
  changed.forEach((is, i) => {
    if (is) near.fill(true, Math.max(0, i - context), i + context + 1)
  })
  const out: Segment[] = []
  for (let from = 0, to = 0; from < near.length; from = to) {
    while (to < near.length && near[to] === near[from]) to++
    const hidden = !near[from] && to - from > 1
    const last = out.at(-1)
    if (last && !last.hidden && !hidden) last.to = to
    else out.push({ from, to, hidden })
  }
  return out
}
