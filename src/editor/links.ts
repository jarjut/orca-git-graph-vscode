import { h } from './dom.ts'
import { state } from './state.ts'
import type { Span } from './text.ts'

export type LinkActions = {
  open: (url: string) => void
  menu: (event: MouseEvent, target: Pick<Span, 'url' | 'commit'>) => void
  follow: (hash: string) => void
}

let actions: LinkActions | undefined
export const setLinkActions = (next: LinkActions) => (actions = next)

/** The loaded commit a hash in a message means, when it can only mean one. */
export function loadedCommit(hash: string): string | null {
  const found = state.commits.filter((row) => row[0].startsWith(hash))
  return found.length === 1 ? found[0][0] : null
}

/** A link inside a row: clicking it must not also open the commit. */
export function link(node: Node, target: Pick<Span, 'url' | 'commit'>): Node {
  const { url, commit } = target
  return h('span', {
    class: 'link',
    title: url ?? commit,
    onclick: (event: Event) => {
      event.stopPropagation()
      if (url) actions?.open(url)
      else actions?.follow(commit!)
    },
    oncontextmenu: (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
      actions?.menu(event as MouseEvent, target)
    }
  }, node)
}
