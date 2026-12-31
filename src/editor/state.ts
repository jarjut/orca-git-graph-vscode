import type { RepoConfig } from '../shared/config.ts'
import { DEFAULTS, UNCOMMITTED, type CommitRow, type Prefs, type RefInfo, type Repo, type RepoState, type Review, type Settings, type Stash } from '../shared/protocol.ts'

export const state = {
  repos: [] as Repo[],
  repo: null as string | null,
  settings: DEFAULTS as Settings,
  commits: [] as CommitRow[],
  more: false,
  refs: [] as RefInfo[],
  remotes: [] as string[],
  stashes: [] as Stash[],
  unrelated: new Set<string>(),
  repoConfig: {} as RepoConfig,
  reviews: [] as Review[],
  prefs: { widths: {}, hidden: [], order: null } as Prefs,
  /** Whether `prefs` are this repository's own yet. */
  prefsFor: null as string | null,
  /** Set for a repository opened with nothing remembered: apply the on-load settings. */
  initialise: false,
  /** The workspace this tab's file was written for; palette commands are addressed to it. */
  marker: null as string | null,
  find: { open: false, query: '', caseSensitive: false, regex: false, openDetails: false },
  /** Positions in the rows that match, and which of them is current. */
  matches: [] as number[],
  matchAt: 0,
  /** The second commit of a comparison with `expanded`. */
  compare: null as string | null,
  head: null as string | null,
  branch: null as string | null,
  changes: 0,
  /** null shows all branches. */
  branches: null as string[] | null,
  showRemotes: true,
  expanded: null as string | null,
  scroll: 0,
  /** Folders closed in the details panel, what they belong to, and how far its file list is scrolled. */
  folders: new Set<string>(),
  foldersFor: '',
  filesScroll: 0,
  /** How many commits to read on the next load, so a reopened tab gets its place back. */
  count: 0
}

/** The rows of the table: commits, with Uncommitted Changes on top when there are any. */
export function rows(): CommitRow[] {
  const commits = withStashes(state.commits, state.stashes)
  if (!state.changes) return commits
  const now = Math.floor(Date.now() / 1000)
  const uncommitted: CommitRow = [UNCOMMITTED, state.head ?? '', '*', '', now, now, `Uncommitted Changes (${state.changes})`]
  return [uncommitted, ...commits]
}

/** Puts each stash by its date, never below the commit it was made on. Stashes on unloaded commits are left out. */
export function withStashes(commits: CommitRow[], stashes: Stash[]): CommitRow[] {
  const loaded = new Set(commits.map((row) => row[0]))
  const out = [...commits]
  for (const { hash, base, author, email, date, subject } of stashes) {
    if (!loaded.has(base)) continue
    const at = out.findIndex((row) => row[5] <= date || row[0] === base)
    out.splice(at, 0, [hash, base, author, email, date, date, subject])
  }
  return out
}

/** A workspace name alone says nothing about which project it is once the choices span several. */
export function repoLabel(repo: Repo, all: Repo[]): string {
  const several = new Set(all.map((item) => item.projectId)).size > 1
  return several && repo.project ? `${repo.project} · ${repo.name}` : repo.name
}

/** `origin/a/b` as [remote, branch]. A remote's own name may contain slashes. */
export function splitRemote(name: string): [string, string] {
  const remote = state.remotes.filter((item) => name.startsWith(`${item}/`)).sort((a, b) => b.length - a.length)[0]
    ?? name.slice(0, name.indexOf('/'))
  return [remote, name.slice(remote.length + 1)]
}

/** Keeps the tab's view: Orca unloads the frame on every tab switch. */
export function remember(): void {
  const { repo, branches, showRemotes, expanded, compare, scroll, find } = state
  const count = Math.max(state.commits.length, state.count)
  const { foldersFor, filesScroll } = state
  const view = { repo, branches, showRemotes, expanded, compare, scroll, count, foldersFor, filesScroll, folders: [...state.folders],
    find: { ...find, query: find.query.slice(0, 200) } }
  // Orca refuses more than 16,384 characters.
  if (JSON.stringify(view).length > 16_000) view.folders = []
  if (JSON.stringify(view).length > 16_000) view.branches = null
  orca.document?.setViewState?.(view)
}
