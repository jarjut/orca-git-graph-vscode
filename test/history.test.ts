import { assert, test } from 'orca/testing'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fingerprint, readInitialBranches, readLog, readReach, readSignature, readUnrelated, readRefs, readStashes, readState } from '../src/worker/history.ts'
import type { LogOptions } from '../src/shared/protocol.ts'
import { makeMerged, makeRepo } from './repo-fixture.ts'

const all: LogOptions = {
  offset: 0, limit: 100, order: 'date', branches: null,
  showRemotes: true, showTags: true, firstParent: false, useMailmap: false
}

test('log lists commits newest first with parents, and pages', async () => {
  const r = makeMerged()
  const { commits, more } = await readLog(r.dir, all)
  assert.equal(commits.length, 4)
  assert.equal(more, false)
  assert.equal(commits[0][0], r.merge)
  assert.equal(commits[0][1], `${r.mainWork} ${r.side}`)
  assert.equal(commits[0][6], 'merge side')
  const page = await readLog(r.dir, { ...all, limit: 2 })
  assert.equal(page.commits.length, 2)
  assert.equal(page.more, true)
  const rest = await readLog(r.dir, { ...all, offset: 2 })
  assert.equal(rest.commits.length, 2)
  r.done()
})

test('log follows only the selected branches', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  r.git('checkout', '-q', '-b', 'side')
  const side = r.commit('b', '2', 'side only')
  r.git('checkout', '-q', 'main')
  const picked = await readLog(r.dir, { ...all, branches: ['refs/heads/main'] })
  assert.ok(!picked.commits.some((c) => c[0] === side))
  await assert.rejects(readLog(r.dir, { ...all, branches: ['--all'] }))
  r.done()
})

test('refs give the commit hash for an annotated tag', async () => {
  const r = makeMerged()
  const refs = await readRefs(r.dir)
  assert.deepEqual(refs.find((x) => x.kind === 'tag'), { kind: 'tag', name: 'v1', hash: r.merge, annotated: true })
  assert.ok(refs.some((x) => x.kind === 'head' && x.name === 'side' && x.hash === r.side))
  r.done()
})

test('an empty repository has no commits and no head', async () => {
  const r = makeRepo()
  r.write('new.txt', 'x')
  assert.deepEqual(await readLog(r.dir, all), { commits: [], more: false })
  assert.deepEqual(await readState(r.dir, { untracked: true }), { head: null, branch: 'main', changes: 1 })
  assert.deepEqual(await readState(r.dir, { untracked: false }), { head: null, branch: 'main', changes: 0 })
  r.done()
})

test('stashes are listed newest first with the commit they sit on', async () => {
  const r = makeRepo()
  const base = r.commit('a', '1\n', 'base')
  assert.deepEqual(await readStashes(r.dir), [])
  r.write('a', '2\n')
  r.git('stash', 'push', '-m', 'first')
  r.write('a', '3\n')
  r.git('stash', 'push', '-m', 'second')
  const stashes = await readStashes(r.dir)
  assert.deepEqual(stashes.map((s) => s.subject), ['On main: second', 'On main: first'])
  assert.equal(stashes[0].base, base)
  assert.equal(stashes[1].hash, r.git('rev-parse', 'stash@{1}'))
  r.done()
})

test('glob patterns pick branches, and one that matches nothing shows nothing', async () => {
  const r = makeMerged()
  r.git('checkout', '-q', '-b', 'feature/x', r.base)
  const x = r.commit('x', '1', 'on x')
  r.git('checkout', '-q', 'main')
  const subjects = async (...branches: string[]) => (await readLog(r.dir, { ...all, branches })).commits.map((row) => row[6])
  assert.deepEqual(await subjects('glob:heads/feature/*'), ['on x', 'base'])
  assert.deepEqual(await subjects('glob:heads/nothing/*'), [])
  assert.equal((await subjects('glob:heads/nothing/*', 'refs/heads/side'))[0], 'side work')
  assert.equal((await readLog(r.dir, { ...all, branches: ['glob:heads/feature'] })).commits[0][0], x)
  for (const bad of ['glob:--all', 'glob:heads/../x', 'glob:heads/a b', 'glob:config']) {
    await assert.rejects(readLog(r.dir, { ...all, branches: [bad] }), /Invalid/)
  }
  r.done()
})

test('what contains a commit', async () => {
  const r = makeMerged()
  r.write('a.txt', 'dirty\n')
  r.git('stash', 'push')
  const side = await readReach(r.dir, r.side)
  assert.deepEqual(side, { inHead: true, branches: ['main', 'side'], tags: ['v1'], stashes: ['stash@{0}'] })
  r.git('checkout', '-q', '--detach', r.base)
  assert.equal((await readReach(r.dir, r.side)).inHead, false)
  r.done()
})

test('commits that HEAD does not have are named for muting', async () => {
  const r = makeMerged()
  r.git('checkout', '-q', '-b', 'other', r.base)
  const stray = r.commit('s', '1', 'stray')
  r.git('checkout', '-q', 'main')
  assert.deepEqual(await readUnrelated(r.dir, [stray, r.merge, r.side, r.base]), [stray])
  assert.deepEqual(await readUnrelated(r.dir, []), [])
  r.done()
  const empty = makeRepo()
  assert.deepEqual(await readUnrelated(empty.dir, ['a'.repeat(40)]), [])
  empty.done()
})

test('remote HEADs and commits only tags reach follow their settings', async () => {
  const r = makeMerged()
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  assert.equal((await readRefs(r.dir)).some((ref) => ref.name === 'origin/HEAD'), false)
  assert.equal((await readRefs(r.dir, {}, true)).some((ref) => ref.name === 'origin/HEAD'), true)
  r.git('checkout', '-q', '--detach')
  r.commit('t', '1', 'only tagged')
  r.git('tag', 'lonely')
  r.git('checkout', '-q', 'main')
  const subjects = async (tagCommits: boolean) => (await readLog(r.dir, { ...all, tagCommits })).commits.map((row) => row[6])
  assert.equal((await subjects(true)).includes('only tagged'), true)
  assert.equal((await subjects(false)).includes('only tagged'), false)
  r.done()
})

test('the branches to show on load are resolved by name or pattern', async () => {
  const r = makeMerged()
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  r.git('branch', 'feature/y')
  assert.equal(await readInitialBranches(r.dir, '', false), null)
  assert.deepEqual(await readInitialBranches(r.dir, 'side; origin/main; feature/*; gone', true), [
    'refs/heads/main', 'refs/heads/side', 'refs/remotes/origin/main', 'glob:heads/feature/*'
  ])
  r.done()
})

test('a signature is checked with the person\'s program, never one the repository names', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  assert.deepEqual(await readSignature(r.dir, r.git('rev-parse', 'HEAD')), { status: 'none', signer: '', key: '' })
  const raw = r.git('cat-file', 'commit', 'HEAD').replace('\n\n', '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\n')
  writeFileSync(join(r.dir, '.git', 'signed'), raw + '\n')
  const signed = r.git('hash-object', '-t', 'commit', '-w', '.git/signed')
  const fake = join(r.dir, '.git', 'fakegpg')
  writeFileSync(fake, '#!/bin/sh\necho "[GNUPG:] NEWSIG"\necho "[GNUPG:] GOODSIG 0123456789ABCDEF Test Signer"\necho "[GNUPG:] TRUST_ULTIMATE 0 pgp"\n')
  chmodSync(fake, 0o755)
  const global = join(r.dir, '.git', 'global')
  writeFileSync(global, `[gpg]\n\tprogram = ${fake}\n`)
  const before = process.env.GIT_CONFIG_GLOBAL
  process.env.GIT_CONFIG_GLOBAL = global
  try {
    assert.deepEqual(await readSignature(r.dir, signed), { status: 'G', signer: 'Test Signer', key: '0123456789ABCDEF' })
    r.git('config', 'gpg.program', fake)
    assert.equal((await readSignature(r.dir, signed)).status, 'skipped')
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL
    else process.env.GIT_CONFIG_GLOBAL = before
  }
  r.done()
})

test('a signature git cannot check is not called unsigned, and an empty pattern shows all', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const raw = r.git('cat-file', 'commit', 'HEAD').replace('\n\n', '\ngpgsig -----BEGIN SSH SIGNATURE-----\n abc\n -----END SSH SIGNATURE-----\n\n')
  writeFileSync(join(r.dir, '.git', 'signed'), raw + '\n')
  const signed = r.git('hash-object', '-t', 'commit', '-w', '.git/signed')
  assert.equal((await readSignature(r.dir, signed)).status, 'E')
  assert.equal(await readInitialBranches(r.dir, 'feature/*', false), null)
  r.done()
})

test('the fingerprint moves with what the graph shows, and only then', async () => {
  const r = makeRepo()
  r.commit('a', '1\n', 'base')
  const read = () => fingerprint(r.dir, { changes: true, untracked: true })
  let last = await read()
  assert.equal(await read(), last)
  const moved = async (what: string) => {
    const now = await read()
    assert.notEqual(now, last, what)
    last = now
  }
  r.write('a', '2\n')
  await moved('a file was edited')
  r.write('a', '22222\n')
  await moved('an already edited file was edited again')
  r.write('new', 'x')
  await moved('a file appeared')
  r.git('stash', 'push', '-q', '-u')
  await moved('stashed')
  r.commit('b', '1\n', 'second')
  await moved('committed')
  r.git('branch', 'side')
  await moved('a branch appeared')
  r.git('tag', 'v')
  await moved('a tag appeared')
  r.git('checkout', '-q', 'side')
  await moved('HEAD moved to another branch')
  r.git('remote', 'add', 'o', '/x')
  await moved('a remote appeared')
  r.git('stash', 'push', '-q', '-u').toString()
  r.write('a', '3\n')
  r.git('stash', 'push', '-q')
  r.write('a', '4\n')
  r.git('stash', 'push', '-q')
  last = await read()
  r.git('stash', 'drop', '-q', 'stash@{1}')
  await moved('an older stash was dropped')
  r.write('a', 'dirty\n')
  assert.notEqual(await fingerprint(r.dir, { changes: false, untracked: false }), await read())
  r.done()
  const empty = makeRepo()
  assert.equal(typeof (await fingerprint(empty.dir, { changes: true, untracked: true })), 'string')
  empty.done()
})

test('a filtered branch that is gone does not break the log', async () => {
  const r = makeMerged()
  const subjects = async (...branches: string[]) => (await readLog(r.dir, { ...all, branches })).commits.map((row) => row[6])
  assert.deepEqual(await subjects('refs/heads/side', 'refs/heads/gone'), ['side work', 'base'])
  // None left: show everything, not an error.
  assert.equal((await subjects('refs/heads/gone')).length, 4)
  const before = await fingerprint(r.dir, { changes: false, untracked: false })
  r.git('notes', 'add', '-m', 'n')
  r.git('update-ref', 'refs/tool/x', 'HEAD')
  assert.equal(await fingerprint(r.dir, { changes: false, untracked: false }), before)
  r.done()
})
