import { lstat, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { assertHash, decode, GitError, runGit, type GitOptions } from './git.ts'
import { readHead } from './history.ts'
import { UNCOMMITTED, type Detail, type DiffChunk, type FileChange } from '../shared/protocol.ts'

/** Keeps one response under Orca's object and size limits. */
const MAX_FILES = 5000
const FILES_BYTES = 600_000
const CHUNK_BYTES = 700_000
const MAX_LINE = 100_000
const MAX_MESSAGE = 50_000
const MAX_FILE_BYTES = 8 * 1024 * 1024

export function assertRepoPath(path: string): string {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.split('/').includes('..')) {
    throw new GitError(`Invalid path: ${path}`)
  }
  return path
}

async function emptyTree(cwd: string, git: GitOptions): Promise<string> {
  return (await runGit(cwd, ['hash-object', '-t', 'tree', '--stdin'], git)).trim()
}

/** The two sides of a change: `to` is null for the working tree. */
async function range(cwd: string, hash: string, git: GitOptions, base?: string) {
  if (base !== undefined) return { from: assertHash(base), to: hash === UNCOMMITTED ? null : assertHash(hash) }
  if (hash === UNCOMMITTED) {
    return { from: (await readHead(cwd, git)) ?? (await emptyTree(cwd, git)), to: null }
  }
  assertHash(hash)
  const parents = (await runGit(cwd, ['rev-list', '--parents', '-n', '1', hash, '--'], git)).trim().split(' ')
  return { from: parents[1] ?? (await emptyTree(cwd, git)), to: hash }
}

async function untrackedFiles(cwd: string, git: GitOptions): Promise<string[]> {
  const out = await runGit(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], git)
  return out.split('\0').filter(Boolean)
}

async function readFiles(cwd: string, from: string, to: string | null, git: GitOptions): Promise<FileChange[]> {
  const sides = to ? [from, to] : [from]
  const base = ['diff', '--no-ext-diff', '--no-textconv', '-M', '-z']
  const [names, counts] = await Promise.all([
    runGit(cwd, [...base, '--name-status', ...sides, '--'], git),
    runGit(cwd, [...base, '--numstat', ...sides, '--'], git)
  ])
  const stats = new Map<string, [number | null, number | null]>()
  const numbers = counts.split('\0')
  for (let i = 0; i < numbers.length - 1; i++) {
    const [added, removed, ...rest] = numbers[i].split('\t')
    let path = rest.join('\t')
    // A rename leaves the path empty and gives the old and new names as the next two fields.
    if (!path) path = numbers[(i += 2)]
    stats.set(path, added === '-' ? [null, null] : [Number(added), Number(removed)])
  }
  const files: FileChange[] = []
  const fields = names.split('\0')
  for (let i = 0; i < fields.length - 1; i++) {
    const code = fields[i][0]
    const status = (code === 'A' || code === 'D' || code === 'R' ? code : code === 'C' ? 'A' : 'M') as FileChange['status']
    const oldPath = code === 'R' || code === 'C' ? fields[++i] : undefined
    const path = fields[++i]
    const [added, removed] = stats.get(path) ?? [null, null]
    files.push({ status, path, ...(code === 'R' ? { oldPath } : {}), added, removed })
  }
  return files
}

/** The longest prefix whose JSON fits the budget. */
export function fit<T>(items: T[], budget: number): T[] {
  let size = 0
  let end = 0
  while (end < items.length && (size += Buffer.byteLength(JSON.stringify(items[end])) + 1) <= budget) end++
  return items.slice(0, end)
}

export async function readDetail(
  cwd: string,
  hash: string,
  git: GitOptions = {},
  options: { base?: string; stash?: boolean } = {}
): Promise<Detail> {
  const { base } = options
  const { from, to } = await range(cwd, hash, git, base)
  const files = await readFiles(cwd, from, to, git)
  const compared = base === undefined ? {} : { base }
  if (!to) {
    for (const path of await untrackedFiles(cwd, git)) {
      // git calls a file `base` has but the index does not "deleted", though it may be on disk.
      const at = base === undefined ? -1 : files.findIndex((file) => file.path === path && file.status === 'D')
      if (at < 0) files.push({ status: 'U', path, added: null, removed: null })
      else if (await unchanged(cwd, from, path, git)) files.splice(at, 1)
      else files[at] = { status: 'M', path, added: null, removed: null }
    }
    files.sort((a, b) => (a.path < b.path ? -1 : 1))
    return {
      hash, parents: [], author: '', email: '', authorDate: 0, committer: '', committerEmail: '', commitDate: 0,
      message: '', files: fit(files.slice(0, MAX_FILES), FILES_BYTES), ...compared
    }
  }
  const format = '%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%B'
  const out = await runGit(cwd, ['show', '-s', `--format=${format}`, hash, '--'], git)
  const [parents, author, email, authored, committer, committerEmail, committed, ...message] = out.split('\0')
  // A stash keeps untracked files in a third parent, a commit of its own.
  const third = options.stash ? parents.split(' ')[2] : undefined
  if (third) {
    for (const file of await readFiles(cwd, await emptyTree(cwd, git), third, git)) {
      files.push({ ...file, status: 'U', at: third })
    }
  }
  return {
    hash,
    parents: parents ? parents.split(' ').slice(0, options.stash ? 1 : undefined) : [],
    author,
    email,
    authorDate: Number(authored),
    committer,
    committerEmail,
    commitDate: Number(committed),
    message: message.join('\0').replace(/\n+$/, '').slice(0, MAX_MESSAGE),
    files: fit(files.slice(0, MAX_FILES), FILES_BYTES),
    ...compared
  }
}

/** Whether the file on disk is, byte for byte, the one `from` has. */
async function unchanged(cwd: string, from: string, path: string, git: GitOptions): Promise<boolean> {
  const plain: GitOptions = { ...git, encoding: undefined }
  const then = await runGit(cwd, ['rev-parse', '--verify', `${from}:${path}`], plain)
  const now = await runGit(cwd, ['hash-object', '--no-filters', '--', path], plain).catch(() => '')
  return then === now
}

/** Compares a commit's file with the one on disk, for a path git's index does not have. */
async function againstDisk(cwd: string, from: string, path: string, git: GitOptions) {
  const before = await runGit(cwd, ['cat-file', 'blob', `${from}:${path}`], git)
  const after = await untrackedLines(join(cwd, path), git.encoding)
  if (after.binary || before.includes('\0')) return { lines: [], binary: true }
  if (await unchanged(cwd, from, path, git)) return { lines: after.lines.map((line) => ` ${line.slice(1)}`), binary: false }
  const temp = await mkdtemp(join(tmpdir(), 'git-graph-vscode-diff-'))
  try {
    const old = join(temp, 'before')
    await writeFile(old, before)
    const patch = await runGit(cwd,
      ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '-U100000000', '--', old, join(cwd, path)],
      { ...git, okCodes: [1] })
    const all = patch.split('\n')
    const hunk = all.findIndex((line) => line.startsWith('@@'))
    return { lines: hunk < 0 ? [] : all.slice(hunk).filter((line) => /^[ +-]/.test(line)), binary: false }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

async function untrackedLines(file: string, encoding?: string): Promise<{ lines: string[]; binary: boolean }> {
  const info = await lstat(file)
  // Show a link as git stores it; following it could read outside the repository.
  if (info.isSymbolicLink()) return { lines: [`+${await readlink(file)}`], binary: false }
  if (!info.isFile() || info.size > MAX_FILE_BYTES) return { lines: [], binary: true }
  const bytes = await readFile(file)
  if (bytes.includes(0)) return { lines: [], binary: true }
  const lines = decode(bytes, encoding).split('\n')
  if (lines.at(-1) === '') lines.pop()
  return { lines: lines.map((line) => `+${line}`), binary: false }
}

export async function readDiff(
  cwd: string,
  input: { hash: string; base?: string; path: string; oldPath?: string; offset: number },
  git: GitOptions = {}
): Promise<DiffChunk> {
  const paths = [assertRepoPath(input.path)]
  if (input.oldPath !== undefined) paths.unshift(assertRepoPath(input.oldPath))
  // The encoding is for what files say; names must stay as git has them.
  const plain: GitOptions = { ...git, encoding: undefined }
  const { from, to } = await range(cwd, input.hash, plain, input.base)
  let lines: string[]
  let binary = false
  const untracked = !to && (await untrackedFiles(cwd, plain)).includes(input.path)
  const inBase = untracked && input.base !== undefined &&
    !!(await runGit(cwd, ['--literal-pathspecs', 'ls-tree', from, '--', input.path], plain))
  if (inBase) {
    ;({ lines, binary } = await againstDisk(cwd, from, input.path, git))
  } else if (untracked) {
    ;({ lines, binary } = await untrackedLines(join(cwd, input.path), git.encoding))
  } else {
    const sides = to ? [from, to] : [from]
    const diff = ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M']
    // A path can match several files (a directory replacing a file), so pick sections by the raw list.
    const [raw, patch] = await Promise.all([
      runGit(cwd, [...diff, '--raw', '-z', ...sides, '--', ...paths], plain),
      runGit(cwd, [...diff, '-U100000000', ...sides, '--', ...paths], git)
    ])
    const wanted: boolean[] = []
    const fields = raw.split('\0')
    for (let i = 0; i < fields.length - 1; i++) {
      const status = fields[i].split(' ').at(-1)![0]
      let path = fields[++i]
      if (status === 'R' || status === 'C') path = fields[++i]
      // A type change is printed as a removal followed by an addition.
      wanted.push(...Array<boolean>(status === 'T' ? 2 : 1).fill(path === input.path))
    }
    const sections = patch.split(/^(?=diff --git )/m).filter((part) => part.startsWith('diff --git '))
    lines = []
    sections.forEach((section, i) => {
      if (!wanted[i]) return
      const all = section.split('\n')
      const hunk = all.findIndex((line) => line.startsWith('@@'))
      if (hunk < 0) binary ||= all.some((line) => line.startsWith('Binary files '))
      else for (const line of all.slice(hunk)) if (/^[ +-]/.test(line)) lines.push(line)
    })
  }
  return page(lines, input.offset, binary)
}

/** As many lines from `offset` as one answer can carry. */
function page(lines: string[], offset: number, binary: boolean): DiffChunk {
  const chunk: string[] = []
  let size = 0
  let next = Math.max(0, Math.trunc(offset))
  while (next < lines.length) {
    const line = lines[next].slice(0, MAX_LINE)
    const bytes = Buffer.byteLength(JSON.stringify(line)) + 1
    if (chunk.length && size + bytes > CHUNK_BYTES) break
    chunk.push(line)
    size += bytes
    next++
  }
  return { lines: chunk, next: next < lines.length ? next : null, binary }
}

/** The file as a commit has it, with every line marked unchanged so it draws like a diff. */
export async function readFileAt(
  cwd: string,
  input: { hash: string; path: string; offset: number },
  git: GitOptions = {}
): Promise<DiffChunk> {
  const object = `${assertHash(input.hash)}:${assertRepoPath(input.path)}`
  // A submodule is a commit, not a file, and fails here.
  const size = Number(await runGit(cwd, ['cat-file', '-s', object], { ...git, encoding: undefined }))
  if (size > MAX_FILE_BYTES) return { lines: [], next: null, binary: true }
  const text = await runGit(cwd, ['cat-file', 'blob', object], git)
  if (text.includes('\0')) return { lines: [], next: null, binary: true }
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return page(lines.map((line) => ` ${line}`), input.offset, false)
}
