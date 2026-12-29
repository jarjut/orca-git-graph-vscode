import { component, webUrl, type IssueLink } from '../shared/config.ts'

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; url?: string; commit?: string }

/** `Name=value; Name2=value2`, the form a simple string setting can hold. */
export function parsePairs(setting: string): [string, string][] {
  return String(setting).split(';').flatMap((entry) => {
    const at = entry.indexOf('=')
    const [name, value] = [entry.slice(0, at).trim(), entry.slice(at + 1).trim()]
    return at > 0 && name && value ? [[name, value] as [string, string]] : []
  })
}

/** Code first, so nothing inside it is read; then the longest emphasis first. */
const MARKS = /`([^`]+)`|\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*|\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<![\w_])__(?=\S)(.+?)(?<=\S)__(?![\w_])|\*(?=[^\s*])(.+?)(?<=[^\s*])\*|(?<![\w_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\w_])/g

/** Emoji shortcodes and, when on, the inline Markdown upstream renders. Text only, never markup. */
export function inline(text: string, options: { markdown: boolean; emoji: ReadonlyMap<string, string> }): Span[] {
  const emoji = (value: string) =>
    value.replace(/:([\w+-]+):/g, (whole, code) => options.emoji.get(code) ?? whole)
  const spans: Span[] = []
  const add = (value: string, style: Omit<Span, 'text'> = {}) => {
    if (!value) return
    if (style.code) return void spans.push({ text: value, ...style })
    // Emphasis may hold code, which keeps its shortcodes there too.
    value.split(/`([^`]+)`/).forEach((part, i) => {
      if (part) spans.push({ text: i % 2 ? part : emoji(part), ...style, ...(i % 2 ? { code: true } : {}) })
    })
  }
  let done = 0
  // With Markdown off, code spans still keep their shortcodes as written.
  for (const match of text.matchAll(options.markdown ? MARKS : /(`[^`]+`)/g)) {
    add(text.slice(done, match.index))
    const [whole, code, both, stars, underscores, star, underscore] = match
    if (!options.markdown) add(whole, { code: true })
    else if (code !== undefined) add(code, { code: true })
    else if (both !== undefined) add(both, { bold: true, italic: true })
    else if (stars ?? underscores) add(stars ?? underscores, { bold: true })
    else add(star ?? underscore, { italic: true })
    done = match.index + whole.length
  }
  add(text.slice(done))
  return options.markdown ? spans : spans.map(({ text }) => ({ text }))
}

export const plain = (spans: Span[]): string => spans.map((span) => span.text).join('')

export type LinkOptions = {
  issue: IssueLink | false | undefined
  /** The full hash of a loaded commit this short or full one names, if any. */
  commit: (hash: string) => string | null
}

type Found = { at: number; end: number; url?: string; commit?: string }

/** Web addresses, issue numbers and commit hashes, in that order of preference where they overlap. */
function links(value: string, { issue, commit }: LinkOptions): Found[] {
  const found: Found[] = []
  const add = (item: Found) => {
    if (found.every((other) => item.end <= other.at || item.at >= other.end)) found.push(item)
  }
  for (const match of value.matchAll(/https?:\/\/[^\s<>"'`]+/g)) {
    // A full stop or bracket after an address is the sentence's, not the address's.
    const url = match[0].replace(/[.,;:!?)\]}]+$/, '')
    if (webUrl(url)) add({ at: match.index, end: match.index + url.length, url })
  }
  if (issue) {
    // A line at a time, and only short ones, so a committed pattern's work stays small.
    let start = 0
    for (const line of value.split('\n')) {
      for (const match of line.length > 1000 ? [] : line.matchAll(new RegExp(issue.regex, 'g'))) {
        if (!match[0]) continue
        const url = issue.url.replace(/\$([1-9])/g, (_, n) => component(match[Number(n)] ?? ''))
        if (webUrl(url)) add({ at: start + match.index, end: start + match.index + match[0].length, url })
      }
      start += line.length + 1
    }
  }
  for (const match of value.matchAll(/\b[0-9a-f]{7,40}\b/g)) {
    const full = commit(match[0])
    if (full) add({ at: match.index, end: match.index + match[0].length, commit: full })
  }
  return found.sort((a, b) => a.at - b.at)
}

/** Cuts spans where their links start and end. Code is left as written. */
export function linkify(spans: Span[], options: LinkOptions): Span[] {
  return spans.flatMap((span) => {
    if (span.code) return [span]
    const out: Span[] = []
    let done = 0
    for (const { at, end, ...target } of links(span.text, options)) {
      if (at > done) out.push({ ...span, text: span.text.slice(done, at) })
      out.push({ ...span, text: span.text.slice(at, end), ...target })
      done = end
    }
    if (done < span.text.length) out.push({ ...span, text: span.text.slice(done) })
    return out
  })
}
