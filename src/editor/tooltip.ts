import { h } from './dom.ts'
import { state } from './state.ts'
import type { Reach } from '../shared/protocol.ts'

let box: HTMLElement | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let wanted = ''
const known = new Map<string, Promise<Reach>>()

export function hideTooltip(): void {
  clearTimeout(timer)
  wanted = ''
  box?.remove()
  box = null
}

/** Forget what contained what: the repository may have changed. */
export function forgetReach(): void {
  known.clear()
  hideTooltip()
}

function content(hash: string, reach: Reach): HTMLElement[] {
  const list = (title: string, names: string[]) =>
    names.length ? [h('div', {}, h('b', {}, `${title}: `), names.join(', '))] : []
  return [
    h('div', {}, h('b', {}, `Commit ${hash.slice(0, 8)}`)),
    h('div', {}, reach.inHead ? 'This commit is included in HEAD.' : 'This commit is not included in HEAD.'),
    ...list('Branches', reach.branches),
    ...list('Tags', reach.tags),
    ...list('Stashes', reach.stashes)
  ]
}

/** Shown after the pointer rests on a commit's dot. */
export function showTooltip(hash: string, at: Element): void {
  hideTooltip()
  wanted = hash
  timer = setTimeout(async () => {
    const repo = state.repo!
    let answer = known.get(hash)
    if (!answer) known.set(hash, (answer = orca.plugin.request('commit.reach', { repo, hash })))
    const reach = await answer.catch(() => (known.delete(hash), null))
    if (!reach || wanted !== hash || !at.isConnected) return
    const spot = at.getBoundingClientRect()
    box = h('div', { class: 'tooltip', role: 'tooltip' }, ...content(hash, reach))
    document.body.append(box)
    box.style.left = `${spot.right + 8}px`
    box.style.top = `${Math.min(spot.top - 6, innerHeight - box.offsetHeight - 4)}px`
  }, 350)
}
