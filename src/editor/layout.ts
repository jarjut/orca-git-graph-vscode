export type Segment = { from: number; to: number; half: 'top' | 'bottom'; color: number }
/** color -1 is the grey of uncommitted changes. */
export type Row = { col: number; color: number; segments: Segment[]; width: number }

/** Assigns each commit a lane. Children must come before their parents. */
export function layout(nodes: { hash: string; parents: string[] }[]): Row[] {
  const lanes: (string | null)[] = []
  const colors: number[] = []
  /** Held for the checked-out branch while the grey line of uncommitted changes leads to it. */
  let reserved = -1
  /** The first colour no open line is using, so colours come round again. */
  const fresh = () => {
    let color = 0
    while (color === reserved || lanes.some((want, i) => want !== null && colors[i] === color)) color++
    return color
  }
  const free = () => {
    const i = lanes.indexOf(null)
    return i < 0 ? lanes.length : i
  }
  return nodes.map(({ hash, parents }) => {
    const incoming = lanes.flatMap((want, i) => (want === hash ? [i] : []))
    // The grey line's lane wins, so the checked-out branch stays where the line came down.
    const col = incoming.find((i) => colors[i] < 0) ?? incoming[0] ?? free()
    if (!incoming.length) {
      if (hash === '*') reserved = fresh()
      colors[col] = hash === '*' ? -1 : fresh()
    }
    const segments: Segment[] = []
    lanes.forEach((want, i) => {
      if (want !== null) segments.push({ from: i, to: want === hash ? col : i, half: 'top', color: colors[i] })
    })
    let width = Math.max(lanes.length, col + 1)
    for (const i of incoming) lanes[i] = null
    // The grey lane ends here; history below has a colour of its own.
    if (colors[col] < 0 && hash !== '*') {
      colors[col] = reserved
      reserved = -1
    }
    const color = colors[col]

    lanes.forEach((want, i) => {
      if (want !== null) segments.push({ from: i, to: i, half: 'bottom', color: colors[i] })
    })
    lanes[col] = parents[0] ?? null
    if (parents.length) segments.push({ from: col, to: col, half: 'bottom', color })
    for (const parent of parents.slice(1)) {
      let lane = lanes.indexOf(parent)
      if (lane < 0) {
        lane = free()
        colors[lane] = fresh()
        lanes[lane] = parent
      }
      segments.push({ from: col, to: lane, half: 'bottom', color: colors[lane] })
      width = Math.max(width, lane + 1)
    }
    while (lanes.length && lanes.at(-1) === null) lanes.pop()
    return { col, color, segments, width }
  })
}

/** A line between the centre of one row (lane `a`) and the centre of the next (lane `b`). */
export type Link = { a: number; b: number; color: number }

/** The half segments of two neighbouring rows, joined, so a change of lane can curve over a whole row. */
export function links(rows: Row[]): Link[][] {
  return rows.map((row, i) => {
    const out = new Map<string, Link>()
    for (const segment of row.segments) {
      if (segment.half !== 'bottom') continue
      const next = rows[i + 1]?.segments.find((s) => s.half === 'top' && s.from === segment.to)
      const link = { a: segment.from, b: next ? next.to : segment.to, color: segment.color }
      out.set(`${link.a} ${link.b}`, link)
    }
    return [...out.values()].sort((x, y) => Number(x.a === x.b) - Number(y.a === y.b))
  })
}
