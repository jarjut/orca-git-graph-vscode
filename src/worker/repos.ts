import { readdir, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { runGit, type GitOptions } from './git.ts'
import type { Repo } from '../shared/protocol.ts'

export type WorkspaceRow = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  path: string
  branch: string | null
  hostId: string | null
  project?: string | null
  projectId?: string | null
}
export type Context = { workspaceId?: string; branch: string; displayName: string } | null

const short = (branch: string | null) => branch?.replace(/^refs\/heads\//, '') ?? null

/** Local Git worktrees only: the worker's git cannot reach ssh: or runtime: hosts. */
export function listRepos(rows: WorkspaceRow[]): Repo[] {
  return rows
    .filter((row) => row.kind === 'worktree' && (row.hostId === null || row.hostId === 'local'))
    .map((row) => ({
      id: row.id, name: row.name, path: row.path, branch: short(row.branch),
      project: row.project ?? null, projectId: row.projectId ?? null
    }))
}

/** The workspaces of one project, as Git Graph lists only what is in the open folder. All of them when unknown. */
export function sameProject(repos: Repo[], path: string | null): Repo[] {
  const project = repos.find((repo) => repo.path === path)?.projectId
  return project ? repos.filter((repo) => repo.projectId === project) : repos
}

/** Which repository the focused workspace is. Orca does not promise the two ids agree. */
export function matchRepo(context: Context, repos: Repo[]): string | null {
  if (!context) return null
  const id = context.workspaceId
  const byId = repos.find((repo) => repo.id === id) ?? repos.find((repo) => id?.split('::')[1] === repo.path)
  if (byId) return byId.path
  const alike = repos.filter((repo) => repo.branch === short(context.branch) && repo.name === context.displayName)
  return alike.length === 1 ? alike[0].path : null
}

const MAX_FOUND = 50

/** Whether `path` is the top of a work tree. */
const isRepo = async (path: string) => !!(await stat(join(path, '.git')).catch(() => null))

/** Whether `path` really lies under `root`, links and `..` resolved. */
export async function inside(root: string, path: string): Promise<boolean> {
  const [from, to] = await Promise.all([realpath(root), realpath(path)]).catch(() => ['', ''])
  return !!from && to.startsWith(from + sep)
}

export async function nestedRepo(root: string, path: string): Promise<boolean> {
  return (await isRepo(path)) && (await inside(root, path))
}

/** Repositories in subfolders, `depth` levels down. Links are not followed. */
async function search(root: string, depth: number, found: string[] = [], folder = root): Promise<string[]> {
  if (depth <= 0 || found.length >= MAX_FOUND) return found
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.name === '.git' || entry.name === 'node_modules') continue
    const path = join(folder, entry.name)
    if (await isRepo(path)) found.push(path)
    await search(root, depth - 1, found, path)
  }
  return found
}

async function submodules(root: string, git: GitOptions): Promise<string[]> {
  if (!(await stat(join(root, '.gitmodules')).catch(() => null))?.isFile()) return []
  const out = await runGit(root, ['config', '-z', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$'], { ...git, okCodes: [1] })
  const paths = out.split('\0').filter(Boolean).map((record) => join(root, record.slice(record.indexOf('\n') + 1)))
  const usable = await Promise.all(paths.map((path) => nestedRepo(root, path)))
  return paths.filter((_, i) => usable[i])
}

/** The submodules of these workspaces, and the repositories in their subfolders. */
export async function nestedRepos(workspaces: Repo[], depth: number, git: GitOptions = {}): Promise<Repo[]> {
  const seen = new Set(workspaces.map((repo) => repo.path))
  const out: Repo[] = []
  for (const workspace of workspaces) {
    const groups = [
      ['submodule', await submodules(workspace.path, git).catch(() => [])],
      ['nested', await search(workspace.path, depth)]
    ] as const
    for (const [kind, paths] of groups) {
      for (const path of paths) {
        if (seen.has(path)) continue
        seen.add(path)
        const name = `${workspace.name}/${relative(workspace.path, path)}`
        out.push({ ...workspace, id: path, name, path, branch: null, kind })
      }
    }
  }
  return out.slice(0, MAX_FOUND)
}

export function ordered(repos: Repo[], order: string): Repo[] {
  if (order === 'Name') return [...repos].sort((a, b) => a.name.localeCompare(b.name))
  if (order === 'Full Path') return [...repos].sort((a, b) => a.path.localeCompare(b.path))
  return repos
}
