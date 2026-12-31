import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UNCOMMITTED, type DiffTarget } from '../shared/protocol.ts'

/** At the workspace root: Orca can only open a file that is inside a workspace. */
const FOLDER = '.git-graph-vscode'
const OURS = '{"git-graph-vscode-diff":1,'
/** Old ones are deleted past this many, so they do not pile up for ever. */
const KEPT = 200
const KEY = /^[0-9a-f]{12}$/

/** The tab's title: Orca names a tab after its file. */
function title({ kind, hash, base, path }: DiffTarget): string {
  const short = (value: string) => (value === UNCOMMITTED ? 'uncommitted' : value.slice(0, 8))
  const at = kind === 'diff' && base !== undefined
    ? `${short(base)}-${hash === UNCOMMITTED ? 'working' : short(hash)}`
    : short(hash)
  // eslint-disable-next-line no-control-regex
  const name = [...path.slice(path.lastIndexOf('/') + 1).replace(/[\x00-\x1f\\]/g, '_')].slice(0, 50).join('')
  return `${name} @ ${at}${kind === 'file' ? ' (file)' : ''}.ggdiff`
}

/** A repository can carry a link by any of these names; writing through it would leave the workspace. */
async function folder(path: string): Promise<void> {
  await mkdir(path).catch((error) => {
    if (error.code !== 'EEXIST') throw error
  })
  if (!(await lstat(path)).isDirectory()) throw new Error(`${path} is not a folder; not writing into it`)
}

async function prune(root: string, keep: string): Promise<void> {
  const names = (await readdir(root)).filter((name) => KEY.test(name) && name !== keep)
  if (names.length < KEPT) return
  const aged = await Promise.all(names.map(async (name) => ({ name, at: (await lstat(join(root, name))).mtimeMs })))
  aged.sort((a, b) => b.at - a.at)
  for (const { name } of aged.slice(KEPT - 1)) await rm(join(root, name), { recursive: true, force: true })
}

/**
 * Writes what a diff tab shows and answers with its path in the workspace. The path follows from
 * the change alone, so asking again brings the same tab forward instead of opening another.
 */
export async function writeDiffTab(workspace: string, target: DiffTarget): Promise<string> {
  const { openable, ...change } = target
  const key = createHash('sha256').update(JSON.stringify(change)).digest('hex').slice(0, 12)
  const name = title(target)
  const root = join(workspace, FOLDER, 'diffs')
  await folder(join(workspace, FOLDER))
  await folder(root)
  await folder(join(root, key))
  const file = join(root, key, name)
  const content = `${OURS}"target":${JSON.stringify(target)}}\n`
  const info = await lstat(file).catch(() => null)
  const current = info?.isFile() ? await readFile(file, 'utf8') : null
  if (info && !current?.startsWith(OURS)) throw new Error(`${file} was not written by orca-git-graph-vscode; not touching it`)
  // Unchanged is left alone, so an open tab is not told its file changed.
  if (current !== content) await writeFile(file, content, { flag: info ? 'w' : 'wx' })
  const now = new Date()
  await utimes(join(root, key), now, now)
  await prune(root, key).catch(() => {})
  return `${FOLDER}/diffs/${key}/${name}`
}
