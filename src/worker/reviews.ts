import { createHash } from 'node:crypto'
import { assertHash, GitError } from './git.ts'
import type { Review } from '../shared/protocol.ts'

const PREFIX = 'review-'
const EXPIRY = 90 * 86_400_000
const MAX_REVIEWS = 30
/** Orca refuses a stored value over 262,144 bytes. */
const MAX_BYTES = 250_000

type Store = {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: any) => Promise<unknown>
  delete: (key: string) => Promise<unknown>
  keys: () => Promise<string[]>
}

const slot = (key: string) => PREFIX + createHash('sha1').update(key).digest('hex')

/** Code Reviews in the plugin's own storage, one value each: which files are still unread. */
export function createReviews(storage: Store, now: () => number = Date.now) {
  let queue: Promise<unknown> = Promise.resolve()
  /** One read-change-write at a time, or two marks would overwrite each other. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work)
    queue = next.catch(() => {})
    return next
  }
  /** Every live review, most recently used first. Expired ones are deleted on the way. */
  const all = async (): Promise<Review[]> => {
    const live: Review[] = []
    for (const name of (await storage.keys()).filter((key) => key.startsWith(PREFIX))) {
      const review = (await storage.get(name)) as Review | null
      if (review && now() - review.updated <= EXPIRY) live.push(review)
      else await storage.delete(name)
    }
    return live.sort((a, b) => b.updated - a.updated)
  }
  const drop = async (reviews: Review[]) => {
    for (const review of reviews) await storage.delete(slot(review.key))
  }
  const fitted = (review: Review): Review => {
    let bytes = Buffer.byteLength(JSON.stringify({ ...review, left: [] }))
    let end = 0
    while (end < review.left.length && (bytes += Buffer.byteLength(JSON.stringify(review.left[end])) + 1) <= MAX_BYTES) end++
    return { ...review, left: review.left.slice(0, end) }
  }

  return {
    list: (repo: string) => inTurn(async () => (await all()).filter((review) => review.repo === repo)),
    start(repo: string, hash: string, base: string | null, files: string[]) {
      if (hash === '*' || base === '*') return Promise.reject(new GitError('Uncommitted changes cannot be reviewed.'))
      return inTurn(async () => {
        assertHash(hash)
        const key = `${repo}\n${base === null ? '' : assertHash(base)}\n${hash}`
        const review = fitted({ key, repo, hash, base, left: files, updated: now() })
        await storage.set(slot(key), review)
        await drop((await all()).slice(MAX_REVIEWS))
        return review
      })
    },
    seen: (key: string, path: string) =>
      inTurn(async () => {
        const review = (await storage.get(slot(key))) as Review | null
        if (review) await storage.set(slot(key), { ...review, left: review.left.filter((file) => file !== path), updated: now() })
      }),
    end: (key: string) => inTurn(async () => void (await storage.delete(slot(key)))),
    endAll: (repo: string) => inTurn(async () => drop((await all()).filter((review) => review.repo === repo)))
  }
}
