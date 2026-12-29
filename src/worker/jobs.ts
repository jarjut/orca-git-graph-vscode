import type { Outcome } from './actions.ts'

/** Git actions run here, not inside a request: a tab switch unloads the frame that asked. */
export function createJobs(waitMs = 90_000) {
  type Job = { repo: string; done: Promise<Outcome>; finished: boolean }
  const jobs = new Map<string, Job>()
  let next = 0
  const current = (repo: string) => [...jobs].find(([, job]) => job.repo === repo)?.[0] ?? null

  return {
    current,
    start(repo: string, run: () => Promise<Outcome>): string {
      const old = current(repo)
      if (old && !jobs.get(old)!.finished) throw new Error('Another git action is still running in this repository.')
      if (old) jobs.delete(old)
      const id = String(++next)
      const job: Job = {
        repo,
        finished: false,
        done: run()
          .catch((error: Error): Outcome => ({ error: error.message }))
          .finally(() => (job.finished = true))
      }
      jobs.set(id, job)
      return id
    },
    /** null means still running. The result is dropped only once someone was there to hear it. */
    async wait(id: string, signal?: AbortSignal): Promise<Outcome | null> {
      const job = jobs.get(id)
      if (!job) return { error: 'The result of that action is unknown. Check the repository before running it again.' }
      let timer: NodeJS.Timeout | undefined
      let abort = () => {}
      const gone = new Promise<null>((resolve) => {
        timer = setTimeout(resolve, waitMs, null)
        abort = () => resolve(null)
        signal?.addEventListener('abort', abort)
      })
      const outcome = await Promise.race([job.done, gone])
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (outcome && !signal?.aborted) jobs.delete(id)
      return outcome
    }
  }
}
