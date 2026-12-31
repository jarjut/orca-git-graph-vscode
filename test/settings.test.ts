import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import * as main from '../src/worker/main.ts'
import { DEFAULTS } from '../src/shared/protocol.ts'
import { cleanSettings, EXTRA, SCHEMA } from '../src/shared/settings.ts'
import { assertReply } from './orca-json.ts'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const declared = manifest.contributes.settings as { key: string; default: unknown; enum?: unknown[] }[]

test('every setting is described once, in the manifest or in our storage', () => {
  const keys = Object.keys(DEFAULTS).sort()
  assert.deepEqual([...declared.map((s) => s.key), ...EXTRA].sort(), keys)
  // The menu checkboxes are their own section of the screen.
  assert.deepEqual([...SCHEMA.map((s) => s.key), 'hiddenMenuItems'].sort(), keys)
  for (const entry of declared) assert.deepEqual(entry.default, (DEFAULTS as any)[entry.key], entry.key)
  assert.equal(declared.length <= 64, true)
  for (const entry of SCHEMA) if (entry.type === 'choice') assert.ok(entry.options!.includes((DEFAULTS as any)[entry.key]), entry.key)
})

test('a junk value leaves the default in place', () => {
  const cleaned = cleanSettings({
    autoCenter: 'no', repoSearchDepth: 99, detailsLocation: 'Sideways', hiddenMenuItems: [1, 'commit/Drop...'],
    graphColours: 'x'.repeat(5000), fileEncoding: 'windows-1252', nonsense: 1, initialLoad: 1.5
  })
  assert.equal(cleaned.autoCenter, true)
  assert.equal(cleaned.repoSearchDepth, 0)
  assert.equal(cleaned.detailsLocation, 'Inline')
  assert.deepEqual(cleaned.hiddenMenuItems, ['commit/Drop...'])
  assert.equal(cleaned.graphColours, '')
  assert.equal(cleaned.fileEncoding, 'windows-1252')
  assert.equal(cleaned.initialLoad, 300)
  assert.equal('nonsense' in cleaned, false)
})

test('diffs open collapsed, and turning that off is remembered', async () => {
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const worker = await mountWorker(main, { host })
  const all = async () => (await worker.request('settings.all', {} as any)) as any
  assert.equal((await all()).diffCollapseUnchanged, true)
  await worker.request('settings.put', { key: 'diffCollapseUnchanged', value: false } as any)
  assert.equal((await all()).diffCollapseUnchanged, false)
  await worker.deactivate()
})

test('the screen writes manifest settings to Orca and the rest to storage', async () => {
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const worker = await mountWorker(main, { host })
  const call = async (name: string, input: object = {}) => {
    const out = (await worker.request(name, input as any)) as any
    assertReply(name, out)
    return out
  }
  await call('settings.put', { key: 'markdown', value: false })
  await call('settings.put', { key: 'autoCenter', value: false })
  const all = await call('settings.all')
  assert.equal(all.markdown, false)
  assert.equal(all.autoCenter, false)
  assert.equal(host.data().settings.markdown, false)
  assert.equal('autoCenter' in host.data().settings, false)
  await assert.rejects(call('settings.put', { key: 'markdown', value: 'yes' }), /Invalid value/)
  await assert.rejects(call('settings.put', { key: 'nope', value: 1 }), /Unknown setting/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
