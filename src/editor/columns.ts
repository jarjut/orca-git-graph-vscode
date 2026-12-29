import { h } from './dom.ts'
import { menu } from './popup.ts'
import { state } from './state.ts'
import type { Column, Order, Prefs } from '../shared/protocol.ts'

const WIDTHS = { date: 128, author: 128, commit: 80 }
const TITLES: Record<Column, string> = { graph: 'Graph', date: 'Date', author: 'Author', commit: 'Commit' }
const ORDERS: [Order, string][] = [['date', 'Commit Timestamp Order'], ['author-date', 'Author Timestamp Order'], ['topo', 'Topological Order']]

export const visible = (column: 'date' | 'author' | 'commit') => !state.prefs.hidden.includes(column)

/** The grid for the header and every row. Fixed columns give way before the table overflows. */
export function columnTemplate(prefs: Prefs, graphWidth: number): string {
  const track = (width: number) => `minmax(40px, ${width}px)`
  return [
    track(prefs.widths.graph ?? graphWidth),
    'minmax(120px, 1fr)',
    ...(['date', 'author', 'commit'] as const)
      .filter((column) => !prefs.hidden.includes(column))
      .map((column) => track(prefs.widths[column] ?? WIDTHS[column]))
  ].join(' ')
}

export type HeaderActions = {
  /** Widths or visibility changed: redraw. */
  changed: () => void
  /** Keep what `state.prefs` now says. `reload` when the commits must be read again. */
  save: (reload?: boolean) => void
}

let held = false
/** True while a column is being resized. */
export const dragging = () => held

/** A handle that sets one column's width. The graph grows rightwards, the others leftwards. */
function handle(column: Column, actions: HeaderActions): HTMLElement {
  return h('span', {
    class: `resize ${column === 'graph' ? 'right' : 'left'}`,
    onpointerdown: (event: PointerEvent) => {
      event.preventDefault()
      const box = (event.target as HTMLElement).parentElement!.getBoundingClientRect()
      // The window, not the handle: a redraw may replace the header under the pointer.
      const move = (to: PointerEvent) => {
        const wanted = column === 'graph' ? to.clientX - box.left : box.right - to.clientX
        state.prefs.widths[column] = Math.round(Math.min(800, Math.max(40, wanted)))
        actions.changed()
      }
      const up = () => {
        held = false
        removeEventListener('pointermove', move)
        removeEventListener('pointerup', up)
        removeEventListener('pointercancel', up)
        actions.changed()
        actions.save()
      }
      held = true
      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
      addEventListener('pointercancel', up)
    }
  })
}

/** Right-click on the header: which columns, and in what order the commits come. */
function headerMenu(event: MouseEvent, order: Order, actions: HeaderActions): void {
  event.preventDefault()
  const mark = (on: boolean, label: string) => `${on ? '✓' : '\u2003'} ${label}`
  menu(event.clientX, event.clientY, [
    ...(['date', 'author', 'commit'] as const).map((column) => ({
      label: mark(visible(column), TITLES[column]),
      run: () => {
        state.prefs.hidden = visible(column)
          ? [...state.prefs.hidden, column]
          : state.prefs.hidden.filter((item) => item !== column)
        actions.changed()
        actions.save()
      }
    })),
    ...ORDERS.map(([value, label], i) => ({
      sep: i === 0,
      label: mark(order === value, label),
      run: () => {
        state.prefs.order = value
        actions.save(true)
      }
    }))
  ])
}

export function headerCells(actions: HeaderActions): HTMLElement[] {
  const cell = (column: Column | 'description') =>
    h('div', { class: column, oncontextmenu: (e: Event) => headerMenu(e as MouseEvent, state.prefs.order ?? state.settings.order, actions) },
      column === 'description' ? 'Description' : TITLES[column],
      column === 'description' ? null : handle(column, actions))
  return [cell('graph'), cell('description'), ...(['date', 'author', 'commit'] as const).filter(visible).map(cell)]
}
