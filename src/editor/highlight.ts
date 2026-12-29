import hljs from '../vendor/highlight/index.js'

/** A run of text and highlight.js's class for it, if any. */
export type Token = { text: string; cls?: string }

/** Past these, colouring could keep the tab busy for longer than it is worth. */
const MAX_CHARS = 150_000
const MAX_LINES = 5000
const MAX_LINE = 500
/** Some grammars take quadratic time on a long unbroken word, as in minified or encoded data. */
const LONG_WORD = /[\w$]{101}/
/** The script grammars take quadratic time over very many `<tag>`-like openings, as they look for JSX. */
const MAX_TAGS = 4000

const BY_EXTENSION: Record<string, string> = {
  sh: 'bash', bash: 'bash', zsh: 'bash', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', cs: 'csharp', css: 'css',
  dart: 'dart', go: 'go', graphql: 'graphql', gql: 'graphql', java: 'java', js: 'javascript', jsx: 'javascript',
  mjs: 'javascript', cjs: 'javascript', json: 'json', kt: 'kotlin', kts: 'kotlin', less: 'less', lua: 'lua', md: 'markdown', m: 'objectivec',
  mm: 'objectivec', pl: 'perl', php: 'php', ps1: 'powershell', properties: 'properties', py: 'python', r: 'r', rb: 'ruby', rs: 'rust',
  scala: 'scala', scss: 'scss', sql: 'sql', swift: 'swift', ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  vb: 'vbnet', xml: 'xml', html: 'xml', htm: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml', yml: 'yaml', yaml: 'yaml'
}
const BY_NAME: Record<string, string> = { dockerfile: 'dockerfile', makefile: 'makefile', gemfile: 'ruby', rakefile: 'ruby' }

export function languageFor(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return BY_NAME[name] ?? (dot > 0 ? BY_EXTENSION[name.slice(dot + 1)] ?? null : null)
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" }

/**
 * highlight.js answers with HTML. Repository text must never be given to the page as markup, so the
 * answer is read back into plain text and class names: only its spans and five entities occur.
 */
function parse(html: string): Token[][] {
  const lines: Token[][] = [[]]
  const classes: (string | undefined)[] = []
  for (const [, open, close, run] of html.matchAll(/<span class="([^"]*)">|(<\/span>)|([^<]+)/g)) {
    // Nested spans without a class of their own, such as an embedded language, keep the outer colour.
    if (open !== undefined) classes.push(open.split(' ').find((c) => c.startsWith('hljs-')) ?? classes.at(-1))
    else if (close) classes.pop()
    else {
      const cls = classes.at(-1)
      run.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name) => ENTITIES[name]).split('\n').forEach((text, i) => {
        if (i) lines.push([])
        if (text) lines.at(-1)!.push(cls ? { text, cls } : { text })
      })
    }
  }
  return lines
}

/** Tokens for each of these lines of one file, or null when it is not to be coloured. */
export function tokenize(lines: string[], language: string): Token[][] | null {
  if (!hljs.getLanguage(language) || lines.length > MAX_LINES) return null
  let size = 0
  for (const line of lines) if (line.length > MAX_LINE || (size += line.length) > MAX_CHARS || LONG_WORD.test(line)) return null
  if ((language === 'javascript' || language === 'typescript') &&
    lines.reduce((count, line) => count + (line.match(/<[A-Za-z/]/g)?.length ?? 0), 0) > MAX_TAGS) return null
  // The whole file at once: a comment or string may run over many lines.
  return parse(hljs.highlight(lines.join('\n'), { language, ignoreIllegals: true }).value)
}

/** Where each run of changed lines begins, as positions among the diff's lines. */
export function changeStarts(lines: string[]): number[] {
  const changed = (line: string | undefined) => line !== undefined && line[0] !== ' '
  return lines.flatMap((line, i) => (changed(line) && !changed(lines[i - 1]) ? [i] : []))
}
