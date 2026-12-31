import { DEFAULTS, type Settings } from './protocol.ts'

/** Kept in the plugin's storage: the manifest takes at most 64 settings, and only simple ones. */
export const EXTRA = [
  'autoRefresh', 'autoCenter', 'detailsLocation', 'diffView', 'diffCollapseUnchanged', 'labelAlignment', 'combineLabels', 'showRemoteHeads', 'showTagOnlyCommits',
  'scrollToHeadOnLoad', 'showCheckedOutBranchOnLoad', 'branchesOnLoad', 'graphColours', 'fileEncoding',
  'showSignatureStatus', 'repoSearchDepth', 'repoOrder', 'showStatusBarItem', 'hiddenMenuItems'
] as const

export type Entry = {
  key: Exclude<keyof Settings, 'hiddenMenuItems'>
  group: string
  label: string
  type: 'bool' | 'int' | 'choice' | 'text'
  options?: string[]
  min?: number
  max?: number
}

const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `CTRL/CMD + ${c}`)
const squash = ['Default', 'Git SQUASH_MSG']
const bool = (key: Entry['key'], group: string, label: string): Entry => ({ key, group, label, type: 'bool' })
const int = (key: Entry['key'], group: string, label: string, min: number, max: number): Entry => ({ key, group, label, type: 'int', min, max })
const choice = (key: Entry['key'], group: string, label: string, options: string[]): Entry => ({ key, group, label, type: 'choice', options })
const text = (key: Entry['key'], group: string, label: string): Entry => ({ key, group, label, type: 'text' })

export const SCHEMA: Entry[] = [
  text('gitPath', 'General', 'Git executable'),
  choice('fileEncoding', 'General', 'File encoding', ['utf8', 'windows-1252', 'iso-8859-15', 'windows-1251', 'koi8-r', 'shift_jis', 'gbk', 'big5', 'euc-kr']),
  int('repoSearchDepth', 'General', 'Search subfolders for repositories, to this depth', 0, 5),
  choice('repoOrder', 'General', 'Repository dropdown order', ['Workspace Full Path', 'Full Path', 'Name']),
  bool('showStatusBarItem', 'General', 'Show the status bar item'),
  bool('autoRefresh', 'General', 'Refresh when the repository changes'),

  int('initialLoad', 'Commits', 'Commits to load first', 1, 1000),
  int('loadMore', 'Commits', 'Commits per Load More', 1, 1000),
  bool('loadMoreAutomatically', 'Commits', 'Load more on scroll'),
  choice('order', 'Commits', 'Commit order', ['date', 'author-date', 'topo']),
  bool('muteMergeCommits', 'Commits', 'Mute merge commits'),
  bool('muteNonAncestors', 'Commits', 'Mute commits that are not ancestors of HEAD'),
  bool('showSignatureStatus', 'Commits', 'Show signature status (runs GPG)'),

  bool('showRemoteBranches', 'Repository', 'Show remote branches'),
  bool('showRemoteHeads', 'Repository', 'Show remote HEADs'),
  bool('showTags', 'Repository', 'Show tags'),
  bool('showTagOnlyCommits', 'Repository', 'Show commits only tags reach'),
  bool('showStashes', 'Repository', 'Show stashes'),
  bool('showUncommittedChanges', 'Repository', 'Show uncommitted changes'),
  bool('showUntrackedFiles', 'Repository', 'Show untracked files'),
  bool('includeReflogs', 'Repository', 'Include commits only reflogs mention'),
  bool('onlyFollowFirstParent', 'Repository', 'Only follow first parent'),
  bool('useMailmap', 'Repository', 'Use .mailmap'),
  bool('fetchAndPrune', 'Repository', 'Prune on fetch'),
  bool('fetchAndPruneTags', 'Repository', 'Prune tags on fetch'),
  bool('signCommits', 'Repository', 'Sign commits'),
  bool('signTags', 'Repository', 'Sign tags'),
  bool('scrollToHeadOnLoad', 'Repository', 'Scroll to HEAD on load'),
  bool('showCheckedOutBranchOnLoad', 'Repository', 'Show the checked out branch on load'),
  text('branchesOnLoad', 'Repository', 'Branches to show on load (names separated by ;)'),

  choice('graphStyle', 'Appearance', 'Graph style', ['rounded', 'angular']),
  text('graphColours', 'Appearance', 'Graph colours (#rrggbb separated by ,)'),
  choice('uncommittedStyle', 'Appearance', 'Uncommitted changes on the graph', ['Open Circle at the Uncommitted Changes', 'Open Circle at the Checked Out Commit']),
  choice('dateFormat', 'Appearance', 'Date format', ['Date & Time', 'Date Only', 'ISO Date & Time', 'ISO Date Only', 'Relative']),
  choice('dateType', 'Appearance', 'Date type', ['Author Date', 'Commit Date']),
  choice('labelAlignment', 'Appearance', 'Ref label alignment', ['Normal', 'Branches (on the left) & Tags (on the right)', 'Branches (aligned to the graph) & Tags (on the right)']),
  bool('combineLabels', 'Appearance', 'Combine local and remote branch labels'),
  bool('showDateColumn', 'Appearance', 'Show Date column'),
  bool('showAuthorColumn', 'Appearance', 'Show Author column'),
  bool('showCommitColumn', 'Appearance', 'Show Commit column'),
  bool('autoCenter', 'Appearance', 'Center the commit details when opened'),
  choice('detailsLocation', 'Appearance', 'Commit details location', ['Inline', 'Docked to Bottom']),
  choice('diffView', 'Appearance', 'Diff layout', ['Split', 'Inline']),
  bool('diffCollapseUnchanged', 'Appearance', 'Collapse unchanged lines in diffs'),
  choice('fileViewType', 'Appearance', 'File view', ['File Tree', 'File List']),
  bool('compactFolders', 'Appearance', 'Compact folders'),
  bool('enhancedAccessibility', 'Appearance', 'Show file status letters'),
  bool('markdown', 'Appearance', 'Render inline Markdown'),
  text('customEmoji', 'Appearance', 'Emoji shortcodes (:code:=emoji; ...)'),
  text('customBranchGlobs', 'Appearance', 'Branch patterns (Name=heads/feature/*; ...)'),
  text('customPrProviders', 'Appearance', 'Pull request providers (Name=$1/...; ...)'),

  choice('addTagType', 'Dialog defaults', 'Add Tag: type', ['Annotated', 'Lightweight']),
  bool('addTagPushToRemote', 'Dialog defaults', 'Add Tag: push to remote'),
  bool('createBranchCheckOut', 'Dialog defaults', 'Create Branch: check out'),
  bool('cherryPickRecordOrigin', 'Dialog defaults', 'Cherry Pick: record origin'),
  bool('cherryPickNoCommit', 'Dialog defaults', 'Cherry Pick: no commit'),
  bool('deleteBranchForceDelete', 'Dialog defaults', 'Delete Branch: force delete'),
  bool('fetchIntoLocalForceFetch', 'Dialog defaults', 'Fetch into Local Branch: force'),
  bool('fetchRemotePrune', 'Dialog defaults', 'Fetch Remote: prune'),
  bool('fetchRemotePruneTags', 'Dialog defaults', 'Fetch Remote: prune tags'),
  bool('mergeNoFastForward', 'Dialog defaults', 'Merge: no fast-forward'),
  bool('mergeSquash', 'Dialog defaults', 'Merge: squash commits'),
  bool('mergeNoCommit', 'Dialog defaults', 'Merge: no commit'),
  choice('mergeSquashMessageFormat', 'Dialog defaults', 'Merge: squash message', squash),
  bool('pullNoFastForward', 'Dialog defaults', 'Pull: no fast-forward'),
  bool('pullSquash', 'Dialog defaults', 'Pull: squash commits'),
  choice('pullSquashMessageFormat', 'Dialog defaults', 'Pull: squash message', squash),
  bool('rebaseIgnoreDate', 'Dialog defaults', 'Rebase: ignore date'),
  bool('rebaseInteractive', 'Dialog defaults', 'Rebase: interactive in a terminal'),
  choice('resetMode', 'Dialog defaults', 'Reset: mode', ['Mixed', 'Soft', 'Hard']),
  choice('resetUncommittedMode', 'Dialog defaults', 'Reset uncommitted: mode', ['Mixed', 'Hard']),
  bool('stashIncludeUntracked', 'Dialog defaults', 'Stash: include untracked'),
  bool('applyStashReinstateIndex', 'Dialog defaults', 'Apply Stash: reinstate index'),
  bool('popStashReinstateIndex', 'Dialog defaults', 'Pop Stash: reinstate index'),
  choice('refSpaceSubstitution', 'Dialog defaults', 'Spaces in ref names', ['None', 'Hyphen', 'Underscore']),

  choice('keyFind', 'Keyboard shortcuts', 'Find', letters),
  choice('keyRefresh', 'Keyboard shortcuts', 'Refresh', letters),
  choice('keyScrollToHead', 'Keyboard shortcuts', 'Scroll to HEAD', letters),
  choice('keyScrollToStash', 'Keyboard shortcuts', 'Scroll to stash', letters)
]

export function validSetting(key: string, value: unknown): boolean {
  if (key === 'hiddenMenuItems') {
    return Array.isArray(value) && value.length <= 200 && value.every((item) => typeof item === 'string' && item.length <= 100)
  }
  const entry = SCHEMA.find((item) => item.key === key)
  if (!entry) return false
  if (entry.type === 'bool') return typeof value === 'boolean'
  if (entry.type === 'int') return Number.isInteger(value) && (value as number) >= entry.min! && (value as number) <= entry.max!
  if (entry.type === 'choice') return entry.options!.includes(value as string)
  return typeof value === 'string' && value.length <= 2000
}

/** Every setting, with the default wherever what is stored would not do. */
export function cleanSettings(raw: Record<string, unknown>): Settings {
  const out: Record<string, unknown> = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS)) {
    let value = raw[key]
    if (key === 'hiddenMenuItems' && Array.isArray(value)) value = value.filter((item) => typeof item === 'string')
    if (value !== undefined && validSetting(key, value)) out[key] = value
  }
  return out as Settings
}
