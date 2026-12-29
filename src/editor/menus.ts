import { splitRemote, state } from './state.ts'
import { prUrl } from '../shared/config.ts'
import type { Action, ArchiveRef, CommitInfo, FileChange, RefInfo, ResetMode, Rev } from '../shared/protocol.ts'

export type Field = {
  key: string
  label: string
  /** `ref` marks a text field that names a branch or tag. */
  /** A checkbox that must be ticked for this one to mean anything. */
  needs?: string
} & ({ type: 'text'; value: string; ref?: boolean; placeholder?: string } | { type: 'check'; value: boolean } | { type: 'select'; value: string; options: [string, string][] })
export type Values = Record<string, string | boolean>
export type Form = { title: string; action: string; fields?: Field[] }

/** What a menu needs from the page. */
export type Ui = {
  form: (form: Form) => Promise<Values | null>
  run: (action: Action) => Promise<void>
  tag: (name: string) => Promise<void>
  copy: (text: string) => Promise<void>
  select: (fullName: string, on: boolean) => void
  /** With `working`, the diff from that commit to the file as it is now. */
  diff: (file: FileChange, working?: string) => Promise<void>
  view: (file: FileChange, hash: string) => Promise<void>
  open: (path: string) => Promise<void>
  scm: () => Promise<void>
  /** Must be reached straight from a click, or Orca refuses to open the browser. */
  openUrl: (url: string) => void
  archive: (ref: ArchiveRef, format: 'zip' | 'tar.gz') => Promise<void>
}
/** `sep` draws a line above the item: the menu's groups. */
export type Item = { label: string; run: () => unknown; sep?: boolean }
const group = <T extends Item>(item: T): T => ({ ...item, sep: true })

const text = (key: string, label: string, value = ''): Field => ({ key, label, type: 'text', value, ref: true })
const check = (key: string, label: string, value: boolean): Field => ({ key, label, type: 'check', value })
const select = (key: string, label: string, options: [string, string][], value = options[0][0]): Field =>
  ({ key, label, type: 'select', options, value })
const remoteField = () => select('remote', 'Remote', state.remotes.map((name): [string, string] => [name, name]))
const short = (hash: string) => hash.slice(0, 8)

/** Asks, and runs what the answer describes. */
function ask(ui: Ui, label: string, form: Form, action: (values: Values) => Action | null): Item {
  return {
    label,
    run: async () => {
      const values = await ui.form(form)
      const wanted = values && action(values)
      if (wanted) await ui.run(wanted)
    }
  }
}

const merge = (ui: Ui, from: Rev, what: string) =>
  ask(ui, 'Merge into current branch...', {
    title: `Are you sure you want to merge ${what} into the current branch?`,
    action: 'Merge',
    fields: [
      check('noFastForward', 'Create a new commit even if fast-forward is possible', state.settings.mergeNoFastForward),
      check('squash', 'Squash commits', state.settings.mergeSquash),
      check('noCommit', 'No commit', state.settings.mergeNoCommit)
    ]
  }, (v) => ({ kind: 'merge', from, noFastForward: !!v.noFastForward, squash: !!v.squash, noCommit: !!v.noCommit }))

const rebase = (ui: Ui, label: string, onto: Rev, what: string) =>
  ask(ui, label, {
    title: `Are you sure you want to rebase the current branch on ${what}?`,
    action: 'Rebase',
    fields: [
      check('ignoreDate', 'Ignore date (not for interactive rebase)', state.settings.rebaseIgnoreDate),
      check('interactive', 'Launch interactive rebase in a new terminal', state.settings.rebaseInteractive)
    ]
  }, (v) => ({ kind: 'rebase', onto, ignoreDate: !!v.ignoreDate, interactive: !!v.interactive }))

/** Every item of every menu, for the settings screen. Select and Unselect are one choice. */
export const MENU_ITEMS: Record<string, string[]> = {
  commit: ['Add Tag...', 'Create Branch...', 'Checkout...', 'Cherry Pick...', 'Revert...', 'Drop...', 'Merge into current branch...',
    'Rebase current branch on this Commit...', 'Reset current branch to this Commit...', 'Copy Commit Hash to Clipboard', 'Copy Commit Subject to Clipboard'],
  branch: ['Checkout Branch', 'Rename Branch...', 'Delete Branch...', 'Merge into current branch...', 'Rebase current branch on Branch...',
    'Push Branch...', 'Create Pull Request...', 'Create Archive', 'Select in Branches Dropdown', 'Copy Branch Name to Clipboard'],
  remote: ['Checkout Branch...', 'Delete Remote Branch...', 'Fetch into local branch...', 'Pull into current branch...', 'Create Pull Request...',
    'Create Archive', 'Select in Branches Dropdown', 'Copy Branch Name to Clipboard'],
  tag: ['View Details', 'Delete Tag...', 'Push Tag...', 'Create Archive', 'Copy Tag Name to Clipboard'],
  stash: ['Apply Stash...', 'Create Branch from Stash...', 'Pop Stash...', 'Drop Stash...', 'Copy Stash Name to Clipboard', 'Copy Stash Hash to Clipboard'],
  uncommitted: ['Stash uncommitted changes...', 'Reset uncommitted changes...', 'Clean untracked files...', 'Open Source Control View'],
  file: ['View Diff', 'View File at this Revision', 'View Diff with Working File', 'Open File', 'Copy Absolute File Path to Clipboard', 'Copy Relative File Path to Clipboard']
}

/** Leaves out what the person hid. A group whose first item goes still gets its line. */
function chosen(menu: string, items: Item[]): Item[] {
  const hidden = new Set(state.settings.hiddenMenuItems)
  const out: Item[] = []
  let line = false
  for (const item of items) {
    line ||= !!item.sep
    if (hidden.has(`${menu}/${item.label.replace(/^Unselect /, 'Select ')}`)) continue
    out.push(line ? { ...item, sep: true } : item)
    line = false
  }
  return out
}

export function commitMenu(hash: string, info: CommitInfo, ui: Ui): Item[] {
  const { settings, remotes } = state
  const name = `commit *${short(hash)}*`
  const isMerge = info.parents.length > 1
  const parentFields = isMerge
    ? [select('parent', 'Parent', info.parents.map((p, i): [string, string] => [String(i + 1), `${short(p.hash)}: ${p.subject}`]))]
    : []
  const parent = (values: Record<string, string | boolean>) => (isMerge ? Number(values.parent) : 0)
  const tagPush: Field[] = remotes.length
    ? [check('push', 'Push to remote', settings.addTagPushToRemote), ...(remotes.length > 1 ? [remoteField()] : [])]
    : []

  return chosen('commit', [
    ask(ui, 'Add Tag...', {
      title: `Add tag to ${name}:`,
      action: 'Add Tag',
      fields: [
        text('name', 'Name'),
        select('type', 'Type', [['annotated', 'Annotated'], ['lightweight', 'Lightweight']], settings.addTagType.toLowerCase()),
        { key: 'message', label: 'Message', type: 'text', value: '', placeholder: 'Optional' },
        ...tagPush
      ]
    }, (v) => (v.name ? {
      kind: 'addTag', hash, name: String(v.name), annotated: v.type === 'annotated', message: String(v.message),
      pushTo: v.push ? String(v.remote ?? remotes[0]) : null
    } : null)),
    ask(ui, 'Create Branch...', {
      title: `Create branch at ${name}:`,
      action: 'Create Branch',
      fields: [text('name', 'Name'), check('checkout', 'Check out', settings.createBranchCheckOut)]
    }, (v) => (v.name ? { kind: 'createBranch', hash, name: String(v.name), checkout: !!v.checkout } : null)),
    group(ask(ui, 'Checkout...', { title: `Are you sure you want to checkout ${name}? This will result in a detached HEAD.`, action: 'Checkout' },
      () => ({ kind: 'checkout', target: { type: 'commit', hash } }))),
    ask(ui, 'Cherry Pick...', {
      title: `Are you sure you want to cherry pick ${name}?`,
      action: 'Cherry Pick',
      fields: [...parentFields, check('recordOrigin', 'Record origin', settings.cherryPickRecordOrigin),
        check('noCommit', 'No commit', settings.cherryPickNoCommit)]
    }, (v) => ({ kind: 'cherryPick', hash, parent: parent(v), recordOrigin: !!v.recordOrigin, noCommit: !!v.noCommit })),
    ask(ui, 'Revert...', { title: `Are you sure you want to revert ${name}?`, action: 'Revert', fields: parentFields },
      (v) => ({ kind: 'revert', hash, parent: parent(v) })),
    ...(info.canDrop
      ? [ask(ui, 'Drop...', { title: `Are you sure you want to permanently drop ${name}?`, action: 'Drop' }, () => ({ kind: 'drop', hash }))]
      : []),
    group(merge(ui, { type: 'commit', hash }, name)),
    rebase(ui, 'Rebase current branch on this Commit...', { type: 'commit', hash }, name),
    ask(ui, 'Reset current branch to this Commit...', {
      title: `Are you sure you want to reset the current branch to ${name}?`,
      action: 'Reset',
      fields: [select('mode', 'Mode', [
        ['soft', 'Soft: keep all changes staged'],
        ['mixed', 'Mixed: keep the working tree, reset the index'],
        ['hard', 'Hard: discard all changes']
      ], settings.resetMode.toLowerCase())]
    }, (v) => ({ kind: 'reset', hash, mode: v.mode as ResetMode })),
    { sep: true, label: 'Copy Commit Hash to Clipboard', run: () => ui.copy(hash) },
    { label: 'Copy Commit Subject to Clipboard', run: () => ui.copy(state.commits.find((row) => row[0] === hash)?.[6] ?? '') }
  ])
}

const archiveItem = (ui: Ui, ref: ArchiveRef): Item => ({
  label: 'Create Archive',
  run: async () => {
    const values = await ui.form({
      title: `Create an archive of *${ref.name}*:`,
      action: 'Create Archive',
      fields: [select('format', 'Format', [['zip', 'ZIP'], ['tar.gz', 'TAR.GZ']])]
    })
    if (values) await ui.archive(ref, values.format as 'zip' | 'tar.gz')
  }
})

/** Empty when the repository has no pull request setup. */
function pullRequestItems(ui: Ui, branch: string, remote?: string): Item[] {
  const pr = state.repoConfig.pr
  // The setup names one source; another remote's branch of the same name is not it.
  if (!pr || (remote !== undefined && remote !== pr.sourceRemote)) return []
  const pushed = state.refs.some((r) => r.kind === 'remote' && r.name === `${pr.sourceRemote}/${branch}`)
  return [{
    label: 'Create Pull Request...',
    run: async () => {
      const values = await ui.form({
        title: `Create a ${pr.provider} pull request for *${branch}*?${pushed ? '' : `\nIt has not been pushed to *${pr.sourceRemote}* yet.`}`,
        action: 'Create Pull Request',
        fields: [{ key: 'destBranch', label: 'Into branch', type: 'text', value: pr.destBranch }]
      })
      const url = values && prUrl({ ...pr, destBranch: String(values.destBranch) }, branch)
      if (url) ui.openUrl(url)
    }
  }]
}

function dropdownItem(ui: Ui, full: string): Item {
  const on = !state.branches?.includes(full)
  return { sep: true, label: `${on ? 'Select' : 'Unselect'} in Branches Dropdown`, run: () => ui.select(full, on) }
}

function branchItems(ui: Ui, name: string): Item[] {
  const current = name === state.branch
  const rev: Rev = { type: 'branch', name }
  const onRemotes = state.remotes.filter((remote) => state.refs.some((r) => r.kind === 'remote' && r.name === `${remote}/${name}`))
  return [
    ...(current ? [] : [{ label: 'Checkout Branch', run: () => ui.run({ kind: 'checkout', target: { type: 'branch', name } }) }]),
    ask(ui, 'Rename Branch...', { title: `Rename branch *${name}* to:`, action: 'Rename', fields: [text('to', 'New name', name)] },
      (v) => (v.to && v.to !== name ? { kind: 'renameBranch', name, to: String(v.to) } : null)),
    ...(current ? [] : [
      ask(ui, 'Delete Branch...', {
        title: `Are you sure you want to delete the branch *${name}*?`,
        action: 'Delete',
        fields: [
          check('force', 'Force delete', state.settings.deleteBranchForceDelete),
          ...(onRemotes.length ? [check('onRemotes', `Also delete it on ${onRemotes.join(', ')}`, false)] : [])
        ]
      }, (v) => ({ kind: 'deleteBranch', name, force: !!v.force, remotes: v.onRemotes ? onRemotes : [] })),
      merge(ui, rev, `branch *${name}*`),
      rebase(ui, 'Rebase current branch on Branch...', rev, `branch *${name}*`)
    ]),
    ...(state.remotes.length ? [ask(ui, 'Push Branch...', {
      title: `Push branch *${name}*:`,
      action: 'Push',
      fields: [
        remoteField(),
        check('setUpstream', 'Set upstream', true),
        select('force', 'Mode', [['none', 'Normal'], ['lease', 'Force with lease'], ['force', 'Force']])
      ]
    }, (v) => ({ kind: 'pushBranch', name, remote: String(v.remote), setUpstream: !!v.setUpstream, force: v.force as 'none' }))] : []),
    ...pullRequestItems(ui, name),
    archiveItem(ui, { type: 'branch', name }),
    dropdownItem(ui, `refs/heads/${name}`),
    { sep: true, label: 'Copy Branch Name to Clipboard', run: () => ui.copy(name) }
  ]
}

function remoteItems(ui: Ui, full: string): Item[] {
  const [remote, branch] = splitRemote(full)
  const hasLocal = branch !== state.branch && state.refs.some((r) => r.kind === 'head' && r.name === branch)
  return [
    ask(ui, 'Checkout Branch...', {
      title: `Create a local branch from *${full}*:`, action: 'Checkout Branch', fields: [text('name', 'Name', branch)]
    }, (v) => (v.name ? { kind: 'checkout', target: { type: 'remote', remote: full, local: String(v.name) } } : null)),
    ask(ui, 'Delete Remote Branch...', { title: `Are you sure you want to delete the branch *${branch}* on *${remote}*?`, action: 'Delete' },
      () => ({ kind: 'deleteRemoteBranch', remote, branch })),
    ...(hasLocal ? [ask(ui, 'Fetch into local branch...', {
      title: `Fetch *${full}* into the local branch *${branch}*:`,
      action: 'Fetch',
      fields: [check('force', 'Force fetch', state.settings.fetchIntoLocalForceFetch)]
    }, (v) => ({ kind: 'fetchIntoLocal', remote, branch, force: !!v.force }))] : []),
    ask(ui, 'Pull into current branch...', {
      title: `Are you sure you want to pull *${full}* into the current branch?`,
      action: 'Pull',
      fields: [
        check('noFastForward', 'Create a new commit even if fast-forward is possible', state.settings.pullNoFastForward),
        check('squash', 'Squash commits', state.settings.pullSquash)
      ]
    }, (v) => ({ kind: 'pull', remote, branch, noFastForward: !!v.noFastForward, squash: !!v.squash })),
    ...pullRequestItems(ui, branch, remote),
    archiveItem(ui, { type: 'remote', name: full }),
    dropdownItem(ui, `refs/remotes/${full}`),
    { sep: true, label: 'Copy Branch Name to Clipboard', run: () => ui.copy(full) }
  ]
}

function tagItems(ui: Ui, ref: RefInfo): Item[] {
  const { name } = ref
  const { remotes } = state
  return [
    ...(ref.annotated ? [{ label: 'View Details', run: () => ui.tag(name) }] : []),
    ask(ui, 'Delete Tag...', {
      title: `Are you sure you want to delete the tag *${name}*?`,
      action: 'Delete',
      fields: remotes.length ? [select('remote', 'Also delete on', [['', 'No remote'], ...remotes.map((r): [string, string] => [r, r])])] : []
    }, (v) => ({ kind: 'deleteTag', name, remote: String(v.remote ?? '') || null })),
    ...(remotes.length ? [ask(ui, 'Push Tag...', { title: `Push tag *${name}*:`, action: 'Push', fields: [remoteField()] },
      (v) => ({ kind: 'pushTag', name, remote: String(v.remote) }))] : []),
    archiveItem(ui, { type: 'tag', name }),
    { sep: true, label: 'Copy Tag Name to Clipboard', run: () => ui.copy(name) }
  ]
}

export function refMenu(ref: RefInfo, ui: Ui): Item[] {
  if (ref.kind === 'head') return chosen('branch', branchItems(ui, ref.name))
  // A remote's HEAD is a pointer to another branch: nothing to do to it.
  if (ref.kind === 'remote') return ref.name.endsWith('/HEAD') ? [] : chosen('remote', remoteItems(ui, ref.name))
  return chosen('tag', tagItems(ui, ref))
}

export function uncommittedMenu(ui: Ui): Item[] {
  const { settings } = state
  return chosen('uncommitted', [
    ask(ui, 'Stash uncommitted changes...', {
      title: 'Stash uncommitted changes',
      action: 'Stash',
      fields: [
        { key: 'message', label: 'Message', type: 'text', value: '', placeholder: 'Optional' },
        check('includeUntracked', 'Include untracked', settings.stashIncludeUntracked)
      ]
    }, (v) => ({ kind: 'stash', message: String(v.message), includeUntracked: !!v.includeUntracked })),
    ask(ui, 'Reset uncommitted changes...', {
      title: 'Reset all uncommitted changes to HEAD?',
      action: 'Reset',
      fields: [select('mode', 'Mode', [
        ['mixed', 'Mixed: keep the working tree, reset the index'],
        ['hard', 'Hard: discard all changes']
      ], settings.resetUncommittedMode.toLowerCase())]
    }, (v) => ({ kind: 'resetUncommitted', mode: v.mode as 'mixed' | 'hard' })),
    ask(ui, 'Clean untracked files...', {
      title: 'Permanently delete all untracked files? Ignored files are kept.',
      action: 'Clean',
      fields: [check('directories', 'Clean untracked directories', false)]
    }, (v) => ({ kind: 'clean', directories: !!v.directories })),
    { sep: true, label: 'Open Source Control View', run: () => ui.scm() }
  ])
}

export function stashMenu(hash: string, name: string, ui: Ui): Item[] {
  const { settings } = state
  const reinstate = (value: boolean) => check('reinstateIndex', 'Reinstate index', value)
  return chosen('stash', [
    ask(ui, 'Apply Stash...', { title: `Are you sure you want to apply *${name}*?`, action: 'Apply', fields: [reinstate(settings.applyStashReinstateIndex)] },
      (v) => ({ kind: 'stashApply', hash, reinstateIndex: !!v.reinstateIndex })),
    ask(ui, 'Create Branch from Stash...', { title: `Create a branch from *${name}*:`, action: 'Create Branch', fields: [text('name', 'Name')] },
      (v) => (v.name ? { kind: 'stashBranch', hash, name: String(v.name) } : null)),
    ask(ui, 'Pop Stash...', { title: `Are you sure you want to pop *${name}*?`, action: 'Pop', fields: [reinstate(settings.popStashReinstateIndex)] },
      (v) => ({ kind: 'stashPop', hash, reinstateIndex: !!v.reinstateIndex })),
    ask(ui, 'Drop Stash...', { title: `Are you sure you want to permanently drop *${name}*?`, action: 'Drop' }, () => ({ kind: 'stashDrop', hash })),
    { sep: true, label: 'Copy Stash Name to Clipboard', run: () => ui.copy(name) },
    { label: 'Copy Stash Hash to Clipboard', run: () => ui.copy(hash) }
  ])
}

/** `shown` is the newer side of what the panel lists: a commit, or `*` for the working tree. */
export function fileMenu(file: FileChange, shown: string, ui: Ui): Item[] {
  const at = file.at ?? shown
  const there = file.status !== 'D'
  const committed = there && at !== '*'
  return chosen('file', [
    { label: 'View Diff', run: () => ui.diff(file) },
    ...(committed ? [
      { label: 'View File at this Revision', run: () => ui.view(file, at) },
      { label: 'View Diff with Working File', run: () => ui.diff(file, at) }
    ] : []),
    ...(there ? [{ label: 'Open File', run: () => ui.open(file.path) }] : []),
    { sep: true, label: 'Copy Absolute File Path to Clipboard', run: () => ui.copy(`${state.repo}/${file.path}`) },
    { label: 'Copy Relative File Path to Clipboard', run: () => ui.copy(file.path) }
  ])
}
