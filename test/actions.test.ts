import { assert, test } from 'orca/testing'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { plan, runAction, runSteps, terminalCommand, validate } from '../src/worker/actions.ts'
import { steps, type CommandConfig } from '../src/worker/commands.ts'
import type { Action } from '../src/shared/protocol.ts'
import { makeMerged, makeRepo } from './repo-fixture.ts'

const config: CommandConfig = {
  signCommits: false, signTags: false, squashMessage: 'Default', fetchAndPrune: true, fetchAndPruneTags: false
}
const run = (cwd: string, action: Action, extra: Partial<CommandConfig> = {}) => runAction(cwd, action, { ...config, ...extra })
type Repo = ReturnType<typeof makeRepo>
const id = (r: Repo, rev: string) => r.git('rev-parse', rev)
const exists = (r: Repo, ref: string) => r.git('for-each-ref', ref) !== ''

/** A repository with an `origin` it has pushed main to, plus the fixture's git identity in its config. */
function withRemote(r: Repo = makeRepo()) {
  r.git('config', 'user.name', 'Ayu')
  r.git('config', 'user.email', 'ayu@example.test')
  r.git('config', 'commit.gpgsign', 'false')
  const bare = mkdtempSync(join(tmpdir(), 'git-graph-vscode-bare-'))
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  r.git('remote', 'add', 'origin', bare)
  const remote = (...args: string[]) => execFileSync('git', args, { cwd: bare, encoding: 'utf8' }).trim()
  const done = () => (r.done(), rmSync(bare, { recursive: true, force: true }))
  return { ...r, bare, remote, done }
}

test('checkout and fetch', async () => {
  const r = withRemote(makeMerged())
  await run(r.dir, { kind: 'checkout', target: { type: 'branch', name: 'side' } })
  assert.equal(r.git('symbolic-ref', '--short', 'HEAD'), 'side')
  r.write('b.txt', 'dirty\n')
  await assert.rejects(run(r.dir, { kind: 'checkout', target: { type: 'commit', hash: makeMerged().base } }))
  r.git('checkout', '-q', '--', 'b.txt')
  r.git('push', '-q', 'origin', 'main')
  r.git('update-ref', '-d', 'refs/remotes/origin/main')
  await run(r.dir, { kind: 'fetch' })
  assert.equal(exists(r, 'refs/remotes/origin/main'), true)
  r.done()
})

test('tags are added, pushed and deleted on both sides', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  r.git('config', 'tag.forceSignAnnotated', 'true')
  await run(r.dir, { kind: 'addTag', hash: base, name: 'v1', annotated: true, message: '', pushTo: 'origin' })
  await run(r.dir, { kind: 'addTag', hash: base, name: 'light', annotated: false, message: '', pushTo: null })
  assert.equal(r.git('cat-file', '-t', 'v1'), 'tag')
  assert.equal(r.git('cat-file', '-t', 'light'), 'commit')
  assert.match(r.remote('tag'), /v1/)
  await run(r.dir, { kind: 'pushTag', name: 'light', remote: 'origin' })
  await run(r.dir, { kind: 'deleteTag', name: 'v1', remote: 'origin' })
  assert.equal(r.remote('tag'), 'light')
  assert.equal(exists(r, 'refs/tags/v1'), false)
  r.done()
})

test('branches are created, renamed and deleted', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  await run(r.dir, { kind: 'createBranch', hash: base, name: 'work', checkout: true })
  r.commit('b', '2', 'work')
  await run(r.dir, { kind: 'pushBranch', name: 'work', remote: 'origin', setUpstream: false, force: 'none' })
  await run(r.dir, { kind: 'checkout', target: { type: 'branch', name: 'main' } })
  await run(r.dir, { kind: 'renameBranch', name: 'work', to: 'topic' })
  r.git('push', '-q', 'origin', 'topic')
  await assert.rejects(run(r.dir, { kind: 'deleteBranch', name: 'topic', force: false, remotes: [] }), /not fully merged/)
  await run(r.dir, { kind: 'deleteBranch', name: 'topic', force: true, remotes: ['origin'] })
  assert.equal(exists(r, 'refs/heads/topic'), false)
  assert.equal(r.remote('for-each-ref', 'refs/heads/topic'), '')
  await run(r.dir, { kind: 'deleteRemoteBranch', remote: 'origin', branch: 'work' })
  assert.equal(r.remote('for-each-ref', 'refs/heads/work'), '')
  r.done()
})

test('push refuses a non-fast-forward unless forced; pull and fetch into local bring work back', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  const push = { kind: 'pushBranch', name: 'main', remote: 'origin', setUpstream: true } as const
  const theirs = r.commit('b', '2', 'theirs')
  await run(r.dir, { ...push, force: 'none' })
  r.git('reset', '-q', '--hard', base)
  r.commit('c', '3', 'ours')
  await assert.rejects(run(r.dir, { ...push, force: 'none' }), /rejected/)
  assert.equal(r.remote('rev-parse', 'main'), theirs)
  r.git('reset', '-q', '--hard', base)
  await run(r.dir, { kind: 'pull', remote: 'origin', branch: 'main', noFastForward: false, squash: false })
  assert.equal(id(r, 'HEAD'), theirs)
  r.git('reset', '-q', '--hard', base)
  await run(r.dir, { kind: 'pull', remote: 'origin', branch: 'main', noFastForward: false, squash: true })
  assert.equal(r.git('log', '-1', '--format=%s %p').startsWith("Merge branch 'main' of origin "), true)
  await run(r.dir, { ...push, force: 'force' })
  assert.equal(r.remote('rev-parse', 'main'), id(r, 'HEAD'))
  r.git('branch', 'copy', base)
  r.git('push', '-q', 'origin', 'HEAD:refs/heads/copy')
  await run(r.dir, { kind: 'fetchIntoLocal', remote: 'origin', branch: 'copy', force: false })
  assert.equal(id(r, 'copy'), id(r, 'HEAD'))
  r.done()
})

/** main and side each add their own file on top of base. */
function diverged() {
  const r = withRemote()
  const base = r.commit('a', '1\n', 'base')
  r.git('checkout', '-q', '-b', 'side')
  const side = r.commit('b', 'side\n', 'side work')
  r.git('checkout', '-q', 'main')
  const mine = r.commit('c', 'main\n', 'main work')
  return { ...r, base, side, mine }
}
const merge = { kind: 'merge', from: { type: 'branch', name: 'side' }, noFastForward: true, squash: false, noCommit: false } as const

test('merge with each option', async () => {
  const r = diverged()
  await run(r.dir, merge)
  assert.equal(r.git('log', '-1', '--format=%s'), "Merge branch 'side'")
  for (const [format, subject] of [['Default', /^Merge branch 'side'$/], ['Git SQUASH_MSG', /^Squashed commit/]] as const) {
    r.git('reset', '-q', '--hard', r.mine)
    await run(r.dir, { ...merge, squash: true }, { squashMessage: format })
    assert.equal(r.git('log', '-1', '--format=%p'), r.mine.slice(0, 7))
    assert.match(r.git('log', '-1', '--format=%s'), subject)
  }
  await run(r.dir, { ...merge, squash: true })
  r.git('reset', '-q', '--hard', r.mine)
  await run(r.dir, { ...merge, noCommit: true })
  assert.equal(id(r, 'HEAD'), r.mine)
  assert.equal(r.git('diff', '--cached', '--name-only'), 'b')
  r.done()
})

test('a squash merge never sweeps up unrelated staged work', async () => {
  const r = diverged()
  r.write('d', 'staged\n')
  r.git('add', 'd')
  await assert.rejects(run(r.dir, { ...merge, squash: true }))
  assert.equal(id(r, 'HEAD'), r.mine)
  r.done()
})

test('a conflict reports what git printed', async () => {
  const r = diverged()
  r.commit('b', 'mine\n', 'also b')
  await assert.rejects(run(r.dir, merge), /CONFLICT/)
  r.git('merge', '--abort')
  await assert.rejects(run(r.dir, { kind: 'cherryPick', hash: r.side, parent: 0, recordOrigin: false, noCommit: false }), /CONFLICT|conflict/)
  r.done()
})

test('rebase, cherry-pick, revert, drop and reset', async () => {
  const r = diverged()
  await run(r.dir, { kind: 'rebase', onto: { type: 'branch', name: 'side' }, ignoreDate: true, interactive: false })
  assert.equal(id(r, 'HEAD^'), r.side)
  await run(r.dir, { kind: 'reset', hash: r.mine, mode: 'hard' })
  await run(r.dir, merge)
  const merged = id(r, 'HEAD')
  await run(r.dir, { kind: 'reset', hash: r.base, mode: 'hard' })
  await run(r.dir, { kind: 'cherryPick', hash: merged, parent: 1, recordOrigin: true, noCommit: false })
  assert.match(r.git('log', '-1', '--format=%B'), /cherry picked from commit/)
  const picked = id(r, 'HEAD')
  await run(r.dir, { kind: 'revert', hash: picked, parent: 0 })
  assert.equal(r.git('diff', r.base, 'HEAD'), '')
  const middle = r.commit('x', '1', 'middle')
  r.commit('y', '2', 'after')
  await run(r.dir, { kind: 'drop', hash: middle })
  assert.equal(r.git('log', '-2', '--format=%s'), "after\nRevert \"Merge branch 'side'\"")
  const top = id(r, 'HEAD')
  await run(r.dir, { kind: 'reset', hash: r.base, mode: 'soft' })
  assert.equal(id(r, 'HEAD'), r.base)
  await run(r.dir, { kind: 'reset', hash: top, mode: 'mixed' })
  assert.equal(id(r, 'HEAD'), top)
  r.done()
})

test('option-like names, unknown remotes and unknown kinds never reach git', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  const bad: Action[] = [
    { kind: 'checkout', target: { type: 'branch', name: '-f' } },
    { kind: 'createBranch', hash: base, name: '--upload-pack=x', checkout: false },
    { kind: 'createBranch', hash: 'HEAD', name: 'ok', checkout: false },
    { kind: 'pushTag', name: 'v', remote: 'https://example.test/x.git' },
    { kind: 'deleteBranch', name: 'main', force: true, remotes: ['--all'] },
    { kind: 'merge', from: { type: 'branch', name: '-x' }, noFastForward: true, squash: false, noCommit: false },
    { kind: 'revert', hash: base, parent: -1 },
    { kind: 'reset', hash: base, mode: 'x' as 'hard' },
    { kind: 'gc' } as unknown as Action
  ]
  for (const action of bad) await assert.rejects(validate(r.dir, action))
  r.done()
})

test('a failed network step is flagged and offered to a terminal without quoting', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  r.git('remote', 'set-url', 'origin', join(r.dir, 'nowhere'))
  const list = steps({ kind: 'addTag', hash: base, name: 'v', annotated: false, message: '', pushTo: 'origin' }, config)
  const result = await runSteps(r.dir, list)
  assert.equal(result.authFailed, false)
  assert.deepEqual(result.rest, list.slice(1))
  assert.equal(terminalCommand('git', list), `git tag --no-sign -- v ${base} && git push --no-follow-tags origin refs/tags/v`)
  assert.throws(() => terminalCommand('git', [{ args: ['push', 'o', 'a$(b)'] }]), /by hand/)
  assert.throws(() => terminalCommand('/opt/my git', list), /by hand/)
  r.done()
})

test('deleting on a remote without force needs the work to be in HEAD', async () => {
  const r = withRemote()
  r.commit('a', '1', 'base')
  r.git('checkout', '-q', '-b', 'f')
  const tip = r.commit('b', '2', 'only on f')
  r.git('push', '-qu', 'origin', 'f')
  r.git('checkout', '-q', 'main')
  await assert.rejects(run(r.dir, { kind: 'deleteBranch', name: 'f', force: false, remotes: ['origin'] }), /not fully merged/)
  assert.equal(id(r, 'f'), tip)
  assert.equal(r.remote('rev-parse', 'f'), tip)
  // The remote branch holds more than the local one.
  r.git('reset', '-q', '--hard', 'main')
  r.git('branch', '-f', 'f', 'main')
  await assert.rejects(run(r.dir, { kind: 'deleteBranch', name: 'f', force: false, remotes: ['origin'] }), /not fully merged/)
  assert.equal(r.remote('rev-parse', 'f'), tip)
  r.done()
})

test('squash refuses any staged work, also when git would not', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  r.git('branch', 'old')
  r.git('checkout', '-q', '-b', 'side')
  r.commit('b', '2', 'ahead')
  r.git('push', '-q', 'origin', 'side')
  r.git('checkout', '-q', 'main')
  r.write('secret', 's')
  r.git('add', 'secret')
  for (const name of ['side', 'old']) {
    await assert.rejects(run(r.dir, { ...merge, from: { type: 'branch', name }, squash: true }), /staged/)
  }
  await assert.rejects(run(r.dir, { kind: 'pull', remote: 'origin', branch: 'side', noFastForward: false, squash: true }), /staged/)
  assert.equal(id(r, 'HEAD'), base)
  r.done()
})

test('repository config does not widen what a dialog said', async () => {
  const r = withRemote()
  const base = r.commit('a', '1', 'base')
  r.git('config', 'push.followTags', 'true')
  r.git('config', 'rebase.updateRefs', 'true')
  r.git('config', 'merge.ff', 'false')
  r.git('tag', '-a', 'private', '-m', 'mine')
  await run(r.dir, { kind: 'pushBranch', name: 'main', remote: 'origin', setUpstream: false, force: 'none' })
  assert.equal(r.remote('tag'), '')
  const middle = r.commit('b', '2', 'middle')
  r.commit('c', '3', 'top')
  r.git('branch', 'stacked')
  const stacked = id(r, 'stacked')
  await run(r.dir, { kind: 'drop', hash: middle })
  assert.equal(id(r, 'stacked'), stacked)
  r.git('reset', '-q', '--hard', base)
  await run(r.dir, { ...merge, from: { type: 'commit', hash: stacked }, noFastForward: false })
  assert.equal(id(r, 'HEAD'), stacked)
  r.git('reset', '-q', '--hard', base)
  await run(r.dir, { ...merge, from: { type: 'commit', hash: stacked }, squash: true })
  assert.equal(id(r, 'HEAD^'), base)
  r.done()
})

test('a conflict late in a long rebase still says what stopped', async () => {
  const r = diverged()
  r.git('checkout', '-q', 'side')
  for (let i = 0; i < 260; i++) r.commit(`n${i}`, 'x', `filler ${i}`)
  r.commit('c', 'side\n', 'clash')
  await assert.rejects(
    run(r.dir, { kind: 'rebase', onto: { type: 'branch', name: 'main' }, ignoreDate: false, interactive: false }),
    /CONFLICT/
  )
  r.done()
})

test('a drop is checked again when it runs', async () => {
  const r = diverged()
  await assert.rejects(run(r.dir, { kind: 'drop', hash: r.side }), /can no longer be dropped/)
  assert.equal(id(r, 'HEAD'), r.mine)
  r.done()
})

/** One tracked change, one untracked file, one ignored file, one untracked directory and a nested repository. */
function dirty() {
  const r = withRemote()
  r.write('.gitignore', 'kept\n')
  r.commit('a', '1\n', 'base')
  r.write('a', '2\n')
  r.write('new', 'n')
  r.write('kept', 'k')
  mkdirSync(join(r.dir, 'dir'))
  r.write('dir/f', 'f')
  mkdirSync(join(r.dir, 'nested'))
  execFileSync('git', ['init', '-q'], { cwd: join(r.dir, 'nested') })
  r.write('nested/g', 'g')
  const has = (name: string) => existsSync(join(r.dir, name))
  return { ...r, has, read: () => readFileSync(join(r.dir, 'a'), 'utf8') }
}

test('clean removes only what its box says, never ignored files or nested repositories', async () => {
  const r = dirty()
  await run(r.dir, { kind: 'clean', directories: false })
  assert.deepEqual(['new', 'dir/f', 'kept', 'nested/g'].map(r.has), [false, true, true, true])
  await run(r.dir, { kind: 'clean', directories: true })
  assert.deepEqual(['dir', 'kept', 'nested/g'].map(r.has), [false, true, true])
  assert.equal(r.read(), '2\n')
  r.done()
})

test('reset of uncommitted changes, both modes', async () => {
  const r = dirty()
  r.git('add', 'a')
  await run(r.dir, { kind: 'resetUncommitted', mode: 'mixed' })
  assert.equal(r.git('diff', '--cached', '--name-only'), '')
  assert.equal(r.read(), '2\n')
  await run(r.dir, { kind: 'resetUncommitted', mode: 'hard' })
  assert.equal(r.read(), '1\n')
  assert.equal(r.has('new'), true)
  r.done()
})

test('stash, apply, pop, drop and branch act on the stash that was picked', async () => {
  const r = dirty()
  await run(r.dir, { kind: 'stash', message: 'keep untracked', includeUntracked: false })
  assert.equal(r.has('new'), true)
  const first = id(r, 'stash@{0}')
  await run(r.dir, { kind: 'stash', message: 'all', includeUntracked: true })
  assert.equal(r.has('new'), false)
  const second = id(r, 'stash@{0}')
  // `first` is now stash@{1}: asking for it must not touch `second`.
  await run(r.dir, { kind: 'stashApply', hash: first, reinstateIndex: false })
  assert.equal(r.read(), '2\n')
  r.git('checkout', '-q', '--', 'a')
  await run(r.dir, { kind: 'stashPop', hash: first, reinstateIndex: false })
  assert.equal(r.git('stash', 'list', '--format=%H'), second)
  await assert.rejects(run(r.dir, { kind: 'stashDrop', hash: first }), /no longer/)
  assert.equal(r.git('stash', 'list', '--format=%H'), second)
  r.git('checkout', '-q', '--', 'a')
  await run(r.dir, { kind: 'stashBranch', hash: second, name: 'from-stash' })
  assert.equal(r.git('symbolic-ref', '--short', 'HEAD'), 'from-stash')
  assert.equal(r.has('new'), true)
  assert.equal(r.git('stash', 'list'), '')
  await assert.rejects(validate(r.dir, { kind: 'stashBranch', hash: second, name: '-x' }))
  r.done()
})

test('popping drops the stash that was applied, even when another lands meanwhile', async () => {
  const r = withRemote()
  r.commit('a', '1\n', 'base')
  r.write('a', 'clicked\n')
  r.git('stash', 'push', '-m', 'clicked')
  const clicked = id(r, 'stash@{0}')
  const list = await plan(r.dir, { kind: 'stashPop', hash: clicked, reinstateIndex: false }, config)
  assert.equal(list.length, 2)
  // Between applying and dropping, another worktree stashes.
  await runSteps(r.dir, list.slice(0, 1))
  const other = r.git('commit-tree', `${clicked}^{tree}`, '-p', `${clicked}^1`, '-p', `${clicked}^2`, '-m', 'other')
  r.git('stash', 'store', '-m', 'other', other)
  await runSteps(r.dir, list.slice(1))
  assert.equal(r.git('stash', 'list', '--format=%H'), other)
  r.done()
})

test('repository config and layout do not widen a discard', async () => {
  const sub = makeRepo()
  sub.commit('s', 'one\n', 'sub')
  const r = withRemote()
  r.commit('a', '1\n', 'base')
  r.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.dir, 'mod')
  r.git('commit', '-qm', 'add submodule')
  r.git('config', 'submodule.recurse', 'true')
  r.write('mod/s', 'work in the submodule\n')
  await run(r.dir, { kind: 'resetUncommitted', mode: 'hard' })
  assert.equal(readFileSync(join(r.dir, 'mod/s'), 'utf8'), 'work in the submodule\n')
  await run(r.dir, { kind: 'reset', hash: id(r, 'HEAD'), mode: 'hard' })
  assert.equal(readFileSync(join(r.dir, 'mod/s'), 'utf8'), 'work in the submodule\n')

  mkdirSync(join(r.dir, 'keep'))
  execFileSync('git', ['init', '-q', '--bare'], { cwd: join(r.dir, 'keep') })
  await assert.rejects(run(r.dir, { kind: 'clean', directories: true }), /bare repository/)
  assert.equal(existsSync(join(r.dir, 'keep/HEAD')), true)
  sub.done()
  r.done()
})

test('an untracked file where a tracked one was is never lost', async () => {
  const r = withRemote()
  r.commit('a', '1\n', 'base')
  rmSync(join(r.dir, 'a'))
  mkdirSync(join(r.dir, 'a'))
  r.write('a/p', 'precious\n')
  for (const action of [
    { kind: 'stash', message: '', includeUntracked: false },
    { kind: 'resetUncommitted', mode: 'hard' }
  ] as const) {
    await assert.rejects(run(r.dir, action), /a\/p/)
    assert.equal(readFileSync(join(r.dir, 'a/p'), 'utf8'), 'precious\n')
  }
  await run(r.dir, { kind: 'stash', message: '', includeUntracked: true })
  assert.equal(r.git('show', 'stash@{0}^3:a/p'), 'precious')
  r.done()
})

test('an unticked Reinstate index stays off whatever the config says', async () => {
  const r = withRemote()
  r.commit('a', '1\n', 'base')
  r.write('a', '2\n')
  r.git('add', 'a')
  r.git('stash', 'push')
  r.git('config', 'stash.index', 'true')
  await run(r.dir, { kind: 'stashApply', hash: id(r, 'stash@{0}'), reinstateIndex: false })
  assert.equal(r.git('diff', '--cached', '--name-only'), '')
  r.done()
})

test('remotes are added, edited, fetched with pruning and removed', async () => {
  const r = withRemote()
  r.commit('a', '1', 'base')
  r.git('push', '-q', 'origin', 'main')
  const config2 = () => r.git('config', '--get-regexp', '^remote\\.')
  await run(r.dir, { kind: 'addRemote', name: 'copy', url: r.bare, pushUrl: '/push/here', fetch: true })
  assert.equal(exists(r, 'refs/remotes/copy/main'), true)
  assert.match(config2(), /remote\.copy\.pushurl \/push\/here/)
  await run(r.dir, { kind: 'editRemote', name: 'copy', to: 'mirror', url: r.bare, pushUrl: '' })
  assert.equal(r.git('remote'), 'mirror\norigin')
  assert.equal(config2().includes('pushurl'), false)
  await run(r.dir, { kind: 'editRemote', name: 'mirror', to: 'mirror', url: '/elsewhere', pushUrl: '' })
  assert.equal(r.git('remote', 'get-url', 'mirror'), '/elsewhere')
  r.git('update-ref', 'refs/remotes/origin/gone', 'HEAD')
  await run(r.dir, { kind: 'fetchRemote', name: 'origin', prune: true, pruneTags: false })
  assert.equal(exists(r, 'refs/remotes/origin/gone'), false)
  await run(r.dir, { kind: 'deleteRemote', name: 'mirror' })
  assert.equal(r.git('remote'), 'origin')
  r.done()
})

test('remote names and urls that would run something are refused', async () => {
  const r = withRemote()
  r.commit('a', '1', 'base')
  const add = (name: string, url: string, pushUrl = '') => validate(r.dir, { kind: 'addRemote', name, url, pushUrl, fetch: false })
  for (const [name, url, pushUrl] of [
    ['-x', 'u'], ['a b', 'u'], ['a/b', 'u'], ['ok', '--upload-pack=x'], ['ok', 'ext::sh -c id'], ['ok', 'fd::1'], ['ok', ''],
    ['ok', 'u\nx'], ['ok', 'u', 'ext::id']
  ]) await assert.rejects(add(name, url, pushUrl))
  await add('ok', 'git@host.example:a/b.git')
  await assert.rejects(validate(r.dir, { kind: 'deleteRemote', name: 'nope' }))
  r.done()
})

test('no fetch or pull deletes local tags unless its box is ticked', async () => {
  const r = withRemote()
  r.commit('a', '1', 'base')
  r.git('push', '-qu', 'origin', 'main')
  r.git('config', 'fetch.prune', 'true')
  r.git('config', 'fetch.pruneTags', 'true')
  r.git('tag', 'mine')
  const actions: Action[] = [
    { kind: 'fetch' }, { kind: 'fetchRemote', name: 'origin', prune: false, pruneTags: false },
    { kind: 'addRemote', name: 'copy', url: r.bare, pushUrl: '', fetch: true },
    { kind: 'pull', remote: 'origin', branch: 'main', noFastForward: false, squash: false }
  ]
  for (const action of actions) {
    await runAction(r.dir, action, { ...config, fetchAndPrune: false })
    assert.equal(exists(r, 'refs/tags/mine'), true, action.kind)
  }
  r.done()
})

test('a remote with several addresses is left alone', async () => {
  const r = withRemote()
  r.commit('a', '1', 'base')
  r.git('remote', 'set-url', '--add', '--push', 'origin', '/p1')
  r.git('remote', 'set-url', '--add', '--push', 'origin', '/p2')
  await assert.rejects(run(r.dir, { kind: 'editRemote', name: 'origin', to: 'renamed', url: r.bare, pushUrl: '' }), /several/)
  assert.equal(r.git('remote'), 'origin')
  assert.equal(r.git('config', '--get-all', 'remote.origin.pushurl'), '/p1\n/p2')
  r.done()
})
