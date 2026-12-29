/** Polls a repository for change. Orca stops idle workers, so a watcher living there would not last. */
export type Watch = {
  /** A short value that differs when what the graph shows has. */
  check: () => Promise<string>
  /** False when the graph could not be read: it is then tried again. */
  changed: () => Promise<boolean>
  /** True while the person is in the middle of something a redraw would disturb. */
  paused: () => boolean
  now: () => number
  schedule: (run: () => Promise<void>, wait: number) => void
}

const SOONEST = 3000
const LATEST = 60_000
/** The pause is at least this many times what the last check took, so a large repository is left mostly alone. */
const SHARE = 20

export function createWatcher({ check, changed, paused, now, schedule }: Watch) {
  let last: string | undefined
  let turn = 0
  let wait = SOONEST

  async function tick(): Promise<void> {
    if (!paused()) {
      const mine = turn
      const started = now()
      try {
        const value = await check()
        // Held over when the person started something meanwhile: it is still a change next time.
        if (mine === turn && (last === undefined || value === last)) last = value
        else if (mine === turn && !paused()) {
          if (await changed()) last = value
        }
        // Reading the graph again counts too: with much loaded it is most of the cost.
        wait = Math.min(LATEST, Math.max(SOONEST, (now() - started) * SHARE))
      } catch {
        wait = Math.min(LATEST, wait * 2)
      }
    }
    schedule(tick, wait)
  }

  return {
    start: () => schedule(tick, wait),
    /** The graph is being read anyway: take what is there now as seen. */
    rebase(): void {
      const mine = ++turn
      last = undefined
      check().then((value) => mine === turn && (last = value), () => {})
    }
  }
}
