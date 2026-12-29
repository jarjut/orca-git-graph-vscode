import { h } from './dom.ts'
import { changeStarts, languageFor, tokenize, type Token } from './highlight.ts'
import { icon } from './icons.ts'
import { pairLines, type DiffSide } from './diffrows.ts'
import { closeTop, overlay } from './popup.ts'
import { state } from './state.ts'

let split = true

export type DiffRequest = {
  /** `file` shows one revision; `diff` shows what changed. */
  kind: 'diff' | 'file'
  hash: string
  base?: string
  path: string
  oldPath?: string
}

export async function showDiff(wanted: DiffRequest, title: string, openFile?: () => void): Promise<void> {
  const { kind, hash, base, path, oldPath } = wanted
  const read = (offset: number) =>
    kind === 'file'
      ? orca.plugin.request('file.show', { repo: state.repo!, hash, path, offset })
      : orca.plugin.request('commit.diff', {
        repo: state.repo!, hash, path, offset,
        ...(base ? { base } : {}), ...(oldPath ? { oldPath } : {})
      })
  let chunk = await read(0)
  const lines = [...chunk.lines]
  const body = h('div', { class: 'body' })
  const toggle = h('button', { hidden: kind === 'file', onclick: () => ((split = !split), draw()) })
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
      if (before && after && root.isConnected) draw()
    }, 0)
  }

  /** Changed blocks, to step between. */
  let blocks: Element[] = []
  let at = -1
  function step(by: 1 | -1): void {
    if (!blocks.length) return
    at = at < 0 ? (by > 0 ? 0 : blocks.length - 1) : (at + by + blocks.length) % blocks.length
    blocks[at].scrollIntoView({ block: 'center' })
  }
  const arrow = (name: 'up' | 'down', title: string, by: 1 | -1) =>
    h('button', { class: 'icon-button', title, 'aria-label': title, hidden: kind === 'file', onclick: () => step(by) },
      icon(name) as unknown as Node)

  const root = h(
    'div',
    {
      class: 'diff',
      tabIndex: -1,
      onkeydown: (event: KeyboardEvent) => {
        if (event.key !== 'F7') return
        event.preventDefault()
        step(event.shiftKey ? -1 : 1)
      }
    },
    h('div', { class: 'toolbar' }, h('strong', {}, title), h('span', { class: 'spacer' }),
      arrow('up', 'Previous change (Shift+F7)', -1), arrow('down', 'Next change (F7)', 1), toggle,
      openFile ? h('button', { onclick: openFile }, 'Open File') : null,
      h('button', { onclick: () => closeTop() }, 'Close')),
    body
  )

  /** A line's text, in spans where its colouring is known. Always text nodes. */
  const painted = (text: string, tokens: Token[] | undefined): (Node | string)[] =>
    tokens ? tokens.map((token) => (token.cls ? h('span', { class: token.cls }, token.text) : token.text)) : [text]
  const number = (side?: DiffSide) => h('td', { class: 'n' }, side ? String(side.n) : '')
  const code = (side: DiffSide | undefined, tokens: Token[][] | null) =>
    h('td', { class: `code ${side ? side.type : 'none'}` }, ...(side ? painted(side.text, tokens?.[side.n - 1]) : []))
  function draw() {
    const sideBySide = split && kind === 'diff'
    root.classList.toggle('split', sideBySide)
    toggle.textContent = split ? 'Inline view' : 'Split view'
    if (chunk.binary) return body.replaceChildren(h('p', {}, 'Binary or very large file; no text diff.'))
    const table = h('table', {})
    blocks = []
    const starts = new Set(changeStarts(lines))
    if (sideBySide) {
      let changing = false
      for (const { left, right } of pairLines(lines)) {
        const row = h('tr', {}, number(left), code(left, before), number(right), code(right, after))
        const changed = left?.type === 'del' || right?.type === 'add'
        if (changed && !changing) blocks.push(row)
        changing = changed
        table.append(row)
      }
    } else {
      // Inline keeps the order git gives: a run of removals, then its additions.
      let old = 0
      let now = 0
      for (const [i, line] of lines.entries()) {
        const type = line[0] === '-' ? 'del' : line[0] === '+' ? 'add' : 'ctx'
        if (type !== 'add') old++
        if (type !== 'del') now++
        const tokens = type === 'del' ? before?.[old - 1] : after?.[now - 1]
        const row = h('tr', {},
          kind === 'file' ? null : h('td', { class: 'n' }, type === 'add' ? '' : String(old)),
          h('td', { class: 'n' }, type === 'del' ? '' : String(now)),
          h('td', { class: `code ${type}` }, ...painted(line.slice(1), tokens)))
        if (starts.has(i)) blocks.push(row)
        table.append(row)
      }
    }
    // The place among the changes outlives colouring and loading more lines.
    at = Math.min(at, blocks.length - 1)
    body.replaceChildren(table)
    if (!lines.length) body.replaceChildren(h('p', {}, kind === 'file' ? 'The file is empty.' : 'No content changes.'))
    if (chunk.next !== null) body.append(more)
  }
  draw()
  overlay(root)
  root.focus()
  colour()
}
