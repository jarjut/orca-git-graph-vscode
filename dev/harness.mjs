// Runs the real editor and worker in an ordinary browser, with a stand-in for Orca.
// Usage: node dev/harness.mjs <repository> [port]. Orca never loads this file.
// A change opens in Orca as a tab; here, visit /?doc=<the path editor.open is logged with>.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { resolve, sep } from 'node:path'
import activate from '../src/worker/main.ts'
import { assertInput, assertReply } from '../test/orca-json.ts'

const root = resolve(import.meta.dirname, '..')
const repo = resolve(process.argv[2] ?? '.')
const port = Number(process.argv[3] ?? 4177)
const row = { id: `dev::${repo}`, kind: 'worktree', name: 'dev', path: repo, branch: 'main', hostId: null }
const context = { workspaceId: row.id, branch: 'main', displayName: 'dev', terminals: [] }
const results = {
  'workspace.list': { workspaces: [row], truncated: false },
  'workspace.readContext': context,
  'settings.get': { settings: JSON.parse(process.env.HARNESS_SETTINGS ?? '{}') },
  'editor.open': { opened: true },
  'terminal.create': { terminalId: 'dev-terminal' },
  'terminal.focus': { focused: true },
  'commands.run': { ran: true }
}
const handlers = new Map()
const stored = new Map()
activate({
  storage: {
    get: async (key) => stored.get(key) ?? null, set: async (key, value) => void stored.set(key, value),
    delete: async (key) => void stored.delete(key), keys: async () => [...stored.keys()],
    onDidChange: () => ({})
  },
  host: {
    call: async (name, params) => {
      if (name === 'terminal.create') console.log(`terminal: ${params.command}`)
      if (name === 'editor.open' || name === 'commands.run') console.log(`${name} ${JSON.stringify(params)}`)
      return results[name]
    }
  },
  commands: { register: () => {} },
  panels: { handle: (name, handler) => handlers.set(name, handler), post: () => {} },
  settings: { set: async (key, value) => (results['settings.get'].settings[key] = value) }
})

const page = (theme, text) => {
  const [bg, fg, card, muted, border, accent] =
    theme === 'light'
      ? ['#ffffff', '#171717', '#fafafa', '#6b6b6b', '#e2e2e2', '#efefef']
      : ['#1b1b1b', '#e8e8e8', '#242424', '#8f8f8f', '#343434', '#2c2c2c']
  const vars = {
    background: bg, foreground: fg, card, 'card-foreground': fg, popover: card, 'popover-foreground': fg,
    muted: accent, 'muted-foreground': muted, border, input: border, accent, 'accent-foreground': fg,
    secondary: accent, 'secondary-foreground': fg, primary: '#3b82f6', 'primary-foreground': '#fff',
    destructive: '#b3372f', 'destructive-foreground': '#fff', radius: '6px', 'font-sans': 'sans-serif', 'font-mono': 'monospace'
  }
  const css = Object.entries(vars).map(([name, value]) => `--orca-${name}:${value}`).join(';')
  return `<!doctype html><html class="${theme === 'light' ? 'light' : 'dark'}"><meta charset="utf-8"><title>orca-git-graph-vscode harness</title><style>:root{${css}}</style>
<body><script>
const slot = 'view:' + location.search
let view = JSON.parse(sessionStorage[slot] || 'null')
window.orca = {
  document: {
    get: async () => ({ version: 1, readOnly: false, content: { kind: 'text', text: ${JSON.stringify(text).replaceAll('<', '\\u003c')} } }),
    getViewState: () => view,
    setViewState: (next) => (sessionStorage[slot] = JSON.stringify((view = next)))
  },
  host: { call: async (method, params) => {
    if (method === 'workspace.readContext') return ${JSON.stringify(context)}
    // Stand-ins that record what Orca would have been asked to do.
    ;(window.hostCalls ??= []).push({ method, ...params, data: params?.data && params.data.byteLength })
    return method === 'files.saveAs' ? { status: 'saved' } : { opened: true }
  } },
  plugin: { request: async (name, input) => {
    // Checked before JSON.stringify drops what Orca would refuse.
    const bad = (v) => v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ||
      (v !== null && typeof v === 'object' && Object.values(v).some(bad))
    if (input !== undefined && bad(input)) throw new Error(name + ' was sent a non-JSON value')
    const reply = await fetch('/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, input }) })
    const { output, error } = await reply.json()
    if (error) throw new Error(error)
    return output
  } }
}
</script><script type="module" src="/src/editor/main.ts"></script>`
}

createServer(async (request, response) => {
  const send = (status, type, body) => response.writeHead(status, { 'content-type': type }).end(body)
  const url = new URL(request.url, 'http://localhost')
  // /rpc can change the repository, so only this page may call it.
  if (request.headers.host !== `127.0.0.1:${port}`) return send(403, 'text/plain', 'forbidden')
  try {
    if (url.pathname === '/rpc') {
      if (request.headers['content-type'] !== 'application/json') return send(415, 'text/plain', 'json only')
      let body = ''
      for await (const part of request) body += part
      const { name, input } = JSON.parse(body)
      try {
        const output = await handlers.get(name)(input, { signal: AbortSignal.timeout(120_000) })
        // Orca refuses replies that JSON.stringify would quietly repair.
        assertReply(name, output)
        return send(200, 'application/json', JSON.stringify({ output }))
      } catch (error) {
        return send(200, 'application/json', JSON.stringify({ error: error.message }))
      }
    }
    if (url.pathname === '/') {
      const doc = url.searchParams.get('doc')
      const file = doc ? resolve(repo, doc) : null
      if (file && !file.startsWith(resolve(repo, '.git-graph-vscode') + sep)) return send(404, 'text/plain', 'not found')
      return send(200, 'text/html', page(url.searchParams.get('theme'), file ? await readFile(file, 'utf8') : ''))
    }
    const file = resolve(root, `.${url.pathname}`)
    if (!file.startsWith(resolve(root, 'src') + sep)) return send(404, 'text/plain', 'not found')
    return send(200, 'text/javascript', stripTypeScriptTypes(await readFile(file, 'utf8')))
  } catch (error) {
    return send(500, 'text/plain', String(error))
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/  (${repo})`))
