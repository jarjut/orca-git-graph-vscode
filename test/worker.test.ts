import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import * as main from '../src/worker/main.ts'
import { VERSION } from '../src/worker/main.ts'
import { assertInput, assertReply, isJson } from './orca-json.ts'
import { createJobs } from '../src/worker/jobs.ts'
import { listRepos, matchRepo } from '../src/worker/repos.ts'
import { makeMerged, makeRepo } from './repo-fixture.ts'

const row = (id: string, path: string, branch: string, name: string, hostId: string | null = null) =>
  ({ id, kind: 'worktree' as const, name, path, branch, hostId })

test('only local worktrees are repositories', () => {
  const rows = [row('1', '/a', 'refs/heads/main', 'a'), row('2', '/b', 'main', 'b', 'ssh:x'), row('3', '/c', 'main', 'c', 'runtime:y')]
  assert.deepEqual(listRepos(rows), [{ id: '1', path: '/a', branch: 'main', name: 'a', project: null, projectId: null }])
})

test('the focused workspace is matched by id, path suffix, then a unique branch and name', () => {
  const repos = listRepos([row('r::/a', '/a', 'main', 'x'), row('r::/b', '/b', 'dev', 'y'), row('r::/c', '/c', 'dev', 'y')])
  const context = (workspaceId: string, branch: string, displayName: string) => ({ workspaceId, branch, displayName })
  assert.equal(matchRepo(context('r::/b', '', ''), repos), '/b')
  assert.equal(matchRepo(context('other::/c', '', ''), repos), '/c')
  assert.equal(matchRepo(context('?', 'main', 'x'), repos), '/a')
  assert.equal(matchRepo(context('?', 'dev', 'y'), repos), null)
  assert.equal(matchRepo(null, repos), null)
})

/** The same worker, refusing what Orca would refuse. */
function strict<T extends Awaited<ReturnType<typeof mountWorker>>>(worker: T): T {
  const request = worker.request.bind(worker) as (name: string, input?: unknown) => Promise<unknown>
  return Object.assign(worker, {
    request: async (name: string, input?: unknown) => {
      assertInput(name, input)
      const output = await request(name, input)
      assertReply(name, output)
      return output
    }
  })
}

async function mount(path: string) {
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [row('r::' + path, path, 'main', 'demo')], truncated: false },
      'workspace.readContext': { workspaceId: 'r::' + path, branch: 'main', displayName: 'demo', terminals: [] },
      'editor.open': { opened: true },
      'terminal.create': { terminalId: 't1' },
      'terminal.focus': { focused: true }
    }
  })
  return { host, worker: strict(await mountWorker(main, { host })) }
}

test('loads a view with the settings defaults and refuses unlisted paths', async () => {
  const r = makeMerged()
  const { worker } = await mount(r.dir)
  const repos = (await worker.request('repos.list', { context: null, marker: r.dir })) as any
  assert.equal(repos.current, r.dir)
  assert.equal(repos.settings.initialLoad, 300)
  const view = (await worker.request('view.load', { repo: r.dir, offset: 0, limit: 300, branches: null, showRemotes: true })) as any
  assert.equal(view.commits.length, 4)
  assert.equal(view.state.head, r.merge)
  await assert.rejects(worker.request('commit.detail', { repo: '/etc', hash: r.merge }), /not a repository of/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('the command writes one marker, excludes it once and opens it', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const { host, worker } = await mount(r.dir)
  await worker.command('git-graph-vscode.open')
  await worker.command('git-graph-vscode.open')
  assert.equal(JSON.parse(readFileSync(join(r.dir, 'graph.git-graph-vscode'), 'utf8')).repo, r.dir)
  const exclude = readFileSync(join(r.dir, '.git/info/exclude'), 'utf8')
  assert.equal(exclude.split('\n').filter((l) => l === '/graph.git-graph-vscode').length, 1)
  assert.equal(r.git('status', '--porcelain'), '')
  assert.deepEqual(host.callsOf('editor.open').length, 2)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('the command never writes over a link or someone else file', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  writeFileSync(join(r.dir, 'victim'), 'keep')
  symlinkSync('victim', join(r.dir, 'graph.git-graph-vscode'))
  const { worker } = await mount(r.dir)
  await assert.rejects(Promise.resolve(worker.command('git-graph-vscode.open')), /graph.git-graph-vscode/)
  unlinkSync(join(r.dir, 'graph.git-graph-vscode'))
  writeFileSync(join(r.dir, 'graph.git-graph-vscode'), 'mine')
  await assert.rejects(Promise.resolve(worker.command('git-graph-vscode.open')), /graph.git-graph-vscode/)
  assert.equal(readFileSync(join(r.dir, 'victim'), 'utf8'), 'keep')
  await worker.deactivate()
  r.done()
})

async function settle(worker: Awaited<ReturnType<typeof mount>>['worker'], id: string) {
  return (await worker.request('action.wait', { id })) as any
}

test('actions run as jobs that survive the asker leaving', async () => {
  const r = makeMerged()
  const { worker } = await mount(r.dir)
  const start = async (action: object) => ((await worker.request('action.start', { repo: r.dir, action } as any)) as any).id
  const reset = { kind: 'reset', hash: r.base, mode: 'hard' }
  const id = await start(reset)
  assert.deepEqual(await worker.request('action.current', { repo: r.dir }), { id })
  await assert.rejects(start(reset), /still running/)
  assert.equal((await settle(worker, id)).error, undefined)
  assert.equal(r.git('rev-parse', 'HEAD'), r.base)
  assert.deepEqual(await worker.request('action.current', { repo: r.dir }), { id: null })
  const failed = await settle(worker, await start({ kind: 'reset', hash: 'x', mode: 'hard' }))
  assert.match(failed.error, /Not a commit hash/)
  await assert.rejects(worker.request('action.start', { repo: '/etc', action: reset } as any), /not a repository of/)
  await assert.rejects(start({ kind: 'rebase', onto: { type: 'commit', hash: r.side }, ignoreDate: true, interactive: true }), /terminal/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('a result nobody heard is kept for the next asker', async () => {
  const jobs = createJobs()
  const id = jobs.start('/r', async () => ({ error: 'no' }))
  await jobs.wait(id, AbortSignal.abort())
  assert.equal(jobs.current('/r'), id)
  assert.deepEqual(await jobs.wait(id), { error: 'no' })
  assert.equal(jobs.current('/r'), null)
  assert.match((await jobs.wait(id))!.error!, /unknown/)
  const slow = createJobs(5)
  assert.equal(await slow.wait(slow.start('/r', () => new Promise(() => {}))), null)
})

test('commit info, tags, remotes and the terminal paths', async () => {
  const r = makeMerged()
  r.git('remote', 'add', 'origin', '/nowhere')
  const { host, worker } = await mount(r.dir)
  const info = async (hash: string) => (await worker.request('commit.info', { repo: r.dir, hash })) as any
  assert.deepEqual((await info(r.merge)).parents.map((p: any) => p.subject), ['main work', 'side work'])
  assert.equal((await info(r.merge)).canDrop, false)
  assert.equal((await info(r.mainWork)).canDrop, false)
  r.git('checkout', '-q', '--detach', r.mainWork)
  assert.equal((await info(r.mainWork)).canDrop, true)
  assert.equal((await info(r.side)).canDrop, false)
  const tag = (await worker.request('tag.detail', { repo: r.dir, name: 'v1' })) as any
  assert.equal(tag.message, 'first release')
  assert.equal(tag.email, 'ayu@example.test')
  const view = (await worker.request('view.load', { repo: r.dir, offset: 0, limit: 10, branches: null, showRemotes: true })) as any
  assert.deepEqual(view.remotes, ['origin'])
  const rebase = { kind: 'rebase', onto: { type: 'commit', hash: r.base }, ignoreDate: true, interactive: true }
  await worker.request('action.terminal', { repo: r.dir, action: rebase } as any)
  assert.deepEqual(host.callsOf('terminal.create')[0], {
    workspaceId: 'r::' + r.dir, title: 'git', command: `git rebase --interactive ${r.base}`
  })
  await assert.rejects(worker.request('action.terminal', { repo: r.dir } as any), /nothing left/)
  await assert.rejects(worker.request('action.terminal', { repo: r.dir, action: { kind: 'fetch' } } as any), /interactive rebase/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('the terminal offer for a failed sign-in can be taken once', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  // A stand-in git that fails every push the way a missing password does.
  const fake = join(r.dir, '.git', 'fakegit')
  writeFileSync(fake, '#!/bin/sh\ncase " $* " in *" push "*) echo "fatal: Authentication failed" >&2; exit 128;; esac\nexec git "$@"\n')
  chmodSync(fake, 0o755)
  r.git('remote', 'add', 'origin', '/nowhere')
  const { host, worker } = await mount(r.dir)
  host.respond('settings.get', { settings: { gitPath: fake } })
  const action = { kind: 'pushTag', name: 'v', remote: 'origin' }
  const { id } = (await worker.request('action.start', { repo: r.dir, action } as any)) as any
  assert.equal((await settle(worker, id)).terminal, true)
  await worker.request('action.terminal', { repo: r.dir } as any)
  await assert.rejects(worker.request('action.terminal', { repo: r.dir } as any), /nothing left/)
  await worker.deactivate()
  r.done()
})

test('the tab offers only the workspaces of its own project', async () => {
  const mine = makeRepo()
  mine.commit('a', '1', 'base')
  const theirs = makeRepo()
  theirs.commit('a', '1', 'base')
  const sibling = mine.dir + '-wt'
  mine.git('worktree', 'add', '-q', '-b', 'feature', sibling)
  const of = (project: string, id: string, path: string, branch: string) =>
    ({ ...row(id, path, branch, branch), project, projectId: project })
  // Orca's ids, and workspaces named after their branch, so both projects have a "main".
  const workspaces = [
    of('shop', 'identity:wt2:local:1', mine.dir, 'main'),
    of('shop', 'identity:wt2:local:2', sibling, 'feature'),
    of('blog', 'identity:wt2:local:3', theirs.dir, 'main')
  ]
  const host = mockHost({ results: { 'workspace.list': { workspaces, truncated: false } } })
  const worker = strict(await mountWorker(main, { host }))
  const ask = async (input: object) => (await worker.request('repos.list', input as any)) as any
  const focused = { workspaceId: 'identity:wt2:local:1', branch: 'main', displayName: 'main' }
  const paths = (answer: any) => answer.repos.map((repo: any) => repo.path)
  assert.deepEqual(paths(await ask({ context: focused })), [mine.dir, sibling])
  // The marker names the tab's repository even when the focus is elsewhere.
  assert.deepEqual(paths(await ask({ context: focused, marker: theirs.dir })), [theirs.dir])
  // With nothing to go by, everything is offered so the person can choose.
  assert.equal((await ask({ context: null })).repos.length, 3)
  await worker.deactivate()
  rmSync(sibling, { recursive: true, force: true })
  mine.done()
  theirs.done()
})

test('stashes, file views, the source control view and reviews', async () => {
  const r = makeRepo()
  const base = r.commit('a', '1\n', 'base')
  const tip = r.commit('a', '2\n', 'tip')
  r.write('a', '3\n')
  r.git('stash', 'push')
  const stash = r.git('rev-parse', 'stash@{0}')
  // The commit the stash sits on is no longer on any branch.
  r.git('reset', '-q', '--hard', base)
  const { host, worker } = await mount(r.dir)
  host.respond('commands.run', { ran: true })
  const call = async (name: string, input: object) => (await worker.request(name, input as any)) as any
  const load = { repo: r.dir, offset: 0, limit: 50, branches: null, showRemotes: true }
  const view = await call('view.load', load)
  assert.deepEqual(view.stashes.map((s: any) => [s.hash, s.base]), [[stash, tip]])
  assert.equal(view.commits.some((c: any) => c[0] === tip), true)
  assert.equal((await call('commit.detail', { repo: r.dir, hash: stash, stash: true })).files[0].path, 'a')
  assert.deepEqual((await call('file.show', { repo: r.dir, hash: tip, path: 'a', offset: 0 })).lines, [' 2'])
  await call('file.open', { repo: r.dir, path: 'a' })
  assert.equal(host.callsOf('editor.open').length, 1)
  await assert.rejects(call('file.open', { repo: r.dir, path: 'gone' }), /not in the working tree/)
  symlinkSync('/etc/hostname', join(r.dir, 'out'))
  await assert.rejects(call('file.open', { repo: r.dir, path: 'out' }), /outside/)
  await assert.rejects(call('file.show', { repo: '/etc', hash: tip, path: 'a', offset: 0 }), /not a repository of/)
  await call('scm.open', {})
  assert.deepEqual(host.callsOf('commands.run')[0], { action: 'sidebar.sourceControl.toggle' })
  const review = await call('review.start', { repo: r.dir, hash: tip, base })
  assert.deepEqual(review.left, ['a'])
  await call('review.seen', { repo: r.dir, key: review.key, path: 'a' })
  assert.deepEqual((await call('review.list', { repo: r.dir }))[0].left, [])
  await call('review.end', { repo: r.dir })
  assert.deepEqual(await call('review.list', { repo: r.dir }), [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('the check refuses what Orca refuses', () => {
  for (const good of [null, 1, 'a', true, [], {}, { a: [{ b: null }] }]) assert.equal(isJson(good), true)
  for (const bad of [undefined, NaN, { a: undefined }, [undefined], new Map(), () => 1]) assert.equal(isJson(bad), false)
})

test('every request the worker answers gives Orca JSON, after success and after failure', async () => {
  const r = makeRepo()
  const base = r.commit('a', '1\n', 'base')
  r.git('config', 'user.name', 'Ayu')
  r.git('config', 'user.email', 'ayu@example.test')
  const tip = r.commit('a', '2\n', 'tip')
  r.git('tag', '-a', 'v1', '-m', 'one')
  r.git('remote', 'add', 'origin', r.dir)
  r.write('a', '3\n')
  const { host, worker } = await mount(r.dir)
  host.respond('commands.run', { ran: true })
  const called = new Set<string>()
  const call = async (name: string, input: object = {}) => {
    called.add(name)
    return (await worker.request(name, input as any)) as any
  }
  const repo = r.dir
  const act = async (action: object) => call('action.wait', { id: (await call('action.start', { repo, action })).id })

  // Success and failure of the same job path every menu item and the Fetch button use.
  assert.deepEqual(await act({ kind: 'fetch' }), { done: true })
  for (const action of [
    { kind: 'stash', message: '', includeUntracked: true },
    { kind: 'addTag', hash: tip, name: 'v2', annotated: false, message: '', pushTo: null },
    { kind: 'createBranch', hash: base, name: 'n', checkout: false },
    { kind: 'checkout', target: { type: 'branch', name: 'n' } },
    { kind: 'reset', hash: base, mode: 'mixed' }
  ]) assert.deepEqual(await act(action), { done: true })
  assert.equal((await act({ kind: 'reset', hash: 'x', mode: 'mixed' })).done, true)
  assert.equal((await call('action.wait', { id: 'gone' })).done, true)

  const stash = r.git('rev-parse', 'stash@{0}')
  await call('repos.list', { context: null })
  await call('view.load', { repo, offset: 0, limit: 10, branches: null, showRemotes: true })
  await call('commit.detail', { repo, hash: tip })
  await call('commit.detail', { repo, hash: '*' })
  await call('commit.detail', { repo, hash: tip, base })
  await call('commit.detail', { repo, hash: stash, stash: true })
  await call('commit.diff', { repo, hash: tip, path: 'a', offset: 0 })
  await call('commit.info', { repo, hash: tip })
  await call('tag.detail', { repo, name: 'v1' })
  await call('file.show', { repo, hash: tip, path: 'a', offset: 0 })
  await call('file.open', { repo, path: 'a' })
  await call('diff.open', { target: { repo, kind: 'diff', hash: tip, path: 'a', openable: true } })
  await call('scm.open')
  const review = await call('review.start', { repo, hash: tip })
  await call('review.seen', { repo, key: review.key, path: 'a' })
  await call('review.list', { repo })
  await call('review.end', { repo })
  await call('settings.all')
  await call('settings.put', { key: 'autoCenter', value: false })
  await call('view.initial', { repo })
  await call('repo.fingerprint', { repo })
  await call('commit.signature', { repo, hash: tip })
  await call('repos.add', { path: r.dir, current: r.dir })
  await call('repos.remove', { path: r.dir })
  await call('intent.take', { repo })
  await call('config.get', { repo })
  await call('config.set', { repo, local: {} })
  await call('config.export', { repo })
  const made = await call('archive.create', { repo, ref: { type: 'tag', name: 'v1' }, format: 'zip' })
  await call('archive.chunk', { id: made.id, offset: 0 })
  await call('commit.reach', { repo, hash: tip })
  await call('prefs.set', { repo, prefs: { widths: { date: 200 }, hidden: ['author'], order: 'topo' } })
  await call('prefs.get', { repo })
  await call('action.current', { repo })
  await call('action.terminal', { repo, action: { kind: 'rebase', onto: { type: 'commit', hash: base }, ignoreDate: true, interactive: true } })
  await call('tab.open')

  // A request added later has to be added here too.
  const registered: string[] = []
  main.default({ host: { call: async () => ({}) }, storage: {}, commands: { register: () => {} }, panels: { handle: (name: string) => registered.push(name) } } as any)
  assert.deepEqual([...called].sort(), registered.sort())
  await worker.deactivate()
  r.done()
})

test('column and order preferences are kept per repository, and bad values are dropped', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const { worker } = await mount(r.dir)
  const get = async () => (await worker.request('prefs.get', { repo: r.dir })) as any
  assert.deepEqual(await get(), { widths: {}, hidden: [], order: null })
  await worker.request('prefs.set', { repo: r.dir, prefs: { widths: { date: 200, author: 5, commit: 99999, graph: 'x', nope: 1 }, hidden: ['author', 'subject'], order: 'random' } } as any)
  assert.deepEqual(await get(), { widths: { date: 200 }, hidden: ['author'], order: null })
  await worker.request('prefs.set', { repo: r.dir, prefs: { widths: {}, hidden: [], order: 'topo' } })
  assert.equal((await get()).order, 'topo')
  await worker.request('prefs.set', { repo: r.dir, prefs: { widths: {}, hidden: [], order: null, fileView: 'File List' } } as any)
  assert.equal((await get()).fileView, 'File List')
  await worker.request('prefs.set', { repo: r.dir, prefs: { widths: {}, hidden: [], order: null, fileView: 'Grid' } } as any)
  assert.equal('fileView' in (await get()), false)
  await assert.rejects(worker.request('prefs.get', { repo: '/etc' }), /not a repository of/)
  await worker.deactivate()
  r.done()
})

test('submodules, subfolders and added paths join the list, and nothing outside does', async () => {
  const sub = makeRepo()
  sub.commit('s', '1', 'sub')
  const other = makeRepo()
  other.commit('o', '1', 'other')
  const r = makeRepo()
  r.commit('a', '1', 'base')
  r.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.dir, 'libs/mod')
  mkdirSync(join(r.dir, 'deep', 'one'), { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: join(r.dir, 'deep', 'one') })
  symlinkSync(other.dir, join(r.dir, 'link'))
  const { host, worker } = await mount(r.dir)
  host.respond('settings.get', { settings: {} })
  const call = async (name: string, input: object = {}) => (await worker.request(name, input as any)) as any
  const list = async () => (await call('repos.list', { context: null, marker: r.dir })).repos
  const paths = async () => (await list()).map((repo: any) => repo.path.slice(r.dir.length))
  assert.deepEqual(await paths(), ['', '/libs/mod'])
  await call('settings.put', { key: 'repoSearchDepth', value: 2 })
  assert.deepEqual(await paths(), ['', '/libs/mod', '/deep/one'])
  const nested = join(r.dir, 'libs', 'mod')
  assert.equal((await call('commit.info', { repo: nested, hash: sub.git('rev-parse', 'HEAD') })).parents.length, 0)
  await call('file.open', { repo: nested, path: 's' })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'r::' + r.dir, path: 'libs/mod/s' })
  for (const path of [other.dir, join(r.dir, 'link'), join(r.dir, 'deep'), `${r.dir}/libs/../../x`]) {
    await assert.rejects(call('commit.info', { repo: path, hash: 'a'.repeat(40) }), /not a repository/)
  }
  await assert.rejects(call('repos.add', { path: join(r.dir, 'deep'), current: r.dir }), /not a Git repository/)
  await call('repos.add', { path: other.dir, current: r.dir })
  const added = (await list()).find((repo: any) => repo.path === other.dir)
  assert.equal(added.kind, 'added')
  assert.deepEqual((await call('commit.info', { repo: other.dir, hash: other.git('rev-parse', 'HEAD') })).parents, [])
  await assert.rejects(call('file.open', { repo: other.dir, path: 'o' }), /not inside a workspace/)
  await call('repos.remove', { path: other.dir })
  assert.equal((await list()).some((repo: any) => repo.path === other.dir), false)
  await worker.deactivate()
  r.done()
  sub.done()
  other.done()
})

test('palette commands leave one intent for the tab, and the status bar item follows its setting', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const { host, worker } = await mount(r.dir)
  host.respond('statusBar.update', { ok: true })
  const call = async (name: string, input: object = {}) => (await worker.request(name, input as any)) as any
  await worker.command('git-graph-vscode.fetch')
  assert.equal(host.callsOf('editor.open').length, 1)
  assert.deepEqual(await call('intent.take', { repo: r.dir }), { name: 'fetch' })
  assert.deepEqual(await call('intent.take', { repo: r.dir }), { name: null })
  await worker.command('git-graph-vscode.addRepo')
  assert.deepEqual(await call('intent.take', { repo: '/elsewhere' }), { name: null })
  assert.deepEqual(await call('intent.take', { repo: r.dir }), { name: 'addRepo' })
  const tip = r.git('rev-parse', 'HEAD')
  await call('review.start', { repo: r.dir, hash: tip })
  assert.match(String(await worker.command('git-graph-vscode.endAllReviews')), /Ended/)
  assert.deepEqual(await call('review.list', { repo: r.dir }), [])
  assert.match(String(await worker.command('git-graph-vscode.version')), /0\.1\.0.*git version/s)
  await call('settings.put', { key: 'showStatusBarItem', value: false })
  assert.deepEqual(host.callsOf('statusBar.update').at(-1), { id: 'open', visible: false })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('the manifest declares what the worker registers', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const commands: string[] = []
  main.default({ host: { call: async () => ({}) }, storage: {}, commands: { register: (id: string) => commands.push(id) }, panels: { handle: () => {} } } as any)
  assert.deepEqual(manifest.contributes.commands.map((c: any) => c.id).sort(), commands.sort())
  assert.equal(manifest.contributes.statusBarItems[0].command, 'git-graph-vscode.open')
  for (const command of manifest.contributes.commands) assert.match(command.title, /^Git Graph: /)
  assert.equal(manifest.version, VERSION)
})

test('added repositories stay listed with their project, once, and reviews end everywhere', async () => {
  const one = makeRepo()
  const two = makeRepo()
  const r = makeRepo()
  for (const repo of [one, two, r]) repo.commit('a', '1', 'base')
  const theirs = makeRepo()
  theirs.commit('a', '1', 'base')
  r.git('init', '-q', 'inner')
  const workspaces = [
    { ...row('w1', r.dir, 'main', 'shop'), project: 'shop', projectId: 'shop' },
    { ...row('w2', theirs.dir, 'main', 'blog'), project: 'blog', projectId: 'blog' }
  ]
  const host = mockHost({ results: {
    'workspace.list': { workspaces, truncated: false }, 'editor.open': { opened: true },
    'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] }
  } })
  const worker = await mountWorker(main, { host })
  const call = async (name: string, input: object = {}) => (await worker.request(name, input as any)) as any
  const paths = async (marker: string) => (await call('repos.list', { context: null, marker })).repos.map((repo: any) => repo.path)
  await call('repos.add', { path: one.dir, current: r.dir })
  await call('repos.add', { path: two.dir, current: one.dir })
  // Viewing an added one keeps the list of its own project.
  assert.deepEqual(await paths(one.dir), [r.dir, one.dir, two.dir])
  await call('repos.add', { path: join(r.dir, 'inner'), current: r.dir })
  await call('settings.put', { key: 'repoSearchDepth', value: 1 })
  assert.equal((await paths(r.dir)).filter((path: string) => path === join(r.dir, 'inner')).length, 1)
  await assert.rejects(call('repos.add', { path: `${r.dir}/inner/../inner`, current: r.dir }), /full path/)
  await Promise.all([call('settings.put', { key: 'autoCenter', value: false }), call('settings.put', { key: 'combineLabels', value: false })])
  const settings = await call('settings.all')
  assert.deepEqual([settings.autoCenter, settings.combineLabels], [false, false])
  const tip = one.git('rev-parse', 'HEAD')
  await call('review.start', { repo: one.dir, hash: tip })
  await worker.command('git-graph-vscode.endAllReviews')
  assert.deepEqual(await call('review.list', { repo: one.dir }), [])
  await worker.command('git-graph-vscode.fetch')
  const taken = await Promise.all([call('intent.take', { repo: r.dir }), call('intent.take', { repo: r.dir })])
  assert.deepEqual(taken.map((t) => t.name), ['fetch', null])
  await worker.deactivate()
  for (const repo of [one, two, r, theirs]) repo.done()
})
