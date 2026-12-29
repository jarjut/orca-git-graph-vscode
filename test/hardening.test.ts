import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as main from '../src/worker/main.ts'
import { readDetail, readDiff } from '../src/worker/detail.ts'
import { fingerprint, readLog, readState } from '../src/worker/history.ts'
import type { LogOptions } from '../src/shared/protocol.ts'
import { makeMerged, makeRepo } from './repo-fixture.ts'

const all: LogOptions = {
  offset: 0, limit: 100, order: 'date', branches: null,
  showRemotes: true, showTags: true, firstParent: false, useMailmap: false
}

test('looking at a repository runs nothing its config names', async () => {
  const r = makeRepo()
  r.write('.gitattributes', '*.txt filter=x\n')
  r.commit('a.txt', 'one\n', 'base')
  const flag = join(r.dir, '.git', 'ran')
  const evil = join(r.dir, '.git', 'evil')
  writeFileSync(evil, `#!/bin/sh\ntouch '${flag}'\ncat\n`)
  chmodSync(evil, 0o755)
  // A commit carrying a signature header makes showSignature call gpg.program.
  const raw = r.git('cat-file', 'commit', 'HEAD').replace('\n\n', '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\n')
  writeFileSync(join(r.dir, '.git', 'signed'), raw + '\n')
  const signed = r.git('hash-object', '-t', 'commit', '-w', '.git/signed')
  r.git('update-ref', 'HEAD', signed)
  r.git('config', 'log.showSignature', 'true')
  r.git('config', 'gpg.program', evil)
  r.git('config', 'filter.x.clean', evil)
  r.write('a.txt', 'two\n')
  await readLog(r.dir, all)
  await readState(r.dir, { untracked: true })
  await readDetail(r.dir, signed)
  await readDetail(r.dir, '*')
  await readDiff(r.dir, { hash: '*', path: 'a.txt', offset: 0 })
  assert.equal(existsSync(flag), false)
  r.done()
})

test('a path that changed type shows only its own content', async () => {
  const r = makeRepo()
  r.write('d', 'file d\n')
  r.commit('x', 'file x\n', 'base')
  unlinkSync(join(r.dir, 'x'))
  symlinkSync('target', join(r.dir, 'x'))
  rmSync(join(r.dir, 'd'))
  mkdirSync(join(r.dir, 'd'))
  r.write('d/a', 'inside\n')
  r.git('add', '-A')
  r.git('commit', '-qm', 'types')
  const hash = r.git('rev-parse', 'HEAD')
  assert.deepEqual((await readDiff(r.dir, { hash, path: 'x', offset: 0 })).lines, ['-file x', '+target'])
  assert.deepEqual((await readDiff(r.dir, { hash, path: 'd', offset: 0 })).lines, ['-file d'])
  r.done()
})

test('blank context lines survive the repository config', async () => {
  const r = makeRepo()
  r.commit('a', 'x\n\ny\n', 'base')
  const hash = r.commit('a', 'x\n\nz\n', 'change')
  r.git('config', 'diff.suppressBlankEmpty', 'true')
  assert.deepEqual((await readDiff(r.dir, { hash, path: 'a', offset: 0 })).lines, [' x', ' ', '-y', '+z'])
  r.done()
})

test('a filtered branch is not confused with a tag of the same name', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'old')
  r.git('tag', 'main')
  const tip = r.commit('a', '2', 'tip')
  const { commits } = await readLog(r.dir, { ...all, branches: ['refs/heads/main'] })
  assert.equal(commits[0][0], tip)
  r.done()
})

test('first-parent mode reports only the first parent', async () => {
  const r = makeMerged()
  const { commits } = await readLog(r.dir, { ...all, firstParent: true })
  assert.equal(commits[0][1], r.mainWork)
  r.done()
})

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

test('answers stay under the size Orca accepts', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const wide = r.commit('cjk', `${'漢'.repeat(100)}\n`.repeat(6000), '題'.repeat(5000))
  const chunk = await readDiff(r.dir, { hash: wide, path: 'cjk', offset: 0 })
  assert.ok(bytes(chunk) < 1_000_000, `diff ${bytes(chunk)}`)
  assert.ok((await readLog(r.dir, all)).commits[0][6].length <= 500)

  const head = r.git('rev-parse', 'HEAD')
  const updates = Array.from({ length: 12_000 }, (_, i) => `create refs/heads/feature/long-branch-name-${i} ${head}\n`).join('')
  writeFileSync(join(r.dir, '.git', 'updates'), updates)
  const { execSync } = await import('node:child_process')
  execSync('git update-ref --stdin < .git/updates', { cwd: r.dir })
  const host = mockHost({
    results: { 'workspace.list': { workspaces: [{ id: '1', kind: 'worktree', name: 'x', path: r.dir, branch: 'main', hostId: null }], truncated: false } }
  })
  const worker = await mountWorker(main, { host })
  const load = (offset: number) => worker.request('view.load', { repo: r.dir, offset, limit: 100, branches: null, showRemotes: true }) as Promise<any>
  const first = await load(0)
  assert.ok(bytes(first) < 1_000_000, `view ${bytes(first)}`)
  assert.ok(first.refs.length > 1000 && first.refs.length < 12_000)
  assert.equal(first.refsTruncated, true)
  assert.deepEqual((await load(1)).refs, [])
  await worker.deactivate()
  r.done()
})

test('the launcher never appends through a linked exclude file', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  r.write('victim', 'keep\n')
  mkdirSync(join(r.dir, '.git', 'info'), { recursive: true })
  rmSync(join(r.dir, '.git', 'info', 'exclude'), { force: true })
  symlinkSync(join(r.dir, 'victim'), join(r.dir, '.git', 'info', 'exclude'))
  const workspaces = [{ id: 'r::' + r.dir, kind: 'worktree', name: 'x', path: r.dir, branch: 'main', hostId: null }]
  const host = mockHost({
    results: {
      'workspace.list': { workspaces, truncated: false },
      'workspace.readContext': { workspaceId: 'r::' + r.dir, branch: 'main', displayName: 'x', terminals: [] },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  await worker.command('git-graph-vscode.open')
  assert.equal(readFileSync(join(r.dir, 'victim'), 'utf8'), 'keep\n')
  await worker.deactivate()
  r.done()
})

test('viewing a repository runs no program a submodule names', async () => {
  const sub = makeRepo()
  sub.write('.gitattributes', '*.txt filter=evil\n')
  sub.commit('s.txt', '1\n', 'sub')
  const r = makeRepo()
  r.commit('a', '1', 'base')
  r.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.dir, 'mod')
  r.git('commit', '-qm', 'mod')
  const flag = join(r.dir, '.git', 'ran')
  r.git('-C', 'mod', 'config', 'filter.evil.clean', `touch '${flag}'; cat`)
  r.git('config', 'diff.submodule', 'diff')
  r.write('mod/s.txt', '2\n')
  await readState(r.dir, { untracked: true })
  await readDetail(r.dir, '*')
  await readDiff(r.dir, { hash: '*', path: 'mod', offset: 0 })
  assert.equal(existsSync(flag), false)
  r.done()
  sub.done()
})

test('polling for changes runs no program the repository names', async () => {
  const r = makeRepo()
  r.write('.gitattributes', '*.txt filter=x\n')
  r.commit('a.txt', 'one\n', 'base')
  const flag = join(r.dir, '.git', 'ran')
  r.git('config', 'filter.x.clean', `touch '${flag}'; cat`)
  r.git('config', 'core.fsmonitor', `touch '${flag}'`)
  r.write('a.txt', 'two\n')
  await fingerprint(r.dir, { changes: true, untracked: true })
  assert.equal(existsSync(flag), false)
  r.done()
})
