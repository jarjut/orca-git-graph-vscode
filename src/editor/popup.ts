import { h } from './dom.ts'
import type { Form, Values } from './menus.ts'

let closers: (() => void)[] = []

function layer(node: HTMLElement, onClose: () => void = () => {}): () => void {
  document.body.append(node)
  const close = () => {
    if (!closers.includes(close)) return
    closers = closers.filter((item) => item !== close)
    node.remove()
    onClose()
  }
  closers.push(close)
  return close
}

/** True while a menu, dialog or overlay is up: keys belong to it. */
export const layered = (): boolean => closers.length > 0

/** Closes the newest menu, dialog or overlay. False when none is open. */
export function closeTop(): boolean {
  const close = closers.at(-1)
  close?.()
  return !!close
}

export function overlay(node: HTMLElement): () => void {
  return layer(node)
}

/** Focuses the first item; arrows then move through them, and Enter or Space presses one. */
export function arrows(list: HTMLElement, selector: string): void {
  const items = [...list.querySelectorAll<HTMLElement>(selector)]
  items[0]?.focus({ preventScroll: true })
  list.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) return event.target.click()
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLElement)
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
  })
}

export function menu(x: number, y: number, items: { label: string; run: () => void; sep?: boolean }[]): void {
  if (!items.length) return
  const list = h('div', { class: 'menu', role: 'menu' })
  const shade = h('div', { class: 'shade' }, list)
  const close = layer(shade)
  list.append(
    ...items.flatMap((item, i) => [
      ...(item.sep && i ? [h('hr')] : []),
      h('button', { role: 'menuitem', onclick: () => (close(), item.run()) }, item.label)
    ])
  )
  shade.addEventListener('pointerdown', (event) => event.target === shade && close())
  arrows(list, 'button')
  list.style.left = `${Math.min(x, innerWidth - list.offsetWidth - 4)}px`
  list.style.top = `${Math.min(y, innerHeight - list.offsetHeight - 4)}px`
}

/** A small dialog. Enter submits, Escape cancels. Resolves null when cancelled. */
export function form(options: Form, spaces = 'None'): Promise<Values | null> {
  return new Promise((resolve) => {
    let answer: Values | null = null
    const read: [string, () => string | boolean][] = []
    let first: HTMLElement | null = null
    // Two columns, label and control, as siblings in one grid.
    const rows = (options.fields ?? []).flatMap((field, i) => {
      const id = `field-${i}`
      const label = h('label', { htmlFor: id }, `${field.label}:`)
      if (field.type === 'check') {
        const box = h('input', { id, type: 'checkbox', checked: field.value })
        read.push([field.key, () => box.checked])
        return [label, box]
      }
      let control: HTMLInputElement | HTMLSelectElement
      if (field.type === 'select') {
        control = h('select', { id }, ...field.options.map(([value, text]) => h('option', { value }, text)))
        control.value = field.value
      } else {
        const input = h('input', { id, value: field.value, spellcheck: false, placeholder: field.placeholder ?? '' })
        if (field.ref && spaces !== 'None') {
          input.addEventListener('input', () => {
            const at = input.selectionStart
            input.value = input.value.replace(/ /g, spaces === 'Hyphen' ? '-' : '_')
            input.setSelectionRange(at, at)
          })
        }
        control = input
        first ??= input
      }
      read.push([field.key, () => control.value.trim()])
      return [label, control]
    })
    // A box that depends on another is off, and unavailable, until that one is ticked.
    for (const [i, field] of (options.fields ?? []).entries()) {
      if (!field.needs) continue
      const own = rows[i * 2 + 1] as HTMLInputElement
      const other = rows[(options.fields ?? []).findIndex((f) => f.key === field.needs) * 2 + 1] as HTMLInputElement
      const follow = () => {
        own.disabled = !other.checked
        if (own.disabled) own.checked = false
      }
      other.addEventListener('change', follow)
      follow()
    }
    const ok = h('button', { type: 'submit' }, options.action)
    const node = h(
      'form',
      { class: 'dialog', role: 'dialog' },
      // Names between asterisks are set apart.
      h('p', {}, ...options.title.split('*').map((part, i) => (i % 2 ? h('b', {}, h('i', {}, part)) : part))),
      rows.length ? h('div', { class: 'fields' }, ...rows) : null,
      h('div', { class: 'buttons' }, ok, h('button', { type: 'button', onclick: () => close() }, 'Cancel'))
    )
    const close = layer(h('div', { class: 'shade clear' }, node), () => resolve(answer))
    node.addEventListener('submit', (event) => {
      event.preventDefault()
      answer = Object.fromEntries(read.map(([key, value]) => [key, value()]))
      close()
    })
    ;((first as HTMLElement | null) ?? ok).focus()
  })
}

/** A brief confirmation that takes no focus and no click. */
export function toast(text: string): void {
  document.querySelector('.toast')?.remove()
  const node = h('div', { class: 'toast', role: 'status' }, text)
  document.body.append(node)
  setTimeout(() => node.remove(), 1600)
}

/** Text to read, or to select and copy by hand. */
export function show(title: string, text: string): void {
  const body = h('textarea', { value: text, readOnly: true, rows: Math.min(14, text.split('\n').length + 1), cols: 70 })
  const node = h('div', { class: 'dialog', role: 'dialog' }, h('p', {}, title), body,
    h('div', { class: 'buttons' }, h('button', { onclick: () => close() }, 'Close')))
  const close = layer(h('div', { class: 'shade dim' }, node))
  body.select()
}

/** The box shown while git runs. Dismissing it does not stop git. */
export function progress(text: string, spinner: Node): () => void {
  const node = h('div', { class: 'dialog progress', role: 'status' }, h('div', { class: 'status' }, spinner, text),
    h('div', { class: 'buttons' }, h('button', { onclick: () => close() }, 'Dismiss')))
  const close = layer(h('div', { class: 'shade clear' }, node))
  return close
}

/** Read-only detail, such as an annotated tag. */
export function details(title: string, ...body: Node[]): void {
  const done = h('button', { onclick: () => close() }, 'Close')
  const node = h('div', { class: 'dialog', role: 'dialog' }, h('p', {}, title), h('div', { class: 'text' }, ...body),
    h('div', { class: 'buttons' }, done))
  const close = layer(h('div', { class: 'shade clear' }, node))
  done.focus()
}
