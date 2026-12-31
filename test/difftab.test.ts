import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as main from '../src/worker/main.ts'
import { writeDiffTab } from '../src/worker/difftab.ts'
import { assertInput, assertReply } from './orca-json.ts'
import { makeRepo } from './repo-fixture.ts'

async function mount(path: string) {
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: [{ id: 'w', kind: 'worktree', name: 'demo', path, branch: 'main', hostId: null }], truncated: false
      },
      'workspace.readContext': { workspaceId: 'w', branch: 'main', displayName: 'demo', terminals: [] },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  const call = async (name: string, input: object) => {
    assertInput(name, input)
    const output = (await worker.request(name, input as any)) as any
    assertReply(name, output)
    return output
  }
  return { host, worker, call }
}

const opened = (host: ReturnType<typeof mockHost>) => host.callsOf('editor.open').map((call: any) => (call.params ?? call).path)

test('a change opens in a file of its own, and the same change opens the same file', async () => {
  const r = makeRepo()
  r.commit('a.ts', 'one\n', 'base')
  const hash = r.commit('a.ts', 'two\n', 'work')
  const { host, worker, call } = await mount(r.dir)
  const target = { repo: r.dir, kind: 'diff', hash, path: 'a.ts', openable: true }
  await call('diff.open', { target })
  await call('diff.open', { target })
  await call('diff.open', { target: { ...target, kind: 'file' } })
  const [first, again, whole] = opened(host)
  assert.equal(first, again)
  assert.notEqual(first, whole)
  assert.match(first, new RegExp(`^\\.git-graph-vscode/diffs/[0-9a-f]{12}/a\\.ts @ ${hash.slice(0, 8)}\\.ggdiff$`))
  assert.deepEqual(JSON.parse(readFileSync(join(r.dir, first), 'utf8')), { 'git-graph-vscode-diff': 1, target })
  assert.equal(r.git('status', '--porcelain'), '')
  const excluded = readFileSync(join(r.dir, '.git/info/exclude'), 'utf8').split('\n')
  assert.equal(excluded.filter((line) => line === '/.git-graph-vscode/').length, 1)
  await assert.rejects(call('diff.open', { target: { ...target, path: '../x' } }), /Invalid path/)
  await assert.rejects(call('diff.open', { target: { ...target, hash: '--output=x' } }))
  await assert.rejects(call('diff.open', { target: { ...target, repo: '/etc' } }), /not a repository of/)
  assert.equal(opened(host).length, 3)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  r.done()
})

test('opening a change marks its file seen in the review', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const hash = r.commit('a', '2', 'work')
  const { worker, call } = await mount(r.dir)
  const review = await call('review.start', { repo: r.dir, hash })
  assert.deepEqual(review.left, ['a'])
  await call('diff.open', { target: { repo: r.dir, kind: 'diff', hash, path: 'a', openable: true }, reviewKey: review.key })
  const left = (await call('review.list', { repo: r.dir })).flatMap((item: any) => item.left)
  assert.deepEqual(left, [])
  await worker.deactivate()
  r.done()
})

test('a link committed where the diff files go is not written through', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'ggdiff-ws-'))
  const outside = mkdtempSync(join(tmpdir(), 'ggdiff-out-'))
  symlinkSync(outside, join(workspace, '.git-graph-vscode'))
  const target = { repo: workspace, kind: 'diff' as const, hash: '*', path: 'a', openable: true }
  await assert.rejects(writeDiffTab(workspace, target), /is not a folder/)
  assert.deepEqual(readdirSync(outside), [])
  rmSync(workspace, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

test('old diff files are dropped, and the one just asked for is kept', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'ggdiff-ws-'))
  const root = join(workspace, '.git-graph-vscode', 'diffs')
  mkdirSync(root, { recursive: true })
  for (let i = 0; i < 210; i++) {
    const dir = join(root, i.toString(16).padStart(12, '0'))
    mkdirSync(dir)
    utimesSync(dir, i + 1, i + 1)
  }
  const path = await writeDiffTab(workspace, { repo: workspace, kind: 'diff', hash: '*', path: 'd/a b.ts', openable: true })
  assert.equal(readdirSync(root).length, 200)
  assert.equal(existsSync(join(workspace, path)), true)
  assert.equal(existsSync(join(root, (0).toString(16).padStart(12, '0'))), false)
  assert.equal(path.endsWith('/a b.ts @ uncommitted.ggdiff'), true)
  rmSync(workspace, { recursive: true, force: true })
})
