import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { assertHash, assertRefName, GitError, runGit, type GitOptions } from './git.ts'
import type { CommitInfo, CommitRow, Reach, Signature, Stash, TagDetail, LogOptions, RefInfo, RepoState } from '../shared/protocol.ts'

export async function readRefs(cwd: string, git: GitOptions = {}, remoteHeads = false): Promise<RefInfo[]> {
  const format = '%(refname)%00%(objectname)%00%(*objectname)%00%(symref)'
  const out = await runGit(cwd, ['for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes', 'refs/tags'], git)
  const refs: RefInfo[] = []
  for (const line of out.split('\n')) {
    if (!line) continue
    const [full, object, peeled, symref] = line.split('\0')
    if (full.startsWith('refs/heads/')) refs.push({ kind: 'head', name: full.slice(11), hash: object })
    else if (full.startsWith('refs/remotes/')) {
      // origin/HEAD points at another remote branch.
      if (!symref || remoteHeads) refs.push({ kind: 'remote', name: full.slice(13), hash: object })
    } else {
      const tag: RefInfo = { kind: 'tag', name: full.slice(10), hash: peeled || object }
      if (peeled) tag.annotated = true
      refs.push(tag)
    }
  }
  return refs
}

export async function readHead(cwd: string, git: GitOptions = {}): Promise<string | null> {
  const out = await runGit(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], { ...git, okCodes: [1] })
  return out.trim() || null
}

export async function readLog(
  cwd: string,
  options: LogOptions,
  git: GitOptions = {}
): Promise<{ commits: CommitRow[]; more: boolean }> {
  const head = await readHead(cwd, git)
  const revs: string[] = []
  /** Whether any picked branch or pattern still names something to walk. */
  let picked = false
  if (options.branches) {
    for (const name of options.branches) {
      if (name.startsWith('glob:')) {
        revs.push(...(await expandGlob(cwd, name.slice(5), git)))
        picked = true
        continue
      }
      // Full names only: a short one could just as well be a tag.
      if (!/^refs\/(heads|remotes)\//.test(name)) throw new GitError(`Invalid ref name: ${name}`)
      await assertRefName(cwd, name)
      // A branch deleted since it was picked must not fail the whole log.
      if ((await runGit(cwd, ['rev-parse', '--verify', '-q', name], { ...git, okCodes: [1] })).trim()) {
        revs.push(name)
        picked = true
      }
    }
  }
  if (!options.branches || !picked) {
    revs.push('--branches')
    if (options.showTags && options.tagCommits !== false) revs.push('--tags')
    if (options.showRemotes) revs.push('--remotes')
    if (head) revs.push('HEAD')
    revs.push(...(options.extra ?? []).map(assertHash))
    // Named refs only: `--reflog` would walk refs/stash too and repeat every stash as commits.
    if (options.reflogs && head) {
      const walked = await runGit(cwd, ['log', '--walk-reflogs', '--format=%H', '--max-count=1000', 'HEAD', '--branches', '--remotes'], git)
      revs.push(...new Set(walked.split('\n').filter(Boolean)))
    }
  }
  const order = ['date', 'author-date', 'topo'].includes(options.order) ? options.order : 'date'
  const [name, email] = options.useMailmap ? ['%aN', '%aE'] : ['%an', '%ae']
  const limit = Math.min(Math.max(1, Math.trunc(options.limit)), 1000)
  const args = [
    'log', '-z', `--${order}-order`,
    `--format=%H%x1f%P%x1f${name}%x1f${email}%x1f%at%x1f%ct%x1f%s`,
    `--max-count=${limit + 1}`,
    `--skip=${Math.max(0, Math.trunc(options.offset))}`
  ]
  if (options.firstParent) args.push('--first-parent')
  if (!revs.length) return { commits: [], more: false }
  const out = await runGit(cwd, [...args, ...revs, '--'], git)
  const commits = out
    .split('\0')
    .filter(Boolean)
    .map((record): CommitRow => {
      const [hash, parents, author, mail, authored, committed, ...subject] = record.split('\x1f')
      const shown = options.firstParent ? parents.split(' ')[0] : parents
      return [hash, shown, author.slice(0, 200), mail.slice(0, 200), Number(authored), Number(committed), subject.join('\x1f').slice(0, 500)]
    })
  return { commits: commits.slice(0, limit), more: commits.length > limit }
}

export async function readState(
  cwd: string,
  options: { untracked: boolean },
  git: GitOptions = {}
): Promise<RepoState> {
  const untracked = `--untracked-files=${options.untracked ? 'all' : 'no'}`
  const [head, branch, status] = await Promise.all([
    readHead(cwd, git),
    runGit(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], { ...git, okCodes: [1] }),
    runGit(cwd, ['status', '--porcelain=v1', '-z', '--no-renames', untracked], git)
  ])
  return { head, branch: branch.trim() || null, changes: status.split('\0').filter(Boolean).length }
}

/**
 * The commits a pattern such as `heads/feature/*` names now. Given to `git log` as hashes, because a
 * `--glob` that matches nothing leaves git with no revision, and then it shows HEAD.
 */
async function expandGlob(cwd: string, pattern: string, git: GitOptions): Promise<string[]> {
  if (!/^(heads|remotes|tags)\/[^\s\\]+$/.test(pattern) || pattern.includes('..')) {
    throw new GitError(`Invalid branch pattern: ${pattern}`)
  }
  const out = await runGit(cwd, ['rev-parse', `--glob=refs/${pattern}`], git)
  return out.split('\n').filter(Boolean)
}

/** For the graph's tooltip: whether HEAD has a commit, and which branches, tags and stashes do. */
export async function readReach(cwd: string, hash: string, git: GitOptions = {}): Promise<Reach> {
  assertHash(hash)
  const has = async (tip: string) =>
    (await runGit(cwd, ['merge-base', hash, tip], { ...git, okCodes: [1] })).trim() === hash
  const out = await runGit(cwd, ['for-each-ref', `--contains=${hash}`, '--format=%(refname)%00%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags'], git)
  const names = out.split('\n').filter(Boolean).map((line) => line.split('\0')).filter(([, symref]) => !symref).map(([name]) => name)
  const under = (prefix: string) => names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length))
  const stashes: string[] = []
  for (const [i, stash] of (await readStashes(cwd, git)).slice(0, 50).entries()) {
    if (await has(stash.hash)) stashes.push(`stash@{${i}}`)
  }
  return {
    inHead: !!(await readHead(cwd, git)) && (await has('HEAD')),
    branches: [...under('refs/heads/'), ...under('refs/remotes/')].slice(0, 100),
    tags: under('refs/tags/').slice(0, 100),
    stashes
  }
}

/** Which of these commits HEAD does not have. Nothing when there is no HEAD to compare with. */
export async function readUnrelated(cwd: string, hashes: string[], git: GitOptions = {}): Promise<string[]> {
  if (!hashes.length || !(await readHead(cwd, git))) return []
  // One walk: everything those reach that HEAD does not, then keep the ones asked about.
  const out = await runGit(cwd, ['rev-list', ...hashes.map(assertHash), '--not', 'HEAD', '--'], git)
  const outside = new Set(out.split('\n'))
  return hashes.filter((hash) => outside.has(hash))
}

/** How many changed files are looked at for a new size or time. */
const STATTED = 200

/**
 * Changes whenever the graph would: refs, HEAD, stashes, remotes and, with `changes`, the working tree.
 * A file already listed as changed is edited again without `status` saying anything, hence the stats.
 */
export async function fingerprint(cwd: string, options: { changes: boolean; untracked: boolean }, git: GitOptions = {}): Promise<string> {
  const quiet = { ...git, okCodes: [1, 128] }
  const parts = await Promise.all([
    // Only what the graph draws: a tool's own refs must not reload it. Stashes are listed below.
    runGit(cwd, ['for-each-ref', '--format=%(objectname) %(refname) %(symref)', 'refs/heads', 'refs/remotes', 'refs/tags'], git),
    runGit(cwd, ['symbolic-ref', '-q', 'HEAD'], quiet),
    runGit(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], quiet),
    // The list, not only refs/stash: dropping an older stash leaves the ref alone.
    runGit(cwd, ['stash', 'list', '--format=%H'], git),
    runGit(cwd, ['remote', '-v'], git),
    options.changes
      ? runGit(cwd, ['status', '--porcelain=v1', '-z', '--no-renames', `--untracked-files=${options.untracked ? 'all' : 'no'}`], git)
      : ''
  ])
  const files = parts[5].split('\0').filter(Boolean).slice(0, STATTED)
  const stats = await Promise.all(files.map(async (entry) => {
    const info = await lstat(join(cwd, entry.slice(3))).catch(() => null)
    return info ? `${info.size} ${info.mtimeMs}` : ''
  }))
  return createHash('sha1').update([...parts, ...stats].join('\x01')).digest('hex')
}

/** Checks a commit's signature, unless the repository's own config says what program does the checking. */
export async function readSignature(cwd: string, hash: string, git: GitOptions = {}): Promise<Signature> {
  assertHash(hash)
  const named = await runGit(cwd, ['config', '--show-scope', '--name-only', '--get-regexp', '^gpg\\.(.*\\.)?(program|defaultkeycommand)$'], { ...git, okCodes: [1] })
  if (/^(local|worktree)\t/m.test(named)) return { status: 'skipped', signer: '', key: '' }
  const out = await runGit(cwd, ['log', '-1', '--format=%G?%x00%GS%x00%GK', hash, '--'], git)
  let [status, signer, key] = out.trim().split('\0')
  // git also says "none" for a signature it has no means to check, such as SSH with no allowed signers.
  if (status === 'N') {
    const header = (await runGit(cwd, ['cat-file', 'commit', hash], git)).split('\n\n')[0]
    if (/^gpgsig(-sha256)? /m.test(header)) status = 'E'
  }
  return { status: status === 'N' || !status ? 'none' : status, signer: signer ?? '', key: key ?? '' }
}

/** The branch filter a repository opens with, from names and patterns. null shows all. */
export async function readInitialBranches(cwd: string, wanted: string, current: boolean, git: GitOptions = {}): Promise<string[] | null> {
  const names = wanted.split(';').map((name) => name.trim()).filter(Boolean)
  if (!names.length && !current) return null
  const known = (await readRefs(cwd, git)).filter((ref) => ref.kind !== 'tag')
  const full = (ref: RefInfo) => `refs/${ref.kind === 'head' ? 'heads' : 'remotes'}/${ref.name}`
  const picked: string[] = []
  if (current) {
    const head = (await runGit(cwd, ['symbolic-ref', '-q', 'HEAD'], { ...git, okCodes: [1] })).trim()
    if (head) picked.push(head)
  }
  for (const name of names) {
    if (name.includes('*')) {
      const pattern = /^(heads|remotes|tags)\//.test(name) ? name : `heads/${name}`
      // A pattern naming nothing here would open the repository on an empty graph.
      if ((await expandGlob(cwd, pattern, git)).length) picked.push(`glob:${pattern}`)
    }
    else picked.push(...known.filter((ref) => ref.name === name).map(full))
  }
  return picked.length ? [...new Set(picked)] : null
}

/** Newest first, so position n is `stash@{n}`. */
export async function readStashes(cwd: string, git: GitOptions = {}): Promise<Stash[]> {
  const out = await runGit(cwd, ['stash', 'list', '-z', '--max-count=200', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%gs'], git)
  return out.split('\0').filter(Boolean).map((record) => {
    const [hash, parents, author, email, date, ...subject] = record.split('\x1f')
    return {
      hash, base: parents.split(' ')[0], author: author.slice(0, 200), email: email.slice(0, 200),
      date: Number(date), subject: subject.join('\x1f').slice(0, 500)
    }
  })
}

/** What the commit menu and its dialogs need to know before they open. */
export async function readCommitInfo(cwd: string, hash: string, git: GitOptions = {}): Promise<CommitInfo> {
  const parents = (await runGit(cwd, ['log', '-1', '--format=%P', assertHash(hash), '--'], git)).trim().split(' ').filter(Boolean)
  const subjects = parents.length
    ? await runGit(cwd, ['log', '--no-walk=unsorted', '--format=%H%x1f%s', ...parents, '--'], git)
    : ''
  let canDrop = false
  // Dropping replays what follows onto the parent, which only works along a branch without merges.
  if (parents.length === 1 && (await readHead(cwd, git))) {
    const base = (await runGit(cwd, ['merge-base', hash, 'HEAD'], { ...git, okCodes: [1] })).trim()
    canDrop = base === hash && !(await runGit(cwd, ['rev-list', '--merges', '--max-count=1', `${hash}..HEAD`, '--'], git)).trim()
  }
  return {
    parents: subjects.split('\n').filter(Boolean).map((line) => {
      const [parent, subject] = line.split('\x1f')
      return { hash: parent, subject: subject.slice(0, 200) }
    }),
    canDrop
  }
}

export async function readTag(cwd: string, name: string, git: GitOptions = {}): Promise<TagDetail> {
  await assertRefName(cwd, name)
  const format = '%(objectname)%00%(taggername)%00%(taggeremail)%00%(taggerdate:unix)%00%(contents)'
  const out = await runGit(cwd, ['for-each-ref', `--format=${format}`, `refs/tags/${name}`], git)
  const [hash, tagger, email, date, message] = out.split('\0')
  if (!hash || !tagger) throw new GitError(`${name} is not an annotated tag`)
  return { name, hash, tagger, email: email.replace(/^<|>$/g, ''), date: Number(date), message: message.trim().slice(0, 20_000) }
}
