import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import * as main from '../src/worker/main.ts'
import { BUILTIN } from '../src/shared/config.ts'
import { assertReply } from './orca-json.ts'
import { makeMerged, makeRepo } from './repo-fixture.ts'

const FILE = 'git-graph-vscode.config.json'

async function mount(path: string, settings: object = {}) {
  const row = { id: 'w', kind: 'worktree' as const, name: 'demo', path, branch: 'main', hostId: null }
  const host = mockHost({ results: { 'workspace.list': { workspaces: [row], truncated: false }, 'settings.get': { settings } } })
  const worker = await mountWorker(main, { host })
  const call = async (name: string, input: object) => {
    const output = (await worker.request(name, input as any)) as any
    assertReply(name, output)
    return output
  }
  return { worker, call }
}
const load = (repo: string) => ({ repo, offset: 0, limit: 50, branches: null, showRemotes: true })

test('the person overrides the committed file, which overrides the settings', async () => {
  const r = makeMerged()
  const { worker, call } = await mount(r.dir)
  let view = await call('config.get', { repo: r.dir })
  assert.equal(view.hasFile, false)
  assert.deepEqual(view.config, { showTags: true, showStashes: true, includeReflogs: false, firstParent: false })
  writeFileSync(join(r.dir, FILE), JSON.stringify({
    showTags: false, gitPath: '/tmp/evil', issue: { regex: '#(\\d+)', url: 'https://t.example/$1' }, pr: { template: 'file:///x' }
  }))
  view = await call('config.get', { repo: r.dir })
  assert.deepEqual(view.file, { showTags: false, issue: { regex: '#(\\d+)', url: 'https://t.example/$1' } })
  const loaded = await call('view.load', load(r.dir))
  assert.equal(loaded.refs.some((ref: string) => ref.startsWith('tag ')), false)
  assert.equal(loaded.config.issue.url, 'https://t.example/$1')
  view = await call('config.set', { repo: r.dir, local: { showTags: true, issue: false, junk: 1 } })
  assert.deepEqual(view.local, { showTags: true, issue: false })
  assert.equal(view.config.issue, false)
  assert.equal((await call('view.load', load(r.dir))).refs.some((ref: string) => ref.startsWith('tag ')), true)
  await worker.deactivate()
  r.done()
})

test('a broken, huge or linked config file is ignored', async () => {
  const r = makeRepo()
  r.commit('a', '1', 'base')
  const { worker, call } = await mount(r.dir)
  const file = async () => (await call('config.get', { repo: r.dir })).file
  for (const text of ['{', 'null', JSON.stringify({ showTags: false, pad: 'x'.repeat(70_000) })]) {
    writeFileSync(join(r.dir, FILE), text)
    assert.deepEqual(await file(), {})
    assert.equal((await call('view.load', load(r.dir))).commits.length, 1)
  }
  unlinkSync(join(r.dir, FILE))
  symlinkSync('/etc/hostname', join(r.dir, FILE))
  assert.deepEqual(await file(), {})
  await assert.rejects(call('config.export', { repo: r.dir }), /not a regular file/)
  await worker.deactivate()
  r.done()
})

test('export writes what the repository is using, and reflog commits can be included', async () => {
  const r = makeRepo()
  const base = r.commit('a', '1', 'base')
  r.commit('a', '2', 'dropped')
  r.git('reset', '-q', '--hard', base)
  r.git('remote', 'add', 'origin', 'git@ssh.bitbucket.org:team/app.git')
  const { worker, call } = await mount(r.dir, { customPrProviders: 'Mine=https://p.example/$3/$4' })
  assert.equal((await call('view.load', load(r.dir))).commits.length, 1)
  const view = await call('config.set', { repo: r.dir, local: { includeReflogs: true } })
  assert.deepEqual(view.remotes, [{ name: 'origin', url: 'git@ssh.bitbucket.org:team/app.git', pushUrl: '' }])
  assert.deepEqual(view.providers, [...Object.entries(BUILTIN), ['Mine', 'https://p.example/$3/$4']])
  assert.equal((await call('view.load', load(r.dir))).commits.length, 2)
  await call('config.export', { repo: r.dir })
  const written = JSON.parse(readFileSync(join(r.dir, FILE), 'utf8'))
  assert.deepEqual(written, { showTags: true, showStashes: true, includeReflogs: true, firstParent: false })
  assert.equal((await call('config.get', { repo: r.dir })).hasFile, true)
  await worker.deactivate()
  r.done()
})

test('an archive arrives whole, in pieces, as zip or tar.gz', async () => {
  const r = makeRepo()
  // Incompressible enough to need more than one message.
  const big = Array.from({ length: 60_000 }, (_, i) => Math.sin(i).toString(36)).join('')
  r.commit('big.txt', big, 'base')
  r.git('config', 'tar.tar.gz.command', 'false')
  const { worker, call } = await mount(r.dir)
  const fetch = async (format: string) => {
    const made = await call('archive.create', { repo: r.dir, ref: { type: 'branch', name: 'main' }, format })
    const parts: Buffer[] = []
    for (let offset: number | null = 0; offset !== null; ) {
      const piece: { data: string; next: number | null } = await call('archive.chunk', { id: made.id, offset })
      parts.push(Buffer.from(piece.data, 'base64'))
      offset = piece.next
    }
    const all = Buffer.concat(parts)
    assert.equal(all.length, made.size)
    return { all, made, parts: parts.length }
  }
  const zip = await fetch('zip')
  assert.equal(zip.all.subarray(0, 2).toString(), 'PK')
  assert.match(zip.made.name, /-main\.zip$/)
  const tar = await fetch('tar.gz')
  assert.equal(gunzipSync(tar.all).includes(big.slice(0, 100)), true)
  await assert.rejects(call('archive.chunk', { id: tar.made.id, offset: 0 }), /again/)
  await assert.rejects(call('archive.create', { repo: r.dir, ref: { type: 'branch', name: '--output=x' }, format: 'zip' }), /Invalid ref/)
  await assert.rejects(call('archive.create', { repo: r.dir, ref: { type: 'tag', name: 'main' }, format: 'exe' }), /format/)
  await worker.deactivate()
  r.done()
})

test('a command in the repository config is never run for an archive', async () => {
  const r = makeRepo()
  r.write('.gitattributes', '*.txt filter=x\n')
  r.commit('a.txt', '1\n', 'base')
  const flag = join(r.dir, '.git', 'ran')
  r.git('config', 'filter.x.smudge', `touch '${flag}'; cat`)
  r.git('config', 'filter.x.required', 'true')
  const { worker, call } = await mount(r.dir)
  const create = (format: string) => call('archive.create', { repo: r.dir, ref: { type: 'branch', name: 'main' }, format })
  await create('zip')
  await create('tar.gz')
  for (const key of ['tar.zip.command', 'tar.tar.command']) {
    r.git('config', key, `touch '${flag}'; cat`)
    await assert.rejects(create(key === 'tar.zip.command' ? 'zip' : 'tar.gz'), /its own command/)
    r.git('config', '--unset', key)
  }
  assert.equal(existsSync(flag), false)
  await worker.deactivate()
  r.done()
})

test('reflogs add dropped commits without repeating stashes', async () => {
  const r = makeRepo()
  const base = r.commit('a', '1\n', 'base')
  r.commit('a', '2\n', 'dropped')
  r.git('reset', '-q', '--hard', base)
  r.write('a', '3\n')
  r.git('stash', 'push', '-q')
  const { worker, call } = await mount(r.dir, { includeReflogs: true })
  const view = await call('view.load', load(r.dir))
  assert.deepEqual(view.commits.map((row: any) => row[6]).sort(), ['base', 'dropped'])
  assert.equal(view.stashes.length, 1)
  const config = await call('config.set', { repo: r.dir, local: { includeReflogs: false } })
  assert.equal(config.inherited.includeReflogs, true)
  await worker.deactivate()
  r.done()
})

test('a large tar that compresses well is not refused', async () => {
  const r = makeRepo()
  r.commit('zeros', '0'.repeat(9 * 1024 * 1024), 'base')
  const { worker, call } = await mount(r.dir)
  const made = await call('archive.create', { repo: r.dir, ref: { type: 'branch', name: 'main' }, format: 'tar.gz' })
  assert.equal(made.size < 100_000, true)
  await worker.deactivate()
  r.done()
})
