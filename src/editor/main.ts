import { fail, mountApp, refresh, restoreScroll, resume, takeIntent } from './app.ts'
import { h } from './dom.ts'
import { state } from './state.ts'
import { CSS } from './style.ts'
import '../shared/protocol.ts'

document.head.append(h('style', {}, CSS))
mountApp()

/** The launcher command writes the repository's path into the file; a tab from the + menu is empty. */
function markedRepo(text: string): string | undefined {
  try {
    return JSON.parse(text).repo
  } catch {
    return undefined
  }
}

try {
  const doc = await orca.document!.get()
  const saved = (orca.document!.getViewState?.() ?? {}) as Partial<typeof state>
  const context = await orca.host.call('workspace.readContext')
  const marker = doc.content.kind === 'text' ? markedRepo(doc.content.text) : undefined
  const answer = await orca.plugin.request('repos.list', { context, ...(marker ? { marker } : {}) })
  state.repos = answer.repos
  state.marker = marker ?? answer.current
  state.settings = answer.settings
  state.repo = answer.repos.some((repo) => repo.path === saved.repo) ? saved.repo! : answer.current
  state.branches = saved.branches ?? null
  // Nothing remembered for this tab: the on-load settings decide.
  state.initialise = saved.repo === undefined
  state.showRemotes = saved.showRemotes ?? answer.settings.showRemoteBranches
  state.expanded = saved.expanded ?? null
  state.compare = saved.compare ?? null
  if (saved.find) Object.assign(state.find, saved.find)
  state.count = saved.count ?? 0
  state.scroll = saved.scroll ?? 0
  await refresh()
  if (saved.scroll) restoreScroll(saved.scroll)
  await resume()
  // A tab already open is told; one just opened asks.
  orca.plugin.on?.('intent', () => void takeIntent().catch(fail))
  await takeIntent()
} catch (error) {
  fail(error)
}
