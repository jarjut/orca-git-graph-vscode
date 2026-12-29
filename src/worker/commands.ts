import type { Action, Rev } from '../shared/protocol.ts'

export type CommandConfig = {
  signCommits: boolean
  signTags: boolean
  squashMessage: string
  fetchAndPrune: boolean
  fetchAndPruneTags: boolean
}
/** One git call. `ifStaged` skips it when the index is clean; `network` talks to a remote. */
/** `dropStash` drops the stash holding that commit, wherever it sits by then. */
export type Step = { args: string[]; ifStaged?: boolean; network?: boolean; dropStash?: string; optional?: boolean }

/** Full names, so a tag of the same name is never picked instead. */
export function revName(rev: Rev): string {
  if (rev.type === 'commit') return rev.hash
  return `refs/${rev.type === 'branch' ? 'heads' : 'remotes'}/${rev.name}`
}

const git = (...args: (string | false)[]): Step => ({ args: args.filter((arg): arg is string => arg !== false) })
const remote = (...args: (string | false)[]): Step => ({ ...git(...args), network: true })
/** push.followTags would publish tags nobody picked. */
const push = (...args: (string | false)[]): Step => remote('push', '--no-follow-tags', ...args)
/** rebase.updateRefs would move branches the dialog never named. */
const ONLY_THIS_BRANCH = ['-c', 'rebase.updateRefs=false']
/** submodule.recurse would discard work inside submodules, which no dialog mentions. */
const NOT_SUBMODULES = ['-c', 'submodule.recurse=false']
/** stash.index would reinstate the index with the box unticked. */
const apply = (hash: string, index: boolean) => git('-c', 'stash.index=false', 'stash', 'apply', index && '--index', hash)
const drop = (hash: string): Step => ({ args: [], dropStash: hash })

/** The git calls for one action. Callers validate names and hashes first. */
export function steps(action: Action, config: CommandConfig): Step[] {
  const sign = config.signCommits && '-S'
  const squashCommit = (message: string): Step => ({
    ...(config.squashMessage === 'Git SQUASH_MSG'
      ? git('commit', '--no-edit', sign)
      : git('commit', '-m', message, sign)),
    ifStaged: true
  })
  switch (action.kind) {
    case 'checkout': {
      const t = action.target
      if (t.type === 'commit') return [git('checkout', t.hash, '--')]
      if (t.type === 'branch') return [git('checkout', t.name, '--')]
      return [git('checkout', '-b', t.local, '--track', `refs/remotes/${t.remote}`, '--')]
    }
    case 'fetch':
      // fetch.pruneTags in git's config would delete local tags nobody asked to lose.
      return [remote('fetch', '--all', config.fetchAndPrune && '--prune',
        config.fetchAndPrune && config.fetchAndPruneTags ? '--prune-tags' : '--no-prune-tags')]
    case 'addTag': {
      // Explicit either way: tag.gpgSign and tag.forceSignAnnotated must not turn a tag into another kind.
      const kind = action.annotated
        ? git('tag', config.signTags ? '-s' : '-a', '-m', action.message, '--', action.name, action.hash)
        : git('tag', '--no-sign', '--', action.name, action.hash)
      return [kind, ...(action.pushTo ? [push(action.pushTo, `refs/tags/${action.name}`)] : [])]
    }
    case 'deleteTag':
      // The remote first: if it refuses, the local tag is still there to retry from.
      return [
        ...(action.remote ? [push(action.remote, '--delete', `refs/tags/${action.name}`)] : []),
        git('tag', '-d', '--', action.name)
      ]
    case 'pushTag':
      return [push(action.remote, `refs/tags/${action.name}`)]
    case 'createBranch':
      return [action.checkout
        ? git('checkout', '-b', action.name, action.hash, '--')
        : git('branch', '--', action.name, action.hash)]
    case 'renameBranch':
      return [git('branch', '-m', '--', action.name, action.to)]
    case 'deleteBranch':
      return [
        git('branch', action.force ? '-D' : '-d', '--', action.name),
        ...action.remotes.map((name) => push(name, '--delete', `refs/heads/${action.name}`))
      ]
    case 'deleteRemoteBranch':
      return [push(action.remote, '--delete', `refs/heads/${action.branch}`)]
    case 'pushBranch':
      return [push(action.remote, `refs/heads/${action.name}:refs/heads/${action.name}`,
        action.setUpstream && '--set-upstream',
        action.force === 'lease' && '--force-with-lease', action.force === 'force' && '--force')]
    case 'fetchIntoLocal':
      return [remote('fetch', action.remote,
        `${action.force ? '+' : ''}refs/heads/${action.branch}:refs/heads/${action.branch}`)]
    case 'pull': {
      // --ff is said out loud so that merge.ff and pull.ff cannot overrule the checkbox.
      const pull = remote('-c', 'fetch.pruneTags=false', '-c', `remote.${action.remote}.pruneTags=false`, 'pull', '--no-rebase', '--no-edit',
        ...(action.squash ? ['--ff', '--squash'] : [action.noFastForward ? '--no-ff' : '--ff']), sign, action.remote, `refs/heads/${action.branch}`)
      return action.squash ? [pull, squashCommit(`Merge branch '${action.branch}' of ${action.remote}`)] : [pull]
    }
    case 'merge': {
      const merge = git('merge', revName(action.from),
        ...(action.squash ? ['--ff', '--squash'] : [action.noFastForward ? '--no-ff' : '--ff']),
        !action.squash && action.noCommit && '--no-commit', '--no-edit', sign)
      if (!action.squash || action.noCommit) return [merge]
      const from = action.from
      const what = from.type === 'commit' ? `commit '${from.hash}'`
        : `${from.type === 'remote' ? 'remote-tracking ' : ''}branch '${from.name}'`
      return [merge, squashCommit(`Merge ${what}`)]
    }
    case 'rebase':
      return [action.interactive
        ? git('rebase', '--interactive', sign, revName(action.onto))
        : git(...ONLY_THIS_BRANCH, 'rebase', action.ignoreDate && '--ignore-date', sign, revName(action.onto))]
    case 'cherryPick':
      return [git('cherry-pick', ...(action.parent ? ['-m', String(action.parent)] : []),
        action.recordOrigin && '-x', action.noCommit && '--no-commit', sign, action.hash)]
    case 'revert':
      return [git('revert', '--no-edit', ...(action.parent ? ['-m', String(action.parent)] : []), sign, action.hash)]
    case 'drop':
      return [git(...ONLY_THIS_BRANCH, 'rebase', sign, '--onto', `${action.hash}^`, action.hash)]
    case 'reset':
      return [git(...NOT_SUBMODULES, 'reset', `--${action.mode}`, action.hash, '--')]
    case 'stash':
      return [git('stash', 'push', action.includeUntracked && '--include-untracked',
        ...(action.message ? ['-m', action.message] : []))]
    case 'resetUncommitted':
      return [git(...NOT_SUBMODULES, 'reset', `--${action.mode}`, 'HEAD', '--')]
    case 'addRemote':
      return [
        git('remote', 'add', '--', action.name, action.url),
        ...(action.pushUrl ? [git('remote', 'set-url', '--push', '--', action.name, action.pushUrl)] : []),
        ...(action.fetch ? [remote('fetch', '--no-prune-tags', action.name)] : [])
      ]
    case 'editRemote':
      return [
        ...(action.to !== action.name ? [git('remote', 'rename', '--', action.name, action.to)] : []),
        git('remote', 'set-url', '--', action.to, action.url),
        // Unsetting a push url that was never set fails, and that is fine.
        action.pushUrl
          ? git('remote', 'set-url', '--push', '--', action.to, action.pushUrl)
          : { ...git('config', '--unset-all', `remote.${action.to}.pushurl`), optional: true }
      ]
    case 'deleteRemote':
      return [git('remote', 'remove', '--', action.name)]
    case 'fetchRemote':
      return [remote('fetch', action.prune ? '--prune' : '--no-prune',
        action.prune && action.pruneTags ? '--prune-tags' : '--no-prune-tags', action.name)]
    case 'clean':
      // One -f: a second would also delete nested repositories.
      return [git('clean', '-f', action.directories && '-d')]
    case 'stashApply':
      return [apply(action.hash, action.reinstateIndex)]
    case 'stashPop':
      // `stash pop` drops by position, which other worktrees can shift while it applies.
      return [apply(action.hash, action.reinstateIndex), drop(action.hash)]
    case 'stashDrop':
      return [drop(action.hash)]
    case 'stashBranch':
      return [git('checkout', '-b', action.name, `${action.hash}^1`, '--'), apply(action.hash, true), drop(action.hash)]
  }
}
