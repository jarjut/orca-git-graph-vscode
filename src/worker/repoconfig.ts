import { createHash } from 'node:crypto'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GitError, runGit, type GitOptions } from './git.ts'
import { cleanConfig, type RepoConfig } from '../shared/config.ts'
import type { RemoteInfo } from '../shared/protocol.ts'

export const FILE = 'git-graph-vscode.config.json'
const MAX_BYTES = 64 * 1024

type Store = { get: (key: string) => Promise<unknown>; set: (key: string, value: any) => Promise<unknown> }

export function createRepoConfig(storage: Store) {
  const key = (repo: string) => `config-${createHash('sha1').update(repo).digest('hex')}`
  return {
    local: async (repo: string): Promise<RepoConfig> => cleanConfig(await storage.get(key(repo))),
    async setLocal(repo: string, value: unknown): Promise<void> {
      await storage.set(key(repo), cleanConfig(value))
    },
    /** The committed file. Anyone can write it, so a link, a huge or a broken one counts as none. */
    async file(repo: string): Promise<{ exists: boolean; config: RepoConfig }> {
      const path = join(repo, FILE)
      const info = await lstat(path).catch(() => null)
      if (!info?.isFile() || info.size > MAX_BYTES) return { exists: !!info, config: {} }
      try {
        return { exists: true, config: cleanConfig(JSON.parse(await readFile(path, 'utf8'))) }
      } catch {
        return { exists: true, config: {} }
      }
    },
    async export(repo: string, config: RepoConfig): Promise<string> {
      const path = join(repo, FILE)
      const info = await lstat(path).catch(() => null)
      if (info && !info.isFile()) throw new GitError(`${FILE} is not a regular file; not writing through it.`)
      await writeFile(path, `${JSON.stringify(cleanConfig(config), null, 2)}\n`, { flag: info ? 'w' : 'wx' })
      return path
    }
  }
}

/** Remotes as configured, without `insteadOf` rewriting. */
export async function readRemoteInfo(cwd: string, git: GitOptions = {}): Promise<RemoteInfo[]> {
  const names = (await runGit(cwd, ['remote'], git)).split('\n').filter(Boolean)
  const out = await runGit(cwd, ['config', '-z', '--get-regexp', '^remote\\..*\\.(url|pushurl)$'], { ...git, okCodes: [1] })
  const values = new Map(out.split('\0').filter(Boolean).map((record) => {
    const at = record.indexOf('\n')
    return [record.slice(0, at), record.slice(at + 1)] as const
  }))
  return names.map((name) => ({
    name, url: values.get(`remote.${name}.url`) ?? '', pushUrl: values.get(`remote.${name}.pushurl`) ?? ''
  }))
}
