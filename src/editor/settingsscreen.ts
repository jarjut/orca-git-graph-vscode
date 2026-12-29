import { SCHEMA, type Entry } from '../shared/settings.ts'
import { h } from './dom.ts'
import { icon } from './icons.ts'
import { MENU_ITEMS } from './menus.ts'
import { overlay } from './popup.ts'
import { state } from './state.ts'
import type { Settings } from '../shared/protocol.ts'

export type ScreenActions = {
  put: (key: string, value: unknown) => Promise<Settings>
  addRepository: () => Promise<void>
  removeRepository: (path: string) => Promise<void>
  fail: (error: unknown) => void
}

const MENU_NAMES: Record<string, string> = {
  commit: 'Commit', branch: 'Local branch', remote: 'Remote branch', tag: 'Tag', stash: 'Stash',
  uncommitted: 'Uncommitted Changes', file: 'File'
}

/** Every setting of the plugin, including those Orca's own screen has no room for. */
export function allSettings(actions: ScreenActions): void {
  const body = h('div', { class: 'settings-body' })
  const root = h('div', { class: 'settings', role: 'dialog', 'aria-label': 'Git Graph Settings' })
  const close = overlay(root)
  root.append(h('div', { class: 'settings-head' }, h('strong', {}, 'Git Graph Settings'),
    h('button', { class: 'icon-button', title: 'Close', 'aria-label': 'Close', onclick: () => close() }, icon('close') as unknown as Node)), body)

  const put = (key: string, value: unknown) => actions.put(key, value).catch(actions.fail)

  function control(entry: Entry): HTMLElement {
    const value = state.settings[entry.key]
    if (entry.type === 'bool') {
      const box = h('input', { type: 'checkbox', checked: value as boolean, 'data-key': entry.key })
      box.addEventListener('change', () => put(entry.key, box.checked))
      return box
    }
    if (entry.type === 'choice') {
      const select = h('select', { 'data-key': entry.key }, ...entry.options!.map((option) => h('option', { value: option }, option)))
      select.value = String(value)
      select.addEventListener('change', () => put(entry.key, select.value))
      return select
    }
    const input = h('input', { type: entry.type === 'int' ? 'number' : 'text', value: String(value), 'data-key': entry.key, spellcheck: false })
    // On change, not on every key: half a path or number is not a setting.
    input.addEventListener('change', () => put(entry.key, entry.type === 'int' ? Number(input.value) : input.value))
    return input
  }

  const section = (title: string, ...content: Node[]) => h('section', {}, h('h3', {}, title), ...content)
  const row = (label: string, ...content: Node[]) => h('label', { class: 'setting' }, h('span', {}, label), ...content)

  function menuBoxes(): HTMLElement[] {
    return Object.entries(MENU_ITEMS).map(([menu, items]) =>
      h('details', {}, h('summary', {}, `${MENU_NAMES[menu]} menu`), ...items.map((label) => {
        const id = `${menu}/${label}`
        const box = h('input', { type: 'checkbox', checked: !state.settings.hiddenMenuItems.includes(id), 'data-key': id })
        box.addEventListener('change', () => {
          const rest = state.settings.hiddenMenuItems.filter((item) => item !== id)
          put('hiddenMenuItems', box.checked ? rest : [...rest, id])
        })
        return row(label, box)
      })))
  }

  function repositories(): HTMLElement[] {
    return [
      h('table', {}, ...state.repos.map((repo) => h('tr', {},
        h('td', {}, repo.name), h('td', { class: 'url' }, repo.path),
        h('td', {}, h('div', { class: 'buttons' }, repo.kind === 'added'
          ? h('button', { onclick: () => actions.removeRepository(repo.path).then(draw, actions.fail) }, 'Remove')
          : repo.kind ?? 'workspace'))))),
      h('button', { onclick: () => actions.addRepository().then(draw, actions.fail) }, 'Add Git Repository...')
    ]
  }

  function draw(): void {
    const groups = [...new Set(SCHEMA.map((entry) => entry.group))]
    body.replaceChildren(
      section('Repositories', ...repositories()),
      ...groups.map((group) => section(group, ...SCHEMA.filter((e) => e.group === group).map((e) => row(e.label, control(e))))),
      section('Context menu items', ...menuBoxes()))
  }
  draw()
}
