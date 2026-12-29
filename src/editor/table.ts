import { h, svg } from './dom.ts'
import { formatDate } from './format.ts'
import { visible } from './columns.ts'
import { icon, type IconName } from './icons.ts'
import { layout, links, type Link, type Row } from './layout.ts'
import { COLOURS, GREY } from './style.ts'
import { rich, shown } from './rich.ts'
import { rows, splitRemote, state } from './state.ts'
import { hideTooltip, showTooltip } from './tooltip.ts'
import { UNCOMMITTED, type CommitRow, type RefInfo } from '../shared/protocol.ts'

export const ROW = 24
export const DETAIL = 250
const LANE = 16
const MAX_LANES = 30

export type Actions = {
  /** `other` is a Ctrl or Cmd click: compare with the commit already open. */
  open: (hash: string, other: boolean) => void
  stashMenu: (event: MouseEvent, hash: string) => void
  uncommittedMenu: (event: MouseEvent) => void
  commitMenu: (event: MouseEvent, hash: string) => void
  refMenu: (event: MouseEvent, ref: RefInfo) => void
}

/** The person's colours when they are usable, else the built-in twelve. */
function palette(): string[] {
  const own = state.settings.graphColours.split(',').map((value) => value.trim()).filter((value) => /^#[0-9a-f]{6}$/i.test(value))
  return own.length ? own : COLOURS
}
const colour = (i: number) => (i < 0 ? GREY : palette()[i % palette().length])
const x = (lane: number) => LANE + lane * LANE

export type Graph = { data: CommitRow[]; lanes: Row[]; links: Link[][]; width: number }

export function graph(): Graph {
  const data = rows()
  const lanes = layout(data.map((row) => ({ hash: row[0], parents: row[1] ? row[1].split(' ') : [] })))
  const widest = lanes.reduce((max, row) => Math.max(max, row.width), 1)
  return { data, lanes, links: links(lanes), width: Math.max(64, Math.min(widest, MAX_LANES) * LANE + LANE) }
}

const atHead = () => state.settings.uncommittedStyle === 'Open Circle at the Checked Out Commit'

/** A line from the centre of one row, at `top`, to the centre of the next, `height` below. */
function linkPath({ a, b }: Link, top: number, height = ROW): string {
  const [from, to, bottom] = [x(a), x(b), top + height]
  if (from === to) return `M${from} ${top}V${bottom}`
  if (state.settings.graphStyle !== 'angular') {
    return `M${from} ${top}C${from} ${top + height * 0.8} ${to} ${bottom - height * 0.8} ${to} ${bottom}`
  }
  // A branch leaves at an angle; a line coming back turns just before its commit.
  return b > a ? `M${from} ${top}L${to} ${top + height * 0.6}V${bottom}` : `M${from} ${top}V${bottom - height * 0.6}L${to} ${bottom}`
}

function graphCell(view: Graph, index: number, open: number): SVGElement {
  const row = view.data[index]
  const lane = view.lanes[index]
  const root = svg('svg', { width: view.width, height: ROW, class: 'graph' })
  // Each row draws its halves of the line above and the line below; the edges clip the rest.
  for (const [at, top] of [[index - 1, -ROW / 2], [index, ROW / 2]]) {
    for (const link of view.links[at] ?? []) {
      // Beside an open panel the line runs straight down and turns in the row after it.
      // The row after it has only its top half for that turn.
      const d = at !== open || open < 0 ? linkPath(link, top)
        : at === index ? `M${x(link.a)} ${top}V${top + ROW}` : linkPath(link, 0, ROW / 2)
      const dashed: Record<string, string> = link.color < 0 && atHead() ? { 'stroke-dasharray': '2 2' } : {}
      root.append(svg('path', { d, fill: 'none', stroke: colour(link.color), 'stroke-width': 2, ...dashed }))
    }
  }
  // The open circle marks either the working tree or the commit it was checked out from.
  const hollow = row[0] === UNCOMMITTED ? !atHead() : row[0] === state.head && (atHead() || !state.changes)
  const dot = svg('circle', {
    cx: x(lane.col), cy: ROW / 2, r: 4, 'stroke-width': hollow ? 2 : 1,
    stroke: hollow ? colour(lane.color) : 'var(--orca-background)',
    fill: hollow ? 'var(--orca-background)' : colour(lane.color)
  })
  if (row[0] !== UNCOMMITTED) {
    dot.addEventListener('mouseenter', () => showTooltip(row[0], dot))
    dot.addEventListener('mouseleave', hideTooltip)
  }
  root.append(dot)
  return root
}

/** Lines that carry on beside an open detail panel. */
export function spanLines(view: Graph, index: number): SVGElement {
  const root = svg('svg', { width: view.width, height: DETAIL })
  for (const { a, color } of view.links[index]) {
    root.append(svg('path', { d: `M${x(a)} 0V${DETAIL}`, stroke: colour(color), 'stroke-width': 2 }))
  }
  return root
}

function labels(hash: string, lane: Row, actions: Actions): HTMLElement[] {
  const here = state.refs.filter((ref) => ref.hash === hash)
  const combined = new Set<RefInfo>()
  const label = (kind: IconName, parts: { text: string; menu: (event: MouseEvent) => void }[], current: boolean) =>
    h(
      'span',
      { class: `ref${current ? ' current' : ''}`, style: `--colour:${colour(lane.color)}` },
      h('b', {}, icon(kind) as unknown as Node),
      ...parts.map((part) =>
        h('span', {
          oncontextmenu: (event: Event) => {
            event.preventDefault()
            event.stopPropagation()
            part.menu(event as MouseEvent)
          }
        }, part.text))
    )
  const part = (ref: RefInfo, text = ref.name) => ({ text, menu: (event: MouseEvent) => actions.refMenu(event, ref) })
  const out: HTMLElement[] = []
  const stash = state.stashes.findIndex((item) => item.hash === hash)
  if (stash >= 0) {
    out.push(label('stash', [{ text: `stash@{${stash}}`, menu: (event) => actions.stashMenu(event, hash) }], false))
  }
  for (const head of here.filter((ref) => ref.kind === 'head')) {
    // A remote branch of the same name on the same commit joins the local label.
    const same = state.settings.combineLabels
      ? here.filter((ref) => ref.kind === 'remote' && splitRemote(ref.name)[1] === head.name)
      : []
    same.forEach((ref) => combined.add(ref))
    const current = head.name === state.branch
    const item = label('branch', [part(head), ...same.map((ref) => part(ref, splitRemote(ref.name)[0]))], current)
    // The checked-out branch comes first.
    current ? out.unshift(item) : out.push(item)
  }
  for (const ref of here) {
    if (ref.kind === 'remote' && !combined.has(ref)) out.push(label('branch', [part(ref)], false))
    if (ref.kind === 'tag' && !tagsRight()) out.push(label('tag', [part(ref)], false))
  }
  if (hash === state.head) {
    if (!state.branch) out.unshift(h('span', { class: 'ref current', style: `--colour:${GREY}` }, h('span', {}, 'HEAD')))
    out.unshift(h('span', { class: 'head-dot', title: 'HEAD', style: `--colour:${colour(lane.color)}` }))
  }
  return out
}

const tagsRight = () => state.settings.labelAlignment !== 'Normal'

/** Tag labels at the far end of the description, for the alignments that split them off. */
function rightTags(hash: string, lane: Row, actions: Actions): HTMLElement | null {
  if (!tagsRight()) return null
  const tags = state.refs.filter((ref) => ref.kind === 'tag' && ref.hash === hash)
  return tags.length
    ? h('span', { class: 'tags' }, ...tags.map((ref) =>
      h('span', { class: 'ref', style: `--colour:${colour(lane.color)}` }, h('b', {}, icon('tag') as unknown as Node),
        h('span', {
          oncontextmenu: (event: Event) => {
            event.preventDefault()
            event.stopPropagation()
            actions.refMenu(event as MouseEvent, ref)
          }
        }, ref.name))))
    : null
}

export function rowElement(view: Graph, index: number, actions: Actions, open: number): HTMLElement {
  const row = view.data[index]
  const lane = view.lanes[index]
  const [hash, parents, author, email, authored, committed, subject] = row
  const uncommitted = hash === UNCOMMITTED
  const muted = (state.settings.muteMergeCommits && parents.includes(' ')) || state.unrelated.has(hash)
  const when = state.settings.dateType === 'Commit Date' ? committed : authored
  return h(
    'div',
    {
      class: ['row', muted && 'muted', uncommitted && 'uncommitted', (hash === state.expanded || hash === state.compare) && 'open'].filter(Boolean).join(' '),
      'data-hash': hash,
      onclick: (event: MouseEvent) => actions.open(hash, event.ctrlKey || event.metaKey),
      oncontextmenu: (event: Event) => {
        event.preventDefault()
        if (uncommitted) actions.uncommittedMenu(event as MouseEvent)
        else if (state.stashes.some((item) => item.hash === hash)) actions.stashMenu(event as MouseEvent, hash)
        else actions.commitMenu(event as MouseEvent, hash)
      }
    },
    h('div', { class: 'graph' }, graphCell(view, index, open) as unknown as Node),
    h('div', { class: 'description', title: shown(subject) }, ...labels(hash, lane, actions), h('span', { class: 'subject' }, ...rich(subject)), rightTags(hash, lane, actions)),
    visible('date') ? h('div', { class: 'date' }, formatDate(when, state.settings.dateFormat)) : null,
    visible('author') ? h('div', { class: 'author', title: email }, author) : null,
    visible('commit') ? h('div', { class: 'commit', title: uncommitted ? '' : hash }, uncommitted ? '*' : hash.slice(0, 8)) : null
  )
}
