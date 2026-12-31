import { h } from './dom.ts'
import { languageFor, tokenize, type Token } from './highlight.ts'
import { icon } from './icons.ts'
import { pairLines, segments, type DiffSide } from './diffrows.ts'
import { UNCOMMITTED, type DiffTarget, type Settings } from '../shared/protocol.ts'

/** Lines kept on each side of a change when the rest is collapsed. */
const CONTEXT = 3

/** What a tab switch must not lose; Orca unloads the frame on every one. */
type Saved = { scroll?: number; opened?: number[] }

function heading({ kind, hash, base, path, oldPath }: DiffTarget): string {
  const short = (value: string) => (value === UNCOMMITTED ? 'uncommitted' : value.slice(0, 8))
  if (kind === 'file') return `${path} @ ${short(hash)}`
  const name = oldPath && oldPath !== path ? `${oldPath} → ${path}` : path
  if (base === undefined) return `${name} @ ${short(hash)}`
  return `${name} @ ${short(base)} → ${hash === UNCOMMITTED ? 'working file' : short(hash)}`
}

/** One row of the table, before it is known whether it is folded away. */
type Row = { changed: boolean; key: number; make: () => HTMLTableRowElement }

/** The whole tab: one change of one file. */
export async function mountDiff(wanted: DiffTarget): Promise<void> {
  const { repo, kind, hash, base, path, oldPath } = wanted
  const saved = (orca.document?.getViewState?.() ?? {}) as Saved
  const read = (offset: number) =>
    kind === 'file'
      ? orca.plugin.request('file.show', { repo, hash, path, offset })
      : orca.plugin.request('commit.diff', {
        repo, hash, path, offset,
        ...(base ? { base } : {}), ...(oldPath ? { oldPath } : {})
      })
  let settings: Pick<Settings, 'diffView' | 'diffCollapseUnchanged'> = { diffView: 'Split', diffCollapseUnchanged: false }
  let chunk: Awaited<ReturnType<typeof read>> = { lines: [], next: null, binary: false }
  const lines: string[] = []
  const banner = h('div', { class: 'banner', hidden: true })
  const fail = (error: unknown) => {
    banner.textContent = error instanceof Error ? error.message : String(error)
    banner.hidden = false
  }
  const remember = (key: 'diffView' | 'diffCollapseUnchanged', value: string | boolean) =>
    orca.plugin.request('settings.put', { key, value }).catch(fail)
  const body = h('div', { class: 'body' })
  /** Folded runs the person has opened, by their first line's number in the new file. */
  const opened = new Set(saved.opened ?? [])
  const toggle = h('button', {
    hidden: kind === 'file',
    onclick: () => {
      settings.diffView = settings.diffView === 'Split' ? 'Inline' : 'Split'
      void remember('diffView', settings.diffView)
      draw()
    }
  })
  const collapse = h('button', {
    hidden: kind === 'file',
    onclick: () => {
      settings.diffCollapseUnchanged = !settings.diffCollapseUnchanged
      void remember('diffCollapseUnchanged', settings.diffCollapseUnchanged)
      opened.clear()
      draw()
      // Folding moves everything, so the current change is brought back into sight.
      reveal(blocks[Math.max(at, 0)])
      keep()
    }
  }, 'Collapse unchanged')
  const more = h('button', {
    class: 'more',
    onclick: async () => {
      more.disabled = true
      try {
        chunk = await read(chunk.next!)
        lines.push(...chunk.lines)
        draw()
        colour()
        // The button just pressed is gone; keys must still reach the diff.
        root.focus()
      } catch (error) {
        more.textContent = `Load more lines (failed: ${error instanceof Error ? error.message : error})`
      } finally {
        more.disabled = false
      }
    }
  }, 'Load more lines')
  const language = languageFor(path)
  /** Each side coloured as the file it is, or null while plain. */
  let before: Token[][] | null = null
  let after: Token[][] | null = null

  /** After the first paint, so the diff is readable while this runs. */
  function colour(): void {
    if (!language || chunk.binary) return
    setTimeout(() => {
      const side = (drop: string) => tokenize(lines.filter((line) => line[0] !== drop).map((line) => line.slice(1)), language)
      before = side('+')
      after = side('-')
      if (before && after) draw()
    }, 0)
  }

  /** Changed blocks, to step between. */
  let blocks: HTMLElement[] = []
  let at = -1
  /** Until the person scrolls, presses or types, the view holds its opening place as content arrives. */
  let settled = false
  const settle = () => (settled = true)

  /** A third of the way down, so the lines leading to the change show. Never scrolls sideways. */
  function reveal(row: HTMLElement | undefined): void {
    if (row) body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 3
  }
  function anchor(): void {
    if (settled) return
    if (saved.scroll !== undefined) body.scrollTop = saved.scroll
    else {
      reveal(blocks[0])
      if (blocks.length) at = 0
    }
  }
  /** Late layout, such as a font arriving or the frame being given its size, moves the rows. */
  const resized = new ResizeObserver(anchor)

  function keep(): void {
    const view = { scroll: Math.round(body.scrollTop), opened: [...opened].slice(0, 500) }
    orca.document?.setViewState?.(view)
  }
  body.addEventListener('scroll', keep)

  function step(by: 1 | -1): void {
    if (!blocks.length) return
    at = at < 0 ? (by > 0 ? 0 : blocks.length - 1) : (at + by + blocks.length) % blocks.length
    settle()
    reveal(blocks[at])
  }
  const arrow = (name: 'up' | 'down', title: string, by: 1 | -1) =>
    h('button', { class: 'icon-button', title, 'aria-label': title, hidden: kind === 'file', onclick: () => step(by) },
      icon(name) as unknown as Node)
  const openFile = () => orca.plugin.request('file.open', { repo, path }).catch(fail)

  const root = h(
    'div',
    {
      class: 'diff',
      tabIndex: -1,
      onwheel: settle,
      onpointerdown: settle,
      onkeydown: (event: KeyboardEvent) => {
        settle()
        if (event.key !== 'F7') return
        event.preventDefault()
        step(event.shiftKey ? -1 : 1)
      }
    },
    h('div', { class: 'toolbar' }, h('strong', {}, heading(wanted)), h('span', { class: 'spacer' }),
      arrow('up', 'Previous change (Shift+F7)', -1), arrow('down', 'Next change (F7)', 1), collapse, toggle,
      wanted.openable ? h('button', { onclick: openFile }, 'Open File') : null),
    banner,
    body
  )

  /** A line's text, in spans where its colouring is known. Always text nodes. */
  const painted = (text: string, tokens: Token[] | undefined): (Node | string)[] =>
    tokens ? tokens.map((token) => (token.cls ? h('span', { class: token.cls }, token.text) : token.text)) : [text]
  const number = (side?: DiffSide) => h('td', { class: 'n' }, side ? String(side.n) : '')
  const code = (side: DiffSide | undefined, tokens: Token[][] | null) =>
    h('td', { class: `code ${side ? side.type : 'none'}` }, ...(side ? painted(side.text, tokens?.[side.n - 1]) : []))

  function rows(sideBySide: boolean): Row[] {
    if (sideBySide) {
      return pairLines(lines).map(({ left, right }) => ({
        changed: left?.type === 'del' || right?.type === 'add',
        key: right?.n ?? 0,
        make: () => h('tr', {}, number(left), code(left, before), number(right), code(right, after))
      }))
    }
    // Inline keeps the order git gives: a run of removals, then its additions.
    let old = 0
    let now = 0
    return lines.map((line) => {
      const type = line[0] === '-' ? 'del' : line[0] === '+' ? 'add' : 'ctx'
      if (type !== 'add') old++
      if (type !== 'del') now++
      const [left, right] = [old, now]
      return {
        changed: type !== 'ctx',
        key: right,
        make: () => h('tr', {},
          kind === 'file' ? null : h('td', { class: 'n' }, type === 'add' ? '' : String(left)),
          h('td', { class: 'n' }, type === 'del' ? '' : String(right)),
          h('td', { class: `code ${type}` }, ...painted(line.slice(1), type === 'del' ? before?.[left - 1] : after?.[right - 1])))
      }
    })
  }

  function draw() {
    const sideBySide = settings.diffView === 'Split' && kind === 'diff'
    const folding = settings.diffCollapseUnchanged && kind === 'diff'
    root.classList.toggle('split', sideBySide)
    toggle.textContent = settings.diffView === 'Split' ? 'Inline view' : 'Split view'
    collapse.classList.toggle('on', settings.diffCollapseUnchanged)
    collapse.setAttribute('aria-pressed', String(settings.diffCollapseUnchanged))
    blocks = []
    if (chunk.binary) return body.replaceChildren(h('p', {}, 'Binary or very large file; no text diff.'))
    const table = h('table', {})
    const all = rows(sideBySide)
    const shown = folding ? segments(all.map((row) => row.changed), CONTEXT) : [{ from: 0, to: all.length, hidden: false }]
    for (const { from, to, hidden } of shown) {
      const key = all[from]?.key
      if (hidden && !opened.has(key)) {
        const open = h('button', { onclick: () => (opened.add(key), draw(), keep(), root.focus()) },
          `⋯ ${to - from} unchanged lines hidden`)
        table.append(h('tr', { class: 'fold' }, h('td', { colSpan: sideBySide ? 4 : 3 }, open)))
        continue
      }
      for (let i = from; i < to; i++) {
        const row = all[i].make()
        if (all[i].changed && !all[i - 1]?.changed) blocks.push(row)
        table.append(row)
      }
    }
    // The place among the changes outlives colouring and loading more lines.
    at = Math.min(at, blocks.length - 1)
    // Replacing the table would otherwise let the view jump.
    const was = body.scrollTop
    body.replaceChildren(table)
    if (!lines.length) body.replaceChildren(h('p', {}, kind === 'file' ? 'The file is empty.' : 'No content changes.'))
    if (chunk.next !== null) body.append(more)
    body.scrollTop = was
    resized.disconnect()
    resized.observe(body)
    resized.observe(table)
    anchor()
  }

  document.body.append(root)
  root.focus()
  body.replaceChildren(h('p', {}, 'Loading ...'))
  try {
    settings = await orca.plugin.request('settings.all', {})
    chunk = await read(0)
    lines.push(...chunk.lines)
    // The first change may lie beyond the first piece of a long file.
    while (kind === 'diff' && chunk.next !== null && !lines.some((line) => line[0] !== ' ')) {
      chunk = await read(chunk.next)
      lines.push(...chunk.lines)
    }
    draw()
    void document.fonts?.ready.then(anchor)
    colour()
  } catch (error) {
    body.replaceChildren()
    fail(error)
  }
}
