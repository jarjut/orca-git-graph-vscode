import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { assertHash, assertRefName, GitError, runGit, type GitOptions } from './git.ts'
import { readCommitInfo, readStashes } from './history.ts'
import { revName, steps, type CommandConfig, type Step } from './commands.ts'
import type { Action, Rev } from '../shared/protocol.ts'

const AUTH = /Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \(publickey|Host key verification failed/i

export async function readRemotes(cwd: string, git: GitOptions = {}): Promise<string[]> {
  return (await runGit(cwd, ['remote'], git)).split('\n').filter(Boolean)
}

/** `ext::` and other `helper::` addresses name a program to run. */
function remoteUrl(value: string): void {
  if (typeof value !== 'string' || !value || value.length > 1000 || value.startsWith('-') || /[\x00-\x1f]/.test(value) || /^[\w.+-]+::/.test(value)) {
    throw new GitError(`Invalid remote URL: ${value}`)
  }
}

/** Everything the frame sent is checked before git sees any of it. */
export async function validate(cwd: string, action: Action, git: GitOptions = {}): Promise<void> {
  const name = (value: string) => assertRefName(cwd, value)
  const rev = async (value: Rev) => (value.type === 'commit' ? assertHash(value.hash) : name(value.name))
  const remotes = async (...wanted: string[]) => {
    const known = await readRemotes(cwd, git)
    for (const value of wanted) {
      if (value.startsWith('-') || !known.includes(value)) throw new GitError(`Unknown remote: ${value}`)
    }
  }
  const parent = (value: number) => {
    if (!Number.isInteger(value) || value < 0 || value > 64) throw new GitError(`Invalid parent: ${value}`)
  }
  const oneOf = (value: string, allowed: string[]) => {
    if (!allowed.includes(value)) throw new GitError(`Invalid option: ${value}`)
  }
  switch (action.kind) {
    case 'fetch':
      return
    case 'checkout': {
      const t = action.target
      if (t.type === 'commit') assertHash(t.hash)
      else if (t.type === 'branch') await name(t.name)
      else await Promise.all([name(t.local), name(t.remote)])
      return
    }
    case 'addTag':
      assertHash(action.hash)
      await name(action.name)
      if (action.pushTo) await remotes(action.pushTo)
      return
    case 'deleteTag':
      await name(action.name)
      if (action.remote) await remotes(action.remote)
      return
    case 'pushTag':
      await name(action.name)
      return remotes(action.remote)
    case 'createBranch':
      assertHash(action.hash)
      await name(action.name)
      return
    case 'renameBranch':
      await Promise.all([name(action.name), name(action.to)])
      return
    case 'deleteBranch':
      await name(action.name)
      return remotes(...action.remotes)
    case 'deleteRemoteBranch':
    case 'fetchIntoLocal':
    case 'pull':
      await name(action.branch)
      return remotes(action.remote)
    case 'pushBranch':
      oneOf(action.force, ['none', 'lease', 'force'])
      await name(action.name)
      return remotes(action.remote)
    case 'merge':
      await rev(action.from)
      return
    case 'rebase':
      await rev(action.onto)
      return
    case 'cherryPick':
    case 'revert':
      parent(action.parent)
      assertHash(action.hash)
      return
    case 'drop':
      assertHash(action.hash)
      return
    case 'reset':
      oneOf(action.mode, ['soft', 'mixed', 'hard'])
      assertHash(action.hash)
      return
    case 'addRemote':
    case 'editRemote': {
      const to = action.kind === 'addRemote' ? action.name : action.to
      // A slash would make `origin/x` ambiguous between remote and branch.
      if (to.includes('/') || /\s/.test(to)) throw new GitError(`Invalid remote name: ${to}`)
      await name(to)
      if (action.kind === 'editRemote') await remotes(action.name)
      remoteUrl(action.url)
      if (action.pushUrl) remoteUrl(action.pushUrl)
      return
    }
    case 'deleteRemote':
    case 'fetchRemote':
      return remotes(action.name)
    case 'stash':
      return
    case 'resetUncommitted':
      oneOf(action.mode, ['mixed', 'hard'])
      return
    case 'clean':
      return
    case 'stashApply':
    case 'stashPop':
    case 'stashDrop':
      assertHash(action.hash)
      return
    case 'stashBranch':
      assertHash(action.hash)
      await name(action.name)
      return
    default:
      throw new GitError(`Unknown action: ${(action as { kind: string }).kind}`)
  }
}

/** `rest` starts at the step that failed. */
export type Outcome = { error?: string; rest?: Step[]; authFailed?: boolean }

export async function runSteps(cwd: string, list: Step[], git: GitOptions = {}): Promise<Outcome> {
  const options = { ...git, user: true }
  for (const [i, step] of list.entries()) {
    try {
      if (step.ifStaged && !(await runGit(cwd, ['diff', '--cached', '--name-only'], options))) continue
      if (step.dropStash) await dropStash(cwd, step.dropStash, options)
      else await runGit(cwd, step.args, options)
    } catch (error) {
      if (step.optional) continue
      const message = (error as Error).message
      return { error: message, rest: list.slice(i), authFailed: !!step.network && AUTH.test(message) }
    }
  }
  return {}
}

async function stashAt(cwd: string, hash: string, git: GitOptions): Promise<string> {
  const at = (await readStashes(cwd, git)).findIndex((stash) => stash.hash === hash)
  if (at < 0) throw new GitError('That stash is no longer in the list.')
  return `stash@{${at}}`
}

/** git drops by position, so the number is looked up last, and a wrong drop is put back. */
async function dropStash(cwd: string, hash: string, git: GitOptions): Promise<void> {
  const out = await runGit(cwd, ['stash', 'drop', await stashAt(cwd, hash, git)], git)
  const gone = /\(([0-9a-f]{40,64})\)/.exec(out)?.[1]
  if (gone && gone !== hash) {
    const subject = (await runGit(cwd, ['log', '-1', '--format=%s', gone, '--'], git)).trim()
    await runGit(cwd, ['stash', 'store', '-m', subject, gone], git)
    throw new GitError('The stash list changed just then, so nothing was dropped. Try again.')
  }
}

/** Untracked files sitting where a tracked one has to come back, which restoring it would delete. */
async function inTheWay(cwd: string, ignoredOnly: boolean, git: GitOptions): Promise<string[]> {
  const list = async (args: string[]) => (await runGit(cwd, args, git)).split('\0').filter(Boolean)
  const gone = await list(['diff', '--name-only', '-z', '--no-renames', '--diff-filter=DT', 'HEAD', '--'])
  if (!gone.length) return []
  const others = await list(['ls-files', '--others', '-z', ...(ignoredOnly ? ['--ignored', '--exclude-standard'] : [])])
  return others.filter((path) => gone.some((file) => path.startsWith(`${file}/`) || file.startsWith(`${path}/`)))
}

/** `git clean -ff` protects nested repositories with a work tree; a bare one looks like any directory. */
async function bareRepository(cwd: string, git: GitOptions): Promise<string | undefined> {
  const out = await runGit(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], git)
  for (const path of out.split('\0')) {
    if (path !== 'HEAD' && !path.endsWith('/HEAD')) continue
    const folder = join(cwd, dirname(path))
    const parts = await Promise.all(['objects', 'refs'].map((name) => stat(join(folder, name)).catch(() => null)))
    if (parts.every((part) => part?.isDirectory())) return dirname(path)
  }
}

/** Refuses what git would accept but the dialog did not promise. */
async function guard(cwd: string, action: Action, git: GitOptions): Promise<void> {
  // A squash is committed from the index, so anything already staged would go in with it.
  if ((action.kind === 'merge' || action.kind === 'pull') && action.squash) {
    if (await runGit(cwd, ['diff', '--cached', '--name-only'], { ...git, user: true })) {
      throw new GitError('Commit or stash the staged changes first; a squash would include them.')
    }
  }
  // `branch -d` is content with a merge into the upstream, which is about to be deleted as well.
  if (action.kind === 'deleteBranch' && !action.force && action.remotes.length) {
    const refs = [`refs/heads/${action.name}`, ...action.remotes.map((remote) => `refs/remotes/${remote}/${action.name}`)]
    for (const ref of refs) {
      const kept = await runGit(cwd, ['rev-list', '--max-count=1', ref, '--not', 'HEAD', '--'], git)
      if (kept) throw new GitError(`${ref.replace(/^refs\/(heads|remotes)\//, '')} is not fully merged into HEAD. Tick Force delete to lose its commits.`)
    }
  }
  if ('hash' in action && action.kind.startsWith('stash')) await stashAt(cwd, action.hash, git)
  if (action.kind === 'stash' || (action.kind === 'resetUncommitted' && action.mode === 'hard')) {
    const [first] = await inTheWay(cwd, action.kind === 'stash' && action.includeUntracked, { ...git, user: true })
    if (first) throw new GitError(`${first} would be deleted to bring a tracked file back. Move it elsewhere first.`)
  }
  if (action.kind === 'clean' && action.directories) {
    const bare = await bareRepository(cwd, git)
    if (bare !== undefined) throw new GitError(`${bare} is a bare repository. Move it elsewhere, or clean without directories.`)
  }
  // The form shows one address of each kind; saving over several would drop the rest.
  if (action.kind === 'editRemote') {
    for (const key of ['url', 'pushurl']) {
      const all = await runGit(cwd, ['config', '--get-all', `remote.${action.name}.${key}`], { ...git, okCodes: [1] })
      if (all.split('\n').filter(Boolean).length > 1) {
        throw new GitError(`${action.name} has several ${key === 'url' ? 'fetch' : 'push'} URLs. Edit it with git in a terminal.`)
      }
    }
  }
  // The dialog may have been open while another branch was checked out.
  if (action.kind === 'drop' && !(await readCommitInfo(cwd, action.hash, git)).canDrop) {
    throw new GitError('This commit can no longer be dropped from the checked-out branch.')
  }
}

/** The checked git calls for an action. */
export async function plan(cwd: string, action: Action, config: CommandConfig, git: GitOptions = {}): Promise<Step[]> {
  await validate(cwd, action, git)
  await guard(cwd, action, git)
  const list = steps(action, config)
  if (action.kind === 'merge' && action.from.type !== 'commit') {
    // git writes the name it was given into the merge message. A short one reads better,
    // and is only safe when it cannot mean a tag or something else.
    const full = revName(action.from)
    const short = action.from.name
    const meant = await runGit(cwd, ['rev-parse', '--symbolic-full-name', short], git).catch(() => '')
    if (meant.trim() === full) list[0].args = list[0].args.map((arg) => (arg === full ? short : arg))
  }
  return list
}

export async function runAction(cwd: string, action: Action, config: CommandConfig, git: GitOptions = {}): Promise<void> {
  const { error } = await runSteps(cwd, await plan(cwd, action, config, git), git)
  if (error) throw new GitError(error)
}

/** Characters no shell reads as anything but themselves, so the command needs no quoting. */
const PLAIN = /^[A-Za-z0-9_@%+=:,./-]+$/

export function terminalCommand(gitPath: string, list: Step[]): string {
  return list
    .map((step) => {
      const words = [gitPath, ...step.args]
      if (!words.every((word) => PLAIN.test(word))) {
        throw new GitError('This command has characters a shell would interpret. Run it in a terminal by hand.')
      }
      return words.join(' ')
    })
    .join(' && ')
}
