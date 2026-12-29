import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createGzip } from 'node:zlib'
import { assertRefName, GitError, noLocalFilters, runGit, type GitOptions } from './git.ts'
import type { ArchiveRef } from '../shared/protocol.ts'

/** What `files.saveAs` accepts. */
const MAX_BYTES = 64 * 1024 * 1024
/** 600,000 bytes are 800,000 characters of base64, inside one answer. */
const PIECE = 600_000
const FOLDERS = { branch: 'heads', remote: 'remotes', tag: 'tags' }

/** Archives made by `git archive`, held until the frame has collected them. */
export function createArchives() {
  const held = new Map<string, Buffer>()
  let next = 0
  return {
    async create(repo: string, ref: ArchiveRef, format: 'zip' | 'tar.gz', git: GitOptions = {}) {
      if (format !== 'zip' && format !== 'tar.gz') throw new GitError(`Unknown archive format: ${format}`)
      if (!(ref.type in FOLDERS)) throw new GitError(`Unknown ref type: ${ref.type}`)
      const full = `refs/${FOLDERS[ref.type]}/${await assertRefName(repo, ref.name)}`
      // `git archive` prefers a configured `tar.<format>.command` over writing the format itself.
      const commands = await runGit(repo, ['config', '--show-scope', '--name-only', '--get-regexp', '^tar\\.(zip|tar)\\.command$'], { ...git, okCodes: [1] })
      if (/^(local|worktree)\t/m.test(commands)) throw new GitError("This repository's config runs its own command for archives; not running it.")
      const filters = await noLocalFilters(repo, git, true)
      const folder = await mkdtemp(join(tmpdir(), 'git-graph-vscode-archive-'))
      try {
        const file = join(folder, 'archive')
        // tar is compressed here: asking git for tar.gz would run the repository's own `tar.*.command`.
        await runGit(repo, [...filters, 'archive', `--format=${format === 'zip' ? 'zip' : 'tar'}`, '-o', file, full], { ...git, user: true })
        let made = file
        if (format === 'tar.gz') {
          // Streamed, so only what will actually be sent has to fit in memory.
          made = `${file}.gz`
          await pipeline(createReadStream(file), createGzip(), createWriteStream(made))
        }
        if ((await stat(made)).size > MAX_BYTES) throw new GitError('The archive is larger than 64 MiB, the most Orca can save.')
        const data = await readFile(made)
        const id = String(++next)
        // Only the latest is kept: an abandoned one must not stay in memory.
        held.clear()
        held.set(id, data)
        return { id, size: data.length, name: `${basename(repo)}-${ref.name.replace(/[^\w.-]+/g, '-')}.${format}` }
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
    chunk(id: string, offset: number) {
      const data = held.get(id)
      if (!data) throw new GitError('The archive is no longer held. Create it again.')
      const from = Math.max(0, Math.trunc(offset))
      const end = from + PIECE
      if (end >= data.length) held.delete(id)
      return { data: data.subarray(from, end).toString('base64'), next: end < data.length ? end : null }
    }
  }
}
