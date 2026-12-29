import { assert, test } from 'orca/testing'
import { createWatcher } from '../src/editor/watch.ts'

function rig() {
  let clock = 0
  let next: (() => Promise<void> | void) | undefined
  const state = { value: 'a', cost: 0, paused: false, fail: false, changes: 0, checks: 0, wait: 0 }
  const watcher = createWatcher({
    check: async () => {
      state.checks++
      clock += state.cost
      if (state.fail) throw new Error('no')
      return state.value
    },
    changed: async () => (state.changes++, true),
    paused: () => state.paused,
    now: () => clock,
    schedule: (run, wait) => ((next = run), (state.wait = wait))
  })
  const tick = async () => await next!()
  watcher.start()
  return { state, watcher, tick }
}

test('a change is reported once, and waits while the tab is busy', async () => {
  const { state, tick } = rig()
  await tick()
  await tick()
  assert.equal(state.changes, 0)
  state.value = 'b'
  state.paused = true
  const checks = state.checks
  await tick()
  assert.equal(state.checks, checks)
  state.paused = false
  await tick()
  await tick()
  assert.equal(state.changes, 1)
})

test('a slow repository is asked less often, and failures back off', async () => {
  const { state, tick } = rig()
  await tick()
  assert.equal(state.wait, 3000)
  state.cost = 1000
  await tick()
  assert.equal(state.wait, 20_000)
  state.cost = 10_000
  await tick()
  assert.equal(state.wait, 60_000)
  state.cost = 0
  state.fail = true
  await tick()
  await tick()
  assert.equal(state.wait, 60_000)
  state.fail = false
  await tick()
  assert.equal(state.wait, 3000)
})

test('what the person reloaded themselves is not reported again', async () => {
  const { state, watcher, tick } = rig()
  await tick()
  state.value = 'b'
  watcher.rebase()
  await Promise.resolve()
  await tick()
  assert.equal(state.changes, 0)
  state.value = 'c'
  await tick()
  assert.equal(state.changes, 1)
})

test('a reload that failed is tried again, and a slow reload slows the polling', async () => {
  let clock = 0
  let next: (() => Promise<void> | void) | undefined
  let value = 'a'
  let ok = false
  let reloads = 0
  let wait = 0
  const watcher = createWatcher({
    check: async () => value,
    changed: async () => ((reloads++, (clock += 2000)), ok),
    paused: () => false,
    now: () => clock,
    schedule: (run, pause) => ((next = run), (wait = pause))
  })
  watcher.start()
  await next!()
  value = 'b'
  await next!()
  assert.equal(wait, 40_000)
  ok = true
  await next!()
  await next!()
  assert.equal(reloads, 2)
  assert.equal(wait, 3000)
})
