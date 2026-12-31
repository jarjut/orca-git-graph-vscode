import { fail, mountApp, refresh, restoreScroll, resume, takeIntent } from './app.ts'
import { mountDiff } from './diffview.ts'
import { h } from './dom.ts'
import { state } from './state.ts'
import { CSS } from './style.ts'
import type { DiffTarget } from '../shared/protocol.ts'

document.head.append(h('style', {}, CSS))

/** The worker writes a change into the file of a diff tab. */
function markedDiff(text: string): DiffTarget | undefined {
  try {
    const marker = JSON.parse(text)
    return marker['git-graph-vscode-diff'] === 1 ? marker.target : undefined
  } catch {
    return undefined
  }
}

/** The launcher command writes the repository's path into the file; a tab from the + menu is empty. */
function markedRepo(text: string): string | undefined {
  try {
    return JSON.parse(text).repo
  } catch {
    return undefined
  }
}

async function mountGraph(text: string): Promise<void> {
  mountApp()
  try {
    const saved = (orca.document!.getViewState?.() ?? {}) as Partial<typeof state>
    const context = await orca.host.call('workspace.readContext')
    const marker = markedRepo(text)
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
    state.folders = new Set((saved.folders ?? []) as Iterable<string>)
    state.foldersFor = saved.foldersFor ?? ''
    state.filesScroll = saved.filesScroll ?? 0
    await refresh()
    if (saved.scroll) restoreScroll(saved.scroll)
    await resume()
    // A tab already open is told; one just opened asks.
    orca.plugin.on?.('intent', () => void takeIntent().catch(fail))
    await takeIntent()
  } catch (error) {
    fail(error)
  }
}

const doc = await orca.document!.get()
const text = doc.content.kind === 'text' ? doc.content.text : ''
const target = markedDiff(text)
if (target) await mountDiff(target)
else await mountGraph(text)
