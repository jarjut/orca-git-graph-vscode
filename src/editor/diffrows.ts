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
