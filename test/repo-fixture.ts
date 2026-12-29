import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'git-graph-vscode-'))
  let clock = 1_700_000_000
  const git = (...args: string[]) => {
    const date = `${clock} +0000`
    return execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Ayu',
        GIT_AUTHOR_EMAIL: 'ayu@example.test',
        GIT_COMMITTER_NAME: 'Ayu',
        GIT_COMMITTER_EMAIL: 'ayu@example.test',
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date
      }
    }).trim()
  }
  git('init', '-q', '-b', 'main')
  const write = (name: string, text: string) => writeFileSync(join(dir, name), text)
  const commit = (name: string, text: string, message: string) => {
    clock += 60
    write(name, text)
    git('add', '-A')
    git('commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  return { dir, git, write, commit, done: () => rmSync(dir, { recursive: true, force: true }) }
}

/** main: base, mainWork, merge; side branches off base. Annotated tag v1 on merge. */
export function makeMerged() {
  const repo = makeRepo()
  const base = repo.commit('a.txt', 'one\n', 'base')
  repo.git('checkout', '-q', '-b', 'side')
  const side = repo.commit('b.txt', 'side\n', 'side work')
  repo.git('checkout', '-q', 'main')
  const mainWork = repo.commit('a.txt', 'one\ntwo\n', 'main work')
  repo.git('merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  const merge = repo.git('rev-parse', 'HEAD')
  repo.git('tag', '-a', 'v1', '-m', 'first release')
  return { ...repo, base, side, mainWork, merge }
}
