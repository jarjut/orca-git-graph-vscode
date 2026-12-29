import { assert, test } from 'orca/testing'
import { symlinkSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDetail, readDiff, readFileAt } from '../src/worker/detail.ts'
import { makeMerged, makeRepo } from './repo-fixture.ts'

const odd = 'a b\n-c "q".txt'

test('detail compares a merge with its first parent and a root with nothing', async () => {
  const r = makeMerged()
  const merge = await readDetail(r.dir, r.merge)
  assert.deepEqual(merge.parents, [r.mainWork, r.side])
  assert.equal(merge.message, 'merge side')
  assert.deepEqual(merge.files, [{ status: 'A', path: 'b.txt', added: 1, removed: 0 }])
  const root = await readDetail(r.dir, r.base)
  assert.deepEqual(root.files, [{ status: 'A', path: 'a.txt', added: 1, removed: 0 }])
  await assert.rejects(readDetail(r.dir, '--all'))
  r.done()
})

test('a rename keeps both names', async () => {
  const r = makeRepo()
  r.commit('old.txt', 'x\ny\nz\n', 'base')
  renameSync(join(r.dir, 'old.txt'), join(r.dir, 'new.txt'))
  r.git('add', '-A')
  r.git('commit', '-qm', 'rename')
  const d = await readDetail(r.dir, r.git('rev-parse', 'HEAD'))
  assert.deepEqual(d.files, [{ status: 'R', path: 'new.txt', oldPath: 'old.txt', added: 0, removed: 0 }])
  r.done()
})

test('an awkward file name survives detail and diff', async () => {
  const r = makeRepo()
  r.commit('a', '1\n', 'base')
  const hash = r.commit(odd, 'hello\n', 'odd')
  const d = await readDetail(r.dir, hash)
  assert.equal(d.files[0].path, odd)
  const diff = await readDiff(r.dir, { hash, path: odd, offset: 0 })
  assert.deepEqual(diff, { lines: ['+hello'], next: null, binary: false })
  r.done()
})

test('uncommitted changes include untracked files without following symlinks', async () => {
  const r = makeRepo()
  r.commit('a', '1\n', 'base')
  r.write('a', '2\n')
  r.write('new', 'n\n')
  symlinkSync('/etc/hostname', join(r.dir, 'link'))
  const d = await readDetail(r.dir, '*')
  assert.deepEqual(d.files.map((f) => [f.status, f.path]), [['M', 'a'], ['U', 'link'], ['U', 'new']])
  assert.deepEqual((await readDiff(r.dir, { hash: '*', path: 'a', offset: 0 })).lines, ['-1', '+2'])
  assert.deepEqual((await readDiff(r.dir, { hash: '*', path: 'new', offset: 0 })).lines, ['+n'])
  assert.deepEqual((await readDiff(r.dir, { hash: '*', path: 'link', offset: 0 })).lines, ['+/etc/hostname'])
  await assert.rejects(readDiff(r.dir, { hash: '*', path: '../outside', offset: 0 }))
  r.done()
})

test('a repository with no commit still lists its files', async () => {
  const r = makeRepo()
  r.write('new', 'n\n')
  assert.deepEqual((await readDetail(r.dir, '*')).files.map((f) => f.path), ['new'])
  r.done()
})

test('large diffs arrive in chunks and binary files are flagged', async () => {
  const r = makeRepo()
  r.commit('a', '1\n', 'base')
  const big = r.commit('big', `${'x'.repeat(999)}\n`.repeat(900), 'big')
  const first = await readDiff(r.dir, { hash: big, path: 'big', offset: 0 })
  assert.ok(first.next !== null && first.next < 900)
  const second = await readDiff(r.dir, { hash: big, path: 'big', offset: first.next! })
  assert.equal(first.lines.length + second.lines.length, 900)
  writeFileSync(join(r.dir, 'bin'), Buffer.from([0, 1, 2]))
  assert.equal((await readDiff(r.dir, { hash: '*', path: 'bin', offset: 0 })).binary, true)
  r.done()
})

test('a stash shows its changes and the untracked files it took', async () => {
  const r = makeRepo()
  r.commit('a', '1\n', 'base')
  r.write('a', '2\n')
  r.write('new', 'fresh\n')
  r.git('stash', 'push', '--include-untracked')
  const hash = r.git('rev-parse', 'stash@{0}')
  const detail = await readDetail(r.dir, hash, {}, { stash: true })
  const third = r.git('rev-parse', 'stash@{0}^3')
  // git's own index and untracked commits are not parents anyone can visit.
  assert.deepEqual(detail.parents, [r.git('rev-parse', 'HEAD')])
  assert.deepEqual(detail.files.map((f) => [f.status, f.path, f.at]), [['M', 'a', undefined], ['U', 'new', third]])
  assert.deepEqual((await readDiff(r.dir, { hash: third, path: 'new', offset: 0 })).lines, ['+fresh'])
  r.done()
})

test('two commits, and a commit and the working tree, can be compared', async () => {
  const r = makeRepo()
  const one = r.commit('a', '1\n', 'one')
  r.commit('b', 'b\n', 'two')
  const three = r.commit('a', '3\n', 'three')
  const between = await readDetail(r.dir, three, {}, { base: one })
  assert.equal(between.base, one)
  assert.deepEqual(between.files.map((f) => [f.status, f.path]), [['M', 'a'], ['A', 'b']])
  r.write('a', '4\n')
  r.write('loose', 'x\n')
  const working = await readDetail(r.dir, '*', {}, { base: one })
  assert.deepEqual(working.files.map((f) => [f.status, f.path]), [['M', 'a'], ['A', 'b'], ['U', 'loose']])
  assert.deepEqual((await readDiff(r.dir, { hash: '*', base: one, path: 'a', offset: 0 })).lines, ['-1', '+4'])
  assert.deepEqual((await readDiff(r.dir, { hash: three, base: one, path: 'a', offset: 0 })).lines, ['-1', '+3'])
  r.done()
})

test('a file can be read as it was at a revision', async () => {
  const r = makeRepo()
  const one = r.commit('-odd name', 'x\ny\n', 'one')
  r.write('-odd name', 'changed\n')
  r.commit('bin', 'a\0b', 'two')
  assert.deepEqual((await readFileAt(r.dir, { hash: one, path: '-odd name', offset: 0 })).lines, [' x', ' y'])
  const head = r.git('rev-parse', 'HEAD')
  assert.equal((await readFileAt(r.dir, { hash: head, path: 'bin', offset: 0 })).binary, true)
  await assert.rejects(readFileAt(r.dir, { hash: one, path: '../x', offset: 0 }), /Invalid path/)
  await assert.rejects(readFileAt(r.dir, { hash: 'HEAD', path: 'a', offset: 0 }), /Not a commit/)
  await assert.rejects(readFileAt(r.dir, { hash: one, path: 'missing', offset: 0 }))
  r.done()
})

test('a file missing from the index is compared by what is on disk', async () => {
  const r = makeRepo()
  r.commit('a', '1\n', 'base')
  const has = r.commit('new', 'hello\n', 'adds new')
  r.git('rm', '-q', '--cached', 'new')
  assert.deepEqual((await readDiff(r.dir, { hash: '*', base: has, path: 'new', offset: 0 })).lines, [' hello'])
  assert.deepEqual((await readDetail(r.dir, '*', {}, { base: has })).files, [])
  r.write('new', 'bye\n')
  assert.deepEqual((await readDiff(r.dir, { hash: '*', base: has, path: 'new', offset: 0 })).lines, ['-hello', '+bye'])
  assert.deepEqual((await readDetail(r.dir, '*', {}, { base: has })).files.map((f) => [f.status, f.path]), [['M', 'new']])
  // Without a base, git's own view stands: removed from the index, and untracked.
  assert.deepEqual((await readDetail(r.dir, '*')).files.map((f) => f.status).sort(), ['D', 'U'])
  r.done()
})

test('file contents are read in the chosen encoding', async () => {
  const r = makeRepo()
  writeFileSync(join(r.dir, 'l.txt'), Buffer.from('caf\xe9\n', 'latin1'))
  r.git('add', '-A')
  r.git('commit', '-qm', 'latin')
  const hash = r.git('rev-parse', 'HEAD')
  const options = { encoding: 'windows-1252' }
  assert.deepEqual((await readFileAt(r.dir, { hash, path: 'l.txt', offset: 0 }, options)).lines, [' café'])
  assert.deepEqual((await readDiff(r.dir, { hash, path: 'l.txt', offset: 0 }, options)).lines, ['+café'])
  writeFileSync(join(r.dir, 'n'), Buffer.from('\xe9t\xe9\n', 'latin1'))
  assert.deepEqual((await readDiff(r.dir, { hash: '*', path: 'n', offset: 0 }, options)).lines, ['+été'])
  r.done()
})

test('another encoding changes how contents read, not which file is found', async () => {
  const r = makeRepo()
  r.commit('é.txt', 'one\n', 'base')
  r.write('é.txt', 'two\n')
  r.write('ñ.txt', 'new\n')
  const options = { encoding: 'windows-1252' }
  assert.deepEqual((await readDiff(r.dir, { hash: '*', path: 'é.txt', offset: 0 }, options)).lines, ['-one', '+two'])
  assert.deepEqual((await readDiff(r.dir, { hash: '*', path: 'ñ.txt', offset: 0 }, options)).lines, ['+new'])
  r.done()
})
