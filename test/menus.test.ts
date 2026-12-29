import { assert, test } from 'orca/testing'
import { commitMenu, fileMenu, MENU_ITEMS, refMenu, stashMenu, uncommittedMenu, type Field, type Ui } from '../src/editor/menus.ts'
import { state } from '../src/editor/state.ts'
import { BUILTIN } from '../src/shared/config.ts'
import { DEFAULTS, type Action, type RefInfo } from '../src/shared/protocol.ts'

const H = 'b'.repeat(40)
function setup(answers: Record<string, string | boolean> = {}, cancel = false) {
  Object.assign(state, {
    repoConfig: {}, settings: DEFAULTS, branch: 'main', remotes: ['origin', 'up/x'], branches: null, commits: [[H, '', 'Ayu', 'a@b', 0, 0, 'subject']],
    refs: [
      { kind: 'head', name: 'main', hash: H }, { kind: 'head', name: 'side', hash: H },
      { kind: 'remote', name: 'origin/side', hash: H }, { kind: 'remote', name: 'up/x/topic', hash: H }
    ]
  })
  const ran: Action[] = []
  const copied: string[] = []
  const viewed: string[][] = []
  const scm: true[] = []
  const opened: string[] = []
  const archived: unknown[] = []
  const ui: Ui = {
    openUrl: (url) => void opened.push(url),
    archive: async (of, format) => void archived.push([of, format]),
    diff: async (file, working) => void viewed.push(working ? ['working', working] : ['diff', file.path]),
    view: async (_file, hash) => void viewed.push(['view', hash]),
    open: async (path) => void viewed.push(['open', path]),
    scm: async () => void scm.push(true),
    // Accepts every dialog as it opens, except for the fields a test overrides.
    form: async ({ fields = [] }: { fields?: Field[] }) =>
      cancel ? null : Object.fromEntries(fields.map((f) => [f.key, answers[f.key] ?? f.value])),
    run: async (action) => void ran.push(action),
    tag: async () => {},
    copy: async (text) => void copied.push(text),
    select: () => {}
  }
  return { ui, ran, copied, viewed, scm, opened, archived }
}
const labels = (items: { label: string }[]) => items.map((item) => item.label)
const choose = async (items: { label: string; run: () => unknown }[], label: string) =>
  items.find((item) => item.label === label)!.run()
const info = { parents: [{ hash: 'p', subject: 'one' }], canDrop: true }
const merged = { parents: [{ hash: 'p', subject: 'one' }, { hash: 'q', subject: 'two' }], canDrop: false }
const ref = (kind: RefInfo['kind'], name: string, annotated = false): RefInfo => ({ kind, name, hash: H, annotated })

test('menus list what the wiki lists, in order, under the same conditions', () => {
  const { ui } = setup()
  assert.deepEqual(labels(commitMenu(H, info, ui)), [
    'Add Tag...', 'Create Branch...', 'Checkout...', 'Cherry Pick...', 'Revert...', 'Drop...',
    'Merge into current branch...', 'Rebase current branch on this Commit...', 'Reset current branch to this Commit...',
    'Copy Commit Hash to Clipboard', 'Copy Commit Subject to Clipboard'
  ])
  assert.equal(labels(commitMenu(H, merged, ui)).includes('Drop...'), false)
  assert.deepEqual(labels(refMenu(ref('head', 'side'), ui)), [
    'Checkout Branch', 'Rename Branch...', 'Delete Branch...', 'Merge into current branch...',
    'Rebase current branch on Branch...', 'Push Branch...', 'Create Archive', 'Select in Branches Dropdown', 'Copy Branch Name to Clipboard'
  ])
  assert.deepEqual(labels(refMenu(ref('head', 'main'), ui)), [
    'Rename Branch...', 'Push Branch...', 'Create Archive', 'Select in Branches Dropdown', 'Copy Branch Name to Clipboard'
  ])
  assert.deepEqual(labels(refMenu(ref('remote', 'origin/side'), ui)), [
    'Checkout Branch...', 'Delete Remote Branch...', 'Fetch into local branch...', 'Pull into current branch...',
    'Create Archive', 'Select in Branches Dropdown', 'Copy Branch Name to Clipboard'
  ])
  assert.equal(labels(refMenu(ref('remote', 'up/x/topic'), ui)).includes('Fetch into local branch...'), false)
  assert.deepEqual(labels(refMenu(ref('tag', 'v1', true), ui)), ['View Details', 'Delete Tag...', 'Push Tag...', 'Create Archive', 'Copy Tag Name to Clipboard'])
  assert.deepEqual(labels(refMenu(ref('tag', 'light'), ui)), ['Delete Tag...', 'Push Tag...', 'Create Archive', 'Copy Tag Name to Clipboard'])
  state.remotes = []
  assert.equal(labels(refMenu(ref('tag', 'v1'), ui)).includes('Push Tag...'), false)
})

test('accepting each dialog unchanged asks for the documented defaults', async () => {
  const { ui, ran, copied } = setup({ name: 'n' })
  const commit = commitMenu(H, info, ui)
  for (const item of commit) await item.run()
  assert.deepEqual(ran, [
    { kind: 'addTag', hash: H, name: 'n', annotated: true, message: '', pushTo: null },
    { kind: 'createBranch', hash: H, name: 'n', checkout: false },
    { kind: 'checkout', target: { type: 'commit', hash: H } },
    { kind: 'cherryPick', hash: H, parent: 0, recordOrigin: false, noCommit: false },
    { kind: 'revert', hash: H, parent: 0 },
    { kind: 'drop', hash: H },
    { kind: 'merge', from: { type: 'commit', hash: H }, noFastForward: true, squash: false, noCommit: false },
    { kind: 'rebase', onto: { type: 'commit', hash: H }, ignoreDate: true, interactive: false },
    { kind: 'reset', hash: H, mode: 'mixed' }
  ])
  assert.deepEqual(copied, [H, 'subject'])
})

test('branch, remote and tag dialogs', async () => {
  const { ui, ran } = setup()
  await choose(refMenu(ref('head', 'side'), ui), 'Delete Branch...')
  await choose(refMenu(ref('head', 'side'), ui), 'Push Branch...')
  await choose(refMenu(ref('head', 'side'), ui), 'Rename Branch...')
  await choose(refMenu(ref('remote', 'up/x/topic'), ui), 'Pull into current branch...')
  await choose(refMenu(ref('remote', 'origin/side'), ui), 'Fetch into local branch...')
  await choose(refMenu(ref('remote', 'up/x/topic'), ui), 'Delete Remote Branch...')
  await choose(refMenu(ref('remote', 'up/x/topic'), ui), 'Checkout Branch...')
  await choose(refMenu(ref('tag', 'v1'), ui), 'Delete Tag...')
  await choose(refMenu(ref('tag', 'v1'), ui), 'Push Tag...')
  assert.deepEqual(ran, [
    { kind: 'deleteBranch', name: 'side', force: false, remotes: [] },
    { kind: 'pushBranch', name: 'side', remote: 'origin', setUpstream: true, force: 'none' },
    // An unchanged name is not a rename.
    { kind: 'pull', remote: 'up/x', branch: 'topic', noFastForward: false, squash: false },
    { kind: 'fetchIntoLocal', remote: 'origin', branch: 'side', force: false },
    { kind: 'deleteRemoteBranch', remote: 'up/x', branch: 'topic' },
    { kind: 'checkout', target: { type: 'remote', remote: 'up/x/topic', local: 'topic' } },
    { kind: 'deleteTag', name: 'v1', remote: null },
    { kind: 'pushTag', name: 'v1', remote: 'origin' }
  ])
})

test('a merge commit asks which parent, and cancel does nothing', async () => {
  const picked = setup({ parent: '2' })
  await choose(commitMenu(H, merged, picked.ui), 'Revert...')
  assert.deepEqual(picked.ran, [{ kind: 'revert', hash: H, parent: 2 }])
  const no = setup({}, true)
  for (const item of commitMenu(H, info, no.ui)) if (!item.label.startsWith('Copy')) await item.run()
  assert.deepEqual(no.ran, [])
})

test('uncommitted and stash menus, with their documented defaults', async () => {
  const { ui, ran, copied, scm } = setup({ name: 'n' })
  const uncommitted = uncommittedMenu(ui)
  assert.deepEqual(labels(uncommitted), [
    'Stash uncommitted changes...', 'Reset uncommitted changes...', 'Clean untracked files...', 'Open Source Control View'
  ])
  const stash = stashMenu(H, 'stash@{0}', ui)
  assert.deepEqual(labels(stash), [
    'Apply Stash...', 'Create Branch from Stash...', 'Pop Stash...', 'Drop Stash...', 'Copy Stash Name to Clipboard', 'Copy Stash Hash to Clipboard'
  ])
  for (const item of [...uncommitted, ...stash]) await item.run()
  assert.deepEqual(ran, [
    { kind: 'stash', message: '', includeUntracked: true },
    { kind: 'resetUncommitted', mode: 'mixed' },
    { kind: 'clean', directories: false },
    { kind: 'stashApply', hash: H, reinstateIndex: false },
    { kind: 'stashBranch', hash: H, name: 'n' },
    { kind: 'stashPop', hash: H, reinstateIndex: false },
    { kind: 'stashDrop', hash: H }
  ])
  assert.deepEqual(copied, ['stash@{0}', H])
  assert.equal(scm.length, 1)
})

test('the file menu leaves out what cannot work', async () => {
  const { ui, copied, viewed } = setup()
  state.repo = '/repo'
  const file = (status: 'A' | 'M' | 'D' | 'U', at?: string) => ({ status, path: 'd/f', added: 1, removed: 0, ...(at ? { at } : {}) })
  const all = ['View Diff', 'View File at this Revision', 'View Diff with Working File', 'Open File',
    'Copy Absolute File Path to Clipboard', 'Copy Relative File Path to Clipboard']
  assert.deepEqual(labels(fileMenu(file('M'), H, ui)), all)
  assert.deepEqual(labels(fileMenu(file('D'), H, ui)), ['View Diff', 'Copy Absolute File Path to Clipboard', 'Copy Relative File Path to Clipboard'])
  assert.deepEqual(labels(fileMenu(file('M'), '*', ui)), ['View Diff', 'Open File', 'Copy Absolute File Path to Clipboard', 'Copy Relative File Path to Clipboard'])
  const items = fileMenu(file('U', 'third'), H, ui)
  for (const item of items) await item.run()
  assert.deepEqual(viewed, [['diff', 'd/f'], ['view', 'third'], ['working', 'third'], ['open', 'd/f']])
  assert.deepEqual(copied, ['/repo/d/f', 'd/f'])
})

test('menus are grouped by separators as upstream draws them', () => {
  const { ui } = setup()
  const starts = (items: { label: string; sep?: boolean }[]) => labels(items.filter((item) => item.sep))
  assert.deepEqual(starts(commitMenu(H, info, ui)), ['Checkout...', 'Merge into current branch...', 'Copy Commit Hash to Clipboard'])
  assert.deepEqual(starts(refMenu(ref('head', 'side'), ui)), ['Select in Branches Dropdown', 'Copy Branch Name to Clipboard'])
})

test('pull request and archive entries, in wiki order, when they apply', async () => {
  const { ui, ran, opened, archived } = setup()
  assert.deepEqual(labels(refMenu(ref('head', 'side'), ui)).slice(5, 8), ['Push Branch...', 'Create Archive', 'Select in Branches Dropdown'])
  assert.deepEqual(labels(refMenu(ref('tag', 'v1'), ui)), ['Delete Tag...', 'Push Tag...', 'Create Archive', 'Copy Tag Name to Clipboard'])
  state.repoConfig = { pr: { provider: 'github', template: BUILTIN.github, hostRootUrl: 'https://github.com', sourceRemote: 'origin',
    sourceOwner: 'me', sourceRepo: 'app', destOwner: 'team', destRepo: 'app', destProjectId: '', destBranch: 'main' } }
  assert.deepEqual(labels(refMenu(ref('head', 'side'), ui)).slice(5, 8), ['Push Branch...', 'Create Pull Request...', 'Create Archive'])
  assert.deepEqual(labels(refMenu(ref('remote', 'origin/side'), ui)).slice(3, 6), ['Pull into current branch...', 'Create Pull Request...', 'Create Archive'])
  // A branch of another remote is someone else's source, which the setup does not describe.
  assert.equal(labels(refMenu(ref('remote', 'up/x/topic'), ui)).includes('Create Pull Request...'), false)
  await choose(refMenu(ref('head', 'side'), ui), 'Create Pull Request...')
  await choose(refMenu(ref('remote', 'origin/side'), ui), 'Create Archive')
  await choose(refMenu(ref('tag', 'v1'), ui), 'Create Archive')
  assert.deepEqual(opened, ['https://github.com/team/app/compare/main...me:side'])
  assert.deepEqual(archived, [[{ type: 'remote', name: 'origin/side' }, 'zip'], [{ type: 'tag', name: 'v1' }, 'zip']])
  assert.deepEqual(ran, [])
  state.repoConfig = {}
})

test('hidden menu items are left out, and groups keep their line', () => {
  const { ui } = setup()
  state.settings = { ...DEFAULTS, hiddenMenuItems: ['commit/Checkout...', 'commit/Copy Commit Hash to Clipboard', 'tag/Delete Tag...'] }
  const items = commitMenu(H, info, ui)
  assert.equal(labels(items).includes('Checkout...'), false)
  assert.deepEqual(labels(items.filter((item) => item.sep)), ['Cherry Pick...', 'Merge into current branch...', 'Copy Commit Subject to Clipboard'])
  assert.equal(labels(refMenu(ref('tag', 'v1'), ui)).includes('Delete Tag...'), false)
  assert.deepEqual(refMenu(ref('remote', 'origin/HEAD'), ui), [])
})

test('every menu item can be named in the settings', () => {
  const { ui } = setup()
  state.repoConfig = { pr: { provider: 'github', template: BUILTIN.github, hostRootUrl: 'https://github.com', sourceRemote: 'origin',
    sourceOwner: 'me', sourceRepo: 'app', destOwner: 'team', destRepo: 'app', destProjectId: '', destBranch: 'main' } }
  const all: [string, { label: string }[]][] = [
    ['commit', commitMenu(H, info, ui)], ['branch', refMenu(ref('head', 'side'), ui)], ['remote', refMenu(ref('remote', 'origin/side'), ui)],
    ['tag', refMenu(ref('tag', 'v1', true), ui)], ['stash', stashMenu(H, 's', ui)], ['uncommitted', uncommittedMenu(ui)],
    ['file', fileMenu({ status: 'M', path: 'f', added: 1, removed: 0 }, H, ui)]
  ]
  for (const [menu, items] of all) {
    for (const label of labels(items)) assert.equal(MENU_ITEMS[menu].includes(label.replace(/^Unselect /, 'Select ')), true, `${menu}/${label}`)
  }
  state.repoConfig = {}
})
