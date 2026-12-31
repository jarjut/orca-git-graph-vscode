import type { RepoConfig } from './config.ts'
/** The contract between the editor frame and the worker. */

export const UNCOMMITTED = '*'

export type Order = 'date' | 'author-date' | 'topo'
export type LogOptions = {
  offset: number
  limit: number
  order: Order
  /** null shows every branch; otherwise full names such as `refs/heads/main`. */
  branches: string[] | null
  showRemotes: boolean
  showTags: boolean
  firstParent: boolean
  useMailmap: boolean
  /** More commits to walk from when every branch is shown: the commits stashes sit on. */
  extra?: string[]
  /** Also walk from commits only the reflogs still name, when every branch is shown. */
  reflogs?: boolean
  /** False leaves out commits that only tags reach. */
  tagCommits?: boolean
}
/** `base` is the commit the stash was made on. */
export type Stash = { hash: string; base: string; author: string; email: string; date: number; subject: string }
/** hash, parents (space separated), author, email, author date, commit date, subject */
export type CommitRow = [string, string, string, string, number, number, string]
export type RefInfo = { kind: 'head' | 'remote' | 'tag'; name: string; hash: string; annotated?: boolean }
export type RepoState = { head: string | null; branch: string | null; changes: number }
/** One workspace. `name` is the workspace's, which Orca takes from its branch by default. */
export type Repo = {
  id: string; name: string; path: string; branch: string | null; project: string | null; projectId: string | null
  /** Set for a repository that is not itself a workspace. */
  kind?: 'submodule' | 'nested' | 'added'
}

export type FileChange = {
  status: 'A' | 'M' | 'D' | 'R' | 'U'
  path: string
  oldPath?: string
  added: number | null
  removed: number | null
  /** The commit that holds this file when it is not the one on show: a stash's untracked files. */
  at?: string
}
export type Detail = {
  hash: string
  parents: string[]
  author: string
  email: string
  authorDate: number
  committer: string
  committerEmail: string
  commitDate: number
  message: string
  files: FileChange[]
  /** Set when `files` are the changes from this commit instead of from the parent. */
  base?: string
}
export type DiffChunk = { lines: string[]; next: number | null; binary: boolean }
/** What a diff tab shows; the worker writes it into the file the tab opens. */
export type DiffTarget = {
  repo: string
  /** `file` shows one revision; `diff` shows what changed. */
  kind: 'diff' | 'file'
  hash: string
  base?: string
  path: string
  oldPath?: string
  /** Offer Open File: the path is in the working tree as far as the change says. */
  openable: boolean
}
export type CheckoutTarget =
  | { type: 'branch'; name: string }
  | { type: 'commit'; hash: string }
  | { type: 'remote'; remote: string; local: string }

export type Rev =
  | { type: 'commit'; hash: string }
  | { type: 'branch'; name: string }
  | { type: 'remote'; name: string }
export type ResetMode = 'soft' | 'mixed' | 'hard'
/** One thing the person asked for in a dialog. `parent` is 0 unless the commit is a merge. */
export type Action =
  | { kind: 'checkout'; target: CheckoutTarget }
  | { kind: 'fetch' }
  | { kind: 'addTag'; hash: string; name: string; annotated: boolean; message: string; pushTo: string | null }
  | { kind: 'deleteTag'; name: string; remote: string | null }
  | { kind: 'pushTag'; name: string; remote: string }
  | { kind: 'createBranch'; hash: string; name: string; checkout: boolean }
  | { kind: 'renameBranch'; name: string; to: string }
  | { kind: 'deleteBranch'; name: string; force: boolean; remotes: string[] }
  | { kind: 'deleteRemoteBranch'; remote: string; branch: string }
  | { kind: 'pushBranch'; name: string; remote: string; setUpstream: boolean; force: 'none' | 'lease' | 'force' }
  | { kind: 'fetchIntoLocal'; remote: string; branch: string; force: boolean }
  | { kind: 'pull'; remote: string; branch: string; noFastForward: boolean; squash: boolean }
  | { kind: 'merge'; from: Rev; noFastForward: boolean; squash: boolean; noCommit: boolean }
  | { kind: 'rebase'; onto: Rev; ignoreDate: boolean; interactive: boolean }
  | { kind: 'cherryPick'; hash: string; parent: number; recordOrigin: boolean; noCommit: boolean }
  | { kind: 'revert'; hash: string; parent: number }
  | { kind: 'drop'; hash: string }
  | { kind: 'reset'; hash: string; mode: ResetMode }
  | { kind: 'stash'; message: string; includeUntracked: boolean }
  | { kind: 'resetUncommitted'; mode: 'mixed' | 'hard' }
  | { kind: 'clean'; directories: boolean }
  | { kind: 'addRemote'; name: string; url: string; pushUrl: string; fetch: boolean }
  | { kind: 'editRemote'; name: string; to: string; url: string; pushUrl: string }
  | { kind: 'deleteRemote'; name: string }
  | { kind: 'fetchRemote'; name: string; prune: boolean; pruneTags: boolean }
  | { kind: 'stashApply'; hash: string; reinstateIndex: boolean }
  | { kind: 'stashPop'; hash: string; reinstateIndex: boolean }
  | { kind: 'stashDrop'; hash: string }
  | { kind: 'stashBranch'; hash: string; name: string }

export const DEFAULTS = {
  gitPath: 'git',
  initialLoad: 300,
  loadMore: 100,
  loadMoreAutomatically: true,
  order: 'date' as Order,
  showRemoteBranches: true,
  showTags: true,
  showUncommittedChanges: true,
  showUntrackedFiles: true,
  muteMergeCommits: true,
  onlyFollowFirstParent: false,
  useMailmap: false,
  fetchAndPrune: false,
  fetchAndPruneTags: false,
  graphStyle: 'rounded',
  dateFormat: 'Date & Time',
  dateType: 'Author Date',
  fileViewType: 'File Tree',
  compactFolders: true,
  addTagType: 'Annotated',
  addTagPushToRemote: false,
  createBranchCheckOut: false,
  cherryPickRecordOrigin: false,
  cherryPickNoCommit: false,
  deleteBranchForceDelete: false,
  fetchIntoLocalForceFetch: false,
  mergeNoFastForward: true,
  mergeSquash: false,
  mergeNoCommit: false,
  mergeSquashMessageFormat: 'Default',
  pullNoFastForward: false,
  pullSquash: false,
  pullSquashMessageFormat: 'Default',
  rebaseIgnoreDate: true,
  rebaseInteractive: false,
  resetMode: 'Mixed',
  showStashes: true,
  uncommittedStyle: 'Open Circle at the Uncommitted Changes',
  enhancedAccessibility: false,
  stashIncludeUntracked: true,
  applyStashReinstateIndex: false,
  popStashReinstateIndex: false,
  resetUncommittedMode: 'Mixed',
  keyFind: 'CTRL/CMD + F',
  keyRefresh: 'CTRL/CMD + R',
  keyScrollToHead: 'CTRL/CMD + H',
  keyScrollToStash: 'CTRL/CMD + S',
  markdown: true,
  customEmoji: '',
  customBranchGlobs: '',
  muteNonAncestors: false,
  includeReflogs: false,
  autoRefresh: true,
  autoCenter: true,
  detailsLocation: 'Inline',
  diffView: 'Split',
  diffCollapseUnchanged: false,
  labelAlignment: 'Normal',
  combineLabels: true,
  showRemoteHeads: true,
  showTagOnlyCommits: true,
  scrollToHeadOnLoad: false,
  showCheckedOutBranchOnLoad: false,
  branchesOnLoad: '',
  graphColours: '',
  fileEncoding: 'utf8',
  showSignatureStatus: false,
  repoSearchDepth: 0,
  repoOrder: 'Workspace Full Path',
  showStatusBarItem: true,
  /** `menu/label` pairs left out of the context menus. */
  hiddenMenuItems: [] as string[],
  fetchRemotePrune: false,
  fetchRemotePruneTags: false,
  customPrProviders: '',
  showDateColumn: true,
  showAuthorColumn: true,
  showCommitColumn: true,
  refSpaceSubstitution: 'None',
  signCommits: false,
  signTags: false
}
export type Settings = typeof DEFAULTS

export type ViewRequest = {
  repo: string
  offset: number
  limit: number
  branches: string[] | null
  showRemotes: boolean
}
/** `kind annotated hash name`: strings, so thousands of refs stay under Orca's object limit. */
export type PackedRef = string
export function packRef(ref: RefInfo): PackedRef {
  return `${ref.kind} ${ref.annotated ? 1 : 0} ${ref.hash} ${ref.name}`
}
export function unpackRef(packed: PackedRef): RefInfo {
  const [kind, annotated, hash, name] = packed.split(' ')
  return { kind: kind as RefInfo['kind'], name, hash, ...(annotated === '1' ? { annotated: true } : {}) }
}
export type Reach = { inHead: boolean; branches: string[]; tags: string[]; stashes: string[] }
export type Column = 'graph' | 'date' | 'author' | 'commit'
/** What a repository's table looks like. `order` null follows the setting. */
export type Prefs = {
  widths: Partial<Record<Column, number>>; hidden: Column[]; order: Order | null
  /** Unset follows the setting. */
  fileView?: 'File Tree' | 'File List'
}
/** `left` are the files not looked at yet. `base` is null for a review of one commit. */
export type Review = { key: string; repo: string; hash: string; base: string | null; left: string[]; updated: number }
/** `refs` and `stashes` come with the first page only. */
export type ViewData = {
  commits: CommitRow[]; more: boolean; refs: PackedRef[]; refsTruncated: boolean; state: RepoState; remotes: string[]; stashes: Stash[]
  /** Commits of this page that HEAD does not have, when they are to be muted. */
  unrelated: string[]
  /** The repository's effective configuration; on the first page only. */
  config: RepoConfig
}
/** `status` is git's `%G?` letter, or `none`, or `skipped` when the repository names its own checker. */
export type Signature = { status: string; signer: string; key: string }
export type RemoteInfo = { name: string; url: string; pushUrl: string }
/** `local` is what the person chose, `file` what the repository ships; `config` is what applies. */
export type ConfigView = {
  local: RepoConfig
  file: RepoConfig
  config: RepoConfig
  /** What applies without the person's own choices: the file over the settings. */
  inherited: RepoConfig
  hasFile: boolean
  remotes: RemoteInfo[]
  /** Pull request providers: name and URL template. */
  providers: [string, string][]
}
export type ArchiveRef = { type: 'branch' | 'remote' | 'tag'; name: string }
export type CommitInfo = { parents: { hash: string; subject: string }[]; canDrop: boolean }
export type TagDetail = { name: string; hash: string; tagger: string; email: string; date: number; message: string }
/** `terminal`: the failure was a sign-in that a terminal can answer. */
export type ActionResult = { done: false } | { done: true; error?: string; terminal?: boolean }

export type Requests = {
  'repos.list': {
    input: { context: { workspaceId?: string; branch: string; displayName: string } | null; marker?: string }
    output: { repos: Repo[]; current: string | null; settings: Settings }
  }
  'view.load': { input: ViewRequest; output: ViewData }
  /** `base` compares two commits; `stash` adds the untracked files a stash took. */
  'commit.detail': { input: { repo: string; hash: string; base?: string; stash?: boolean }; output: Detail }
  'commit.diff': {
    input: { repo: string; hash: string; base?: string; path: string; oldPath?: string; offset: number }
    output: DiffChunk
  }
  'commit.info': { input: { repo: string; hash: string }; output: CommitInfo }
  'tag.detail': { input: { repo: string; name: string }; output: TagDetail }
  'action.start': { input: { repo: string; action: Action }; output: { id: string } }
  'action.wait': { input: { id: string }; output: ActionResult }
  'action.current': { input: { repo: string }; output: { id: string | null } }
  /** Without an action, what is left of the last one that failed. */
  'action.terminal': { input: { repo: string; action?: Action }; output: { opened: true } }
  'file.show': { input: { repo: string; hash: string; path: string; offset: number }; output: DiffChunk }
  /** Opens, or focuses, the tab of one change. `reviewKey` marks its file as seen there. */
  'diff.open': { input: { target: DiffTarget; reviewKey?: string }; output: { opened: true } }
  'file.open': { input: { repo: string; path: string }; output: { opened: true } }
  'scm.open': { input: Record<string, never>; output: { ran: true } }
  'review.list': { input: { repo: string }; output: Review[] }
  'review.start': { input: { repo: string; hash: string; base?: string; stash?: boolean }; output: Review }
  'review.seen': { input: { repo: string; key: string; path: string }; output: { ok: true } }
  /** Without a key, every review of the repository. */
  'review.end': { input: { repo: string; key?: string }; output: { ok: true } }
  'commit.reach': { input: { repo: string; hash: string }; output: Reach }
  'prefs.get': { input: { repo: string }; output: Prefs }
  'prefs.set': { input: { repo: string; prefs: Prefs }; output: Prefs }
  'config.get': { input: { repo: string }; output: ConfigView }
  'config.set': { input: { repo: string; local: RepoConfig }; output: ConfigView }
  'config.export': { input: { repo: string }; output: { path: string } }
  'archive.create': { input: { repo: string; ref: ArchiveRef; format: 'zip' | 'tar.gz' }; output: { id: string; name: string; size: number } }
  'archive.chunk': { input: { id: string; offset: number }; output: { data: string; next: number | null } }
  'settings.all': { input: Record<string, never>; output: Settings }
  'settings.put': { input: { key: string; value: unknown }; output: Settings }
  'view.initial': { input: { repo: string }; output: { branches: string[] | null } }
  'commit.signature': { input: { repo: string; hash: string }; output: Signature }
  'repos.add': { input: { path: string; current: string | null }; output: { ok: true } }
  'repos.remove': { input: { path: string }; output: { ok: true } }
  /** What a palette command asked the tab to do, handed out once. */
  'intent.take': { input: { repo: string }; output: { name: string | null } }
  'repo.fingerprint': { input: { repo: string }; output: { value: string } }
  'tab.open': { input: Record<string, never>; output: { opened: boolean } }
}

// Types `plugin.request` in the frame and `panels.handle` in the worker.
declare module 'orca' {
  interface PluginRequests extends Requests {}
}

declare module 'orca' {
  interface PluginPanelEvents {
    intent: { name: string }
  }
}
