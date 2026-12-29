import { assert, test } from 'orca/testing'
import { claim, neighbour, shortcut } from '../src/editor/keys.ts'
import { DEFAULTS, type CommitRow } from '../src/shared/protocol.ts'

const key = (k: string, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) =>
  shortcut({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods }, DEFAULTS)

test('the documented shortcuts, with Ctrl or Cmd', () => {
  assert.equal(key('f', { ctrlKey: true }), 'find')
  assert.equal(key('F', { metaKey: true }), 'find')
  assert.equal(key('r', { ctrlKey: true }), 'refresh')
  assert.equal(key('h', { ctrlKey: true }), 'head')
  assert.equal(key('s', { ctrlKey: true }), 'stashNext')
  assert.equal(key('S', { ctrlKey: true, shiftKey: true }), 'stashPrev')
  assert.equal(key('f'), null)
  assert.equal(key('f', { ctrlKey: true, altKey: true }), null)
  assert.equal(key('f', { ctrlKey: true, shiftKey: true }), null)
  assert.equal(shortcut({ key: 'k', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }, { ...DEFAULTS, keyFind: 'CTRL/CMD + K' }), 'find')
})

test('arrows move by row, or along a branch with Ctrl or Cmd', () => {
  assert.equal(key('ArrowUp'), 'up')
  assert.equal(key('ArrowDown'), 'down')
  assert.equal(key('ArrowUp', { ctrlKey: true }), 'child')
  assert.equal(key('ArrowDown', { metaKey: true }), 'parent')
  assert.equal(key('ArrowUp', { ctrlKey: true, shiftKey: true }), 'childAlt')
  assert.equal(key('ArrowDown', { ctrlKey: true, shiftKey: true }), 'parentAlt')
  assert.equal(key('ArrowDown', { shiftKey: true }), null)
})

test('parent and child follow the branch, or its alternative', () => {
  const row = (hash: string, parents: string): CommitRow => [hash, parents, '', '', 0, 0, hash]
  // m merges s into its own line; f and m both grow from b.
  const rows = [row('f', 'b'), row('m', 'b s'), row('s', 'b'), row('b', '')]
  assert.equal(neighbour(rows, 1, 'up'), 0)
  assert.equal(neighbour(rows, 3, 'down'), null)
  assert.equal(neighbour(rows, 1, 'parent'), 3)
  assert.equal(neighbour(rows, 1, 'parentAlt'), 2)
  assert.equal(neighbour(rows, 0, 'parentAlt'), 3)
  assert.equal(neighbour(rows, 2, 'child'), 1)
  assert.equal(neighbour(rows, 3, 'child'), 2)
  assert.equal(neighbour(rows, 3, 'childAlt'), 1)
  assert.equal(neighbour(rows, 0, 'child'), null)
})

test('going up stays in the lane of the branch when a commit has several children', () => {
  const row = (hash: string, parents: string): CommitRow => [hash, parents, '', '', 0, 0, hash]
  // Both m and s build directly on b; m is in b's lane, s is nearer but beside it.
  const rows = [row('m', 'b s'), row('s', 'b'), row('b', '')]
  const lanes = [0, 1, 0]
  assert.equal(neighbour(rows, 2, 'child', lanes), 0)
  assert.equal(neighbour(rows, 2, 'childAlt', lanes), 1)
})

test('typing and open layers keep their keys', () => {
  const press = (key: string, ctrlKey = true) => ({ key, ctrlKey, metaKey: false, shiftKey: false, altKey: false })
  const pasteRefreshes = { ...DEFAULTS, keyRefresh: 'CTRL/CMD + V' }
  const at = (p: ReturnType<typeof press>, typing: boolean, layered: boolean, open = true, settings = DEFAULTS) =>
    claim(p, { typing, layered, open }, settings)
  // Editing keys in a field are the field's, whatever they are bound to.
  assert.deepEqual(at(press('v'), true, false, true, pasteRefreshes), { command: null, prevent: false })
  assert.deepEqual(at(press('v'), true, true, true, pasteRefreshes), { command: null, prevent: false })
  assert.deepEqual(at(press('r'), true, false), { command: null, prevent: true })
  assert.deepEqual(at(press('f'), true, false), { command: 'find', prevent: true })
  // Behind a dialog or diff nothing runs; arrows stay theirs, Ctrl+S is still kept from the host.
  assert.deepEqual(at(press('ArrowDown', false), false, true), { command: null, prevent: false })
  assert.deepEqual(at(press('s'), false, true), { command: null, prevent: true })
  assert.deepEqual(at(press('ArrowDown', false), false, false), { command: 'down', prevent: true })
  assert.deepEqual(at(press('ArrowDown', false), false, false, false), { command: null, prevent: false })
  assert.deepEqual(at(press('ArrowDown', false), true, false), { command: null, prevent: false })
  assert.deepEqual(at(press('q'), false, false), { command: null, prevent: false })
})
