import { assert, test } from 'orca/testing'
import { revName, steps, type CommandConfig } from '../src/worker/commands.ts'
import type { Action } from '../src/shared/protocol.ts'

const off: CommandConfig = {
  signCommits: false, signTags: false, squashMessage: 'Default', fetchAndPrune: false, fetchAndPruneTags: false
}
const H = 'a'.repeat(40)
const args = (action: Action, config: Partial<CommandConfig> = {}) => steps(action, { ...off, ...config }).map((s) => s.args.join(' '))

test('destructive actions build exactly the arguments their options ask for', () => {
  for (const mode of ['soft', 'mixed', 'hard'] as const) assert.deepEqual(args({ kind: 'reset', hash: H, mode }), [`-c submodule.recurse=false reset --${mode} ${H} --`])
  assert.deepEqual(args({ kind: 'deleteBranch', name: 'x', force: false, remotes: [] }), ['branch -d -- x'])
  assert.deepEqual(args({ kind: 'deleteBranch', name: 'x', force: true, remotes: ['o', 'u'] }), [
    'branch -D -- x', 'push --no-follow-tags o --delete refs/heads/x', 'push --no-follow-tags u --delete refs/heads/x'
  ])
  assert.deepEqual(args({ kind: 'deleteRemoteBranch', remote: 'o', branch: 'x' }), ['push --no-follow-tags o --delete refs/heads/x'])
  assert.deepEqual(args({ kind: 'deleteTag', name: 'v', remote: null }), ['tag -d -- v'])
  assert.deepEqual(args({ kind: 'deleteTag', name: 'v', remote: 'o' }), ['push --no-follow-tags o --delete refs/tags/v', 'tag -d -- v'])
  const push = { kind: 'pushBranch', name: 'x', remote: 'o', setUpstream: false } as const
  assert.deepEqual(args({ ...push, force: 'none' }), ['push --no-follow-tags o refs/heads/x:refs/heads/x'])
  assert.deepEqual(args({ ...push, force: 'lease' }), ['push --no-follow-tags o refs/heads/x:refs/heads/x --force-with-lease'])
  assert.deepEqual(args({ ...push, force: 'force', setUpstream: true }), ['push --no-follow-tags o refs/heads/x:refs/heads/x --set-upstream --force'])
  assert.deepEqual(args({ kind: 'drop', hash: H }), [`-c rebase.updateRefs=false rebase --onto ${H}^ ${H}`])
  assert.deepEqual(args({ kind: 'fetchIntoLocal', remote: 'o', branch: 'x', force: false }), ['fetch o refs/heads/x:refs/heads/x'])
  assert.deepEqual(args({ kind: 'fetchIntoLocal', remote: 'o', branch: 'x', force: true }), ['fetch o +refs/heads/x:refs/heads/x'])
})

test('merge and pull options', () => {
  const merge = { kind: 'merge', from: { type: 'branch', name: 'x' }, noFastForward: true, squash: false, noCommit: false } as const
  assert.deepEqual(args(merge), ['merge refs/heads/x --no-ff --no-edit'])
  assert.deepEqual(args({ ...merge, noFastForward: false, noCommit: true }), ['merge refs/heads/x --ff --no-commit --no-edit'])
  assert.deepEqual(args(merge, { signCommits: true }), ['merge refs/heads/x --no-ff --no-edit -S'])
  const squash = steps({ ...merge, squash: true }, off)
  assert.deepEqual(squash.map((s) => s.args), [['merge', 'refs/heads/x', '--ff', '--squash', '--no-edit'], ['commit', '-m', "Merge branch 'x'"]])
  assert.equal(squash[1].ifStaged, true)
  assert.deepEqual(args({ ...merge, squash: true }, { squashMessage: 'Git SQUASH_MSG' })[1], 'commit --no-edit')
  assert.deepEqual(args({ ...merge, squash: true, noCommit: true }).length, 1)
  const pull = { kind: 'pull', remote: 'o', branch: 'x', noFastForward: false, squash: false } as const
  assert.deepEqual(args(pull), ['-c fetch.pruneTags=false -c remote.o.pruneTags=false pull --no-rebase --no-edit --ff o refs/heads/x'])
  assert.deepEqual(args({ ...pull, noFastForward: true }), ['-c fetch.pruneTags=false -c remote.o.pruneTags=false pull --no-rebase --no-edit --no-ff o refs/heads/x'])
  assert.deepEqual(args({ ...pull, squash: true, noFastForward: true }), [
    '-c fetch.pruneTags=false -c remote.o.pruneTags=false pull --no-rebase --no-edit --ff --squash o refs/heads/x', "commit -m Merge branch 'x' of o"
  ])
})

test('commit actions, tags and branches', () => {
  const rebase = { kind: 'rebase', onto: { type: 'commit', hash: H }, ignoreDate: true, interactive: false } as const
  assert.deepEqual(args(rebase), [`-c rebase.updateRefs=false rebase --ignore-date ${H}`])
  assert.deepEqual(args({ ...rebase, ignoreDate: false }), [`-c rebase.updateRefs=false rebase ${H}`])
  assert.deepEqual(args({ ...rebase, interactive: true }), [`rebase --interactive ${H}`])
  const pick = { kind: 'cherryPick', hash: H, parent: 0, recordOrigin: false, noCommit: false } as const
  assert.deepEqual(args(pick), [`cherry-pick ${H}`])
  assert.deepEqual(args({ ...pick, parent: 2, recordOrigin: true, noCommit: true }), [`cherry-pick -m 2 -x --no-commit ${H}`])
  assert.deepEqual(args({ kind: 'revert', hash: H, parent: 0 }), [`revert --no-edit ${H}`])
  assert.deepEqual(args({ kind: 'revert', hash: H, parent: 1 }, { signCommits: true }), [`revert --no-edit -m 1 -S ${H}`])
  const tag = { kind: 'addTag', hash: H, name: 'v', annotated: true, message: 'hi', pushTo: null } as const
  assert.deepEqual(args(tag), [`tag -a -m hi -- v ${H}`])
  assert.deepEqual(args(tag, { signTags: true }), [`tag -s -m hi -- v ${H}`])
  assert.deepEqual(args({ ...tag, annotated: false, pushTo: 'o' }), [`tag --no-sign -- v ${H}`, 'push --no-follow-tags o refs/tags/v'])
  assert.deepEqual(args({ kind: 'pushTag', name: 'v', remote: 'o' }), ['push --no-follow-tags o refs/tags/v'])
  assert.deepEqual(args({ kind: 'createBranch', hash: H, name: 'n', checkout: false }), [`branch -- n ${H}`])
  assert.deepEqual(args({ kind: 'createBranch', hash: H, name: 'n', checkout: true }), [`checkout -b n ${H} --`])
  assert.deepEqual(args({ kind: 'renameBranch', name: 'a', to: 'b' }), ['branch -m -- a b'])
  assert.deepEqual(args({ kind: 'checkout', target: { type: 'remote', remote: 'o/x', local: 'x' } }), ['checkout -b x --track refs/remotes/o/x --'])
  assert.deepEqual(args({ kind: 'fetch' }, { fetchAndPrune: true, fetchAndPruneTags: true }), ['fetch --all --prune --prune-tags'])
  assert.equal(revName({ type: 'remote', name: 'o/x' }), 'refs/remotes/o/x')
})

test('stash and uncommitted actions', () => {
  assert.deepEqual(args({ kind: 'stash', message: '', includeUntracked: true }), ['stash push --include-untracked'])
  assert.deepEqual(args({ kind: 'stash', message: 'wip', includeUntracked: false }), ['stash push -m wip'])
  assert.deepEqual(args({ kind: 'resetUncommitted', mode: 'mixed' }), ['-c submodule.recurse=false reset --mixed HEAD --'])
  assert.deepEqual(args({ kind: 'resetUncommitted', mode: 'hard' }), ['-c submodule.recurse=false reset --hard HEAD --'])
  assert.deepEqual(args({ kind: 'clean', directories: false }), ['clean -f'])
  assert.deepEqual(args({ kind: 'clean', directories: true }), ['clean -f -d'])
  const apply = '-c stash.index=false stash apply'
  const dropping = (action: Action) => steps(action, off).map((step) => step.dropStash ?? step.args.join(' '))
  assert.deepEqual(dropping({ kind: 'stashApply', hash: H, reinstateIndex: false }), [`${apply} ${H}`])
  assert.deepEqual(dropping({ kind: 'stashPop', hash: H, reinstateIndex: true }), [`${apply} --index ${H}`, H])
  assert.deepEqual(dropping({ kind: 'stashDrop', hash: H }), [H])
  assert.deepEqual(dropping({ kind: 'stashBranch', hash: H, name: 'n' }), [`checkout -b n ${H}^1 --`, `${apply} --index ${H}`, H])
})
