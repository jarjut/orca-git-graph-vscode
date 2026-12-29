import { h } from './dom.ts'
import { icon, type IconName } from './icons.ts'
import { state } from './state.ts'

export type FindActions = {
  /** The query or an option changed. */
  search: () => void
  step: (by: 1 | -1) => void
  close: () => void
}

/** The box in the top right corner. It is built once; `count` is kept up to date from outside. */
export function findWidget(actions: FindActions) {
  const input = h('input', { type: 'text', placeholder: 'Find', spellcheck: false, 'aria-label': 'Find' })
  const count = h('span', { class: 'count' })
  const toggle = (label: Node | string, title: string, key: 'caseSensitive' | 'regex' | 'openDetails') => {
    const button = h('button', {
      class: 'icon-button', title, 'aria-label': title,
      onclick: () => {
        state.find[key] = !state.find[key]
        sync()
        actions.search()
      }
    }, label)
    return { button, key }
  }
  const toggles = [
    toggle('Aa', 'Match Case', 'caseSensitive'),
    toggle('.*', 'Use Regular Expression', 'regex'),
    toggle(icon('eye') as unknown as Node, 'Open the Commit Details of each result', 'openDetails')
  ]
  const tool = (name: IconName, title: string, onclick: () => void) =>
    h('button', { class: 'icon-button', title, 'aria-label': title, onclick }, icon(name) as unknown as Node)
  const root = h('div', { class: 'find', hidden: true, role: 'search' },
    input, ...toggles.map((item) => item.button), count,
    tool('up', 'Previous match (Shift+Enter)', () => actions.step(-1)),
    tool('down', 'Next match (Enter)', () => actions.step(1)),
    tool('close', 'Close (Escape)', actions.close))

  function sync() {
    root.hidden = !state.find.open
    if (input.value !== state.find.query) input.value = state.find.query
    for (const { button, key } of toggles) button.classList.toggle('on', state.find[key])
  }
  input.addEventListener('input', () => {
    state.find.query = input.value
    actions.search()
  })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') actions.step(event.shiftKey ? -1 : 1)
  })
  return { root, count, sync, focus: () => (input.focus(), input.select()) }
}
