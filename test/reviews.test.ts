import { assert, test } from 'orca/testing'
import { createReviews } from '../src/worker/reviews.ts'

/** Like Orca's storage, which refuses a value over 262,144 bytes. */
const memory = () => {
  const data = new Map<string, string>()
  return {
    get: async (k: string) => (data.has(k) ? JSON.parse(data.get(k)!) : null),
    set: async (k: string, v: unknown) => {
      const json = JSON.stringify(v)
      if (Buffer.byteLength(json) > 262_144) throw new Error('value exceeds 262144 bytes')
      data.set(k, json)
    },
    delete: async (k: string) => void data.delete(k),
    keys: async () => [...data.keys()]
  }
}
const H = 'a'.repeat(40)
const B = 'b'.repeat(40)
const DAY = 86_400_000

test('a review remembers what is left, across stores, until it is ended', async () => {
  const storage = memory()
  const reviews = createReviews(storage)
  const one = await reviews.start('/r', H, null, ['a', 'b'])
  const two = await reviews.start('/r', H, B, ['c'])
  await reviews.start('/other', H, null, ['z'])
  assert.notEqual(one.key, two.key)
  await Promise.all([reviews.seen(one.key, 'a'), reviews.seen(two.key, 'c')])
  const again = createReviews(storage)
  assert.deepEqual((await again.list('/r')).map((r) => [r.base, r.left]).sort(), [[B, []], [null, ['b']]].sort())
  await again.end(one.key)
  assert.equal((await again.list('/r')).length, 1)
  await again.endAll('/r')
  assert.deepEqual(await again.list('/r'), [])
  assert.equal((await again.list('/other')).length, 1)
})

test('a review is dropped after 90 days without activity, and only commits can be reviewed', async () => {
  const storage = memory()
  let now = 0
  const reviews = createReviews(storage, () => now)
  const review = await reviews.start('/r', H, null, ['a', 'b'])
  now = 89 * DAY
  await reviews.seen(review.key, 'a')
  now = 178 * DAY
  assert.equal((await reviews.list('/r')).length, 1)
  now = 180 * DAY
  assert.deepEqual(await reviews.list('/r'), [])
  await assert.rejects(reviews.start('/r', '*', null, ['a']), /Uncommitted/)
  for (let i = 0; i < 40; i++) await reviews.start('/r', i.toString(16).padStart(40, '0'), null, ['a'])
  assert.equal((await reviews.list('/r')).length, 30)
})

test('large reviews fit, and the one used least recently makes way', async () => {
  let now = 0
  const reviews = createReviews(memory(), () => ++now)
  const files = Array.from({ length: 5000 }, (_, i) => `${'dir/'.repeat(14)}file-${i}`)
  const first = await reviews.start('/r', H, null, files)
  for (let i = 0; i < 29; i++) await reviews.start('/r', i.toString(16).padStart(40, '0'), null, files)
  await reviews.seen(first.key, files[0])
  await reviews.start('/r', B, null, files)
  const kept = await reviews.list('/r')
  assert.equal(kept.length, 30)
  assert.equal(kept.some((r) => r.key === first.key), true)
})
