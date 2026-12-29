import { execFile } from 'node:child_process'

export class GitError extends Error {}

/** `user` marks an action the person asked for, which may need configured filters and lazy fetch. */
export type GitOptions = {
  signal?: AbortSignal; gitPath?: string; okCodes?: number[]; user?: boolean
  /** How to read file contents in the output; UTF-8 when not given. */
  encoding?: string
}

/** Git LFS installed into one repository is the common local filter; anything else there is not run. */
const LFS = /^git-lfs (clean -- %f|filter-process|smudge -- %f)$/

export const decode = (bytes: Buffer, encoding?: string): string =>
  encoding && encoding !== 'utf8' ? new TextDecoder(encoding).decode(bytes) : bytes.toString('utf8')

/** Turns off filters that only the repository's own config defines. */
export async function noLocalFilters(cwd: string, options: GitOptions, smudge = false): Promise<string[]> {
  const kinds = smudge ? 'clean|process|smudge' : 'clean|process'
  const out = await run(cwd, ['config', '-z', '--show-scope', '--get-regexp', `^filter\\..*\\.(${kinds})$`], {
    ...options,
    okCodes: [1]
  })
  const fields = out.split('\0')
  const args: string[] = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [key, value] = fields[i + 1].split('\n')
    if ((fields[i] !== 'local' && fields[i] !== 'worktree') || LFS.test(value ?? '')) continue
    const name = key.slice(0, key.lastIndexOf('.'))
    args.push('-c', `${key}=`, '-c', `${name}.required=false`)
  }
  return args
}

/** Runs the installed git without a shell. Rejects with GitError carrying stderr. */
export async function runGit(cwd: string, args: string[], options: GitOptions = {}): Promise<string> {
  // Only these two commands read the working tree, which is when clean filters run.
  const filters = !options.user && (args.includes('status') || args.includes('diff')) ? await noLocalFilters(cwd, options) : []
  // A submodule's own config names filters too, and these commands would run them there.
  const at = options.user ? -1 : args.findIndex((arg) => arg === 'status' || arg === 'diff')
  const own = at < 0 ? args : [...args.slice(0, at + 1), '--ignore-submodules=dirty', ...args.slice(at + 1)]
  return run(cwd, [...filters, ...own], options)
}

function run(cwd: string, args: string[], options: GitOptions): Promise<string> {
  // fsmonitor, gpg and lazy fetching also run configured programs just by looking.
  const argv = [
    '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false',
    '-c', 'log.showSignature=false', '-c', 'diff.submodule=short', '-c', 'diff.suppressBlankEmpty=false', ...args
  ]
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' }
  if (!options.user) env.GIT_NO_LAZY_FETCH = '1'
  // An editor would wait for a window nobody can see.
  else env.GIT_EDITOR = env.GIT_SEQUENCE_EDITOR = 'true'
  return new Promise((resolve, reject) => {
    const child = execFile(
      options.gitPath || 'git',
      argv,
      // latin1 keeps every byte, to be decoded as the person asked.
      { cwd, env, signal: options.signal, maxBuffer: 64 * 1024 * 1024, encoding: options.encoding ? 'latin1' : 'utf8' },
      (error, raw, stderr) => {
        const stdout = options.encoding ? decode(Buffer.from(raw, 'latin1'), options.encoding) : raw
        if (!error) return resolve(stdout)
        if (typeof error.code === 'number' && options.okCodes?.includes(error.code)) return resolve(stdout)
        // Actions print conflicts and hook messages on stdout.
        // Progress overwrites itself with carriage returns; keep what a terminal would still show.
        const shown = stderr.split('\n').map((line) => line.split('\r').filter(Boolean).at(-1) ?? '').join('\n')
        const said = [shown.trim(), options.user ? stdout.trim() : ''].filter(Boolean).join('\n')
        // The reason is as often at the end as at the start.
        const cut = said.length > 4000 ? `${said.slice(0, 1500)}\n…\n${said.slice(-2500)}` : said
        reject(new GitError(cut || error.message))
      }
    )
    // Nothing can answer a prompt, so let readers see end of file at once.
    child.stdin?.end()
  })
}

export function assertHash(value: string): string {
  if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) throw new GitError(`Not a commit hash: ${value}`)
  return value
}

export async function assertRefName(cwd: string, value: string): Promise<string> {
  if (typeof value !== 'string' || value.startsWith('-')) throw new GitError(`Invalid ref name: ${value}`)
  await runGit(cwd, ['check-ref-format', '--allow-onelevel', value]).catch(() => {
    throw new GitError(`Invalid ref name: ${value}`)
  })
  return value
}
