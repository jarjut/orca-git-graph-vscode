import { EMOJI } from './emoji.ts'
import { h } from './dom.ts'
import { state } from './state.ts'
import { link, loadedCommit } from './links.ts'
import { inline, linkify, parsePairs, plain, type Span } from './text.ts'

let cached: { from: string; map: ReadonlyMap<string, string> } | undefined
/** The built-in shortcodes plus the person's own, which may be written with or without colons. */
function emoji(): ReadonlyMap<string, string> {
  const from = state.settings.customEmoji
  if (cached?.from !== from) {
    const own = parsePairs(from).map(([code, value]) => [code.replace(/^:|:$/g, ''), value] as [string, string])
    cached = { from, map: new Map([...EMOJI, ...own]) }
  }
  return cached.map
}

const spans = (text: string): Span[] => inline(text, { markdown: state.settings.markdown, emoji: emoji() })

/** What the person sees, for tooltips and search. */
export const shown = (text: string): string => plain(spans(text))

/** Repository text with emoji and emphasis, built from text nodes only. */
export function rich(text: string): Node[] {
  const linked = linkify(spans(text), { issue: state.repoConfig.issue, commit: loadedCommit })
  return linked.map((span) => {
    if (span.code) return h('code', {}, span.text)
    let node: Node = document.createTextNode(span.text)
    if (span.italic) node = h('i', {}, node)
    if (span.bold) node = h('b', {}, node)
    return span.url || span.commit ? link(node, span) : node
  })
}

/** Wraps what `re` finds in the element's text in <mark>. */
export function highlight(element: Element, re: RegExp): void {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  for (const node of texts) {
    const value = node.data
    const parts: Node[] = []
    let done = 0
    for (const match of value.matchAll(re)) {
      parts.push(document.createTextNode(value.slice(done, match.index)), h('mark', {}, match[0]))
      done = match.index + match[0].length
    }
    if (parts.length) node.replaceWith(...parts, document.createTextNode(value.slice(done)))
  }
}
