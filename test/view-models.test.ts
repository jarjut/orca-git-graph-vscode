import { repoLabel, withStashes } from '../src/editor/state.ts'
import { columnTemplate } from '../src/editor/columns.ts'
import type { CommitRow } from '../src/shared/protocol.ts'
import { assert, test } from 'orca/testing'
import { layout, links } from '../src/editor/layout.ts'
import { pairLines, segments } from '../src/editor/diffrows.ts'
import { buildTree } from '../src/editor/filetree.ts'
import { formatDate } from '../src/editor/format.ts'

const node = (hash: string, ...parents: string[]) => ({ hash, parents })
const cols = (rows: { col: number }[]) => rows.map((r) => r.col)

test('linear history stays in one column', () => {
  const rows = layout([node('c', 'b'), node('b', 'a'), node('a')])
  assert.deepEqual(cols(rows), [0, 0, 0])
  assert.deepEqual(rows[2].segments.filter((s) => s.half === 'bottom'), [])
})

test('a merged branch takes a second column and rejoins', () => {
  const rows = layout([node('m', 'x', 's'), node('x', 'b'), node('s', 'b'), node('b')])
  assert.deepEqual(cols(rows), [0, 0, 1, 0])
  assert.ok(rows[0].segments.some((s) => s.half === 'bottom' && s.from === 0 && s.to === 1))
  assert.ok(rows[3].segments.some((s) => s.half === 'top' && s.from === 1 && s.to === 0))
  assert.notEqual(rows[0].color, rows[2].color)
})

test('unrelated roots do not connect', () => {
  const rows = layout([node('b'), node('a')])
  assert.deepEqual(rows.flatMap((r) => r.segments), [])
})

test('a parent that is not loaded keeps its lane to the bottom', () => {
  const rows = layout([node('m', 'gone', 'a'), node('a')])
  assert.ok(rows[1].segments.some((s) => s.half === 'bottom' && s.from === 0 && s.to === 0))
})

test('uncommitted changes are grey down to HEAD only', () => {
  const rows = layout([node('t', 'h'), node('*', 'h'), node('h', 'a'), node('a')])
  assert.equal(rows[1].color, -1)
  assert.ok(rows[2].color >= 0)
  const first = layout([node('*', 'h'), node('h', 'a'), node('a')])
  assert.equal(first[0].color, -1)
  assert.ok(first[1].color >= 0)
})

test('removed and added runs sit side by side', () => {
  assert.deepEqual(pairLines([' a', '-b', '-c', '+B', ' d']), [
    { left: { n: 1, text: 'a', type: 'ctx' }, right: { n: 1, text: 'a', type: 'ctx' } },
    { left: { n: 2, text: 'b', type: 'del' }, right: { n: 2, text: 'B', type: 'add' } },
    { left: { n: 3, text: 'c', type: 'del' } },
    { left: { n: 4, text: 'd', type: 'ctx' }, right: { n: 3, text: 'd', type: 'ctx' } }
  ])
})

test('the file tree puts folders first and compacts single children', () => {
  const file = (path: string) => ({ status: 'M' as const, path, added: 1, removed: 0 })
  const tree = buildTree([file('z.txt'), file('a/b/c.txt')], true)
  assert.deepEqual(tree.map((n) => n.name), ['a/b', 'z.txt'])
  assert.equal(tree[0].children![0].name, 'c.txt')
  assert.deepEqual(buildTree([file('a/b/c.txt')], false).map((n) => n.name), ['a'])
})

test('dates follow the five formats', () => {
  const at = new Date(2019, 2, 24, 21, 34).getTime() / 1000
  const now = (at + 300) * 1000
  assert.equal(formatDate(at, 'Date & Time', now), '24 Mar 2019 21:34')
  assert.equal(formatDate(at, 'Date Only', now), '24 Mar 2019')
  assert.equal(formatDate(at, 'ISO Date & Time', now), '2019-03-24 21:34')
  assert.equal(formatDate(at, 'ISO Date Only', now), '2019-03-24')
  assert.equal(formatDate(at, 'Relative', now), '5 minutes ago')
})

test('a repository choice names its project once choices span projects', () => {
  const repo = (name: string, project: string | null) => ({ id: name, name, path: name, branch: name, project, projectId: project })
  const mine = [repo('main', 'shop'), repo('feature', 'shop')]
  assert.equal(repoLabel(mine[0], mine), 'main')
  assert.equal(repoLabel(mine[0], [...mine, repo('dev', 'blog')]), 'shop · main')
  assert.equal(repoLabel(repo('loose', null), [...mine, repo('loose', null)]), 'loose')
})

test('a stash sits above the first row that is older or is its base', () => {
  const commit = (hash: string, parent: string, date: number): CommitRow => [hash, parent, '', '', date, date, hash]
  const stash = (hash: string, base: string, date: number) => ({ hash, base, author: '', email: '', date, subject: hash })
  const commits = [commit('c', 'b', 30), commit('b', 'a', 20), commit('a', '', 10)]
  const rows = withStashes(commits, [stash('late', 'a', 40), stash('mid', 'b', 25), stash('skew', 'c', 5), stash('gone', 'x', 50)])
  assert.deepEqual(rows.map((row) => row[0]), ['late', 'skew', 'c', 'mid', 'b', 'a'])
  assert.equal(rows[0][1], 'a')
  assert.equal(commits.length, 3)
})

test('the checked-out branch keeps the leftmost lane and the first colour under uncommitted changes', () => {
  const rows = layout([
    { hash: '*', parents: ['m'] },
    { hash: 'f', parents: ['b'] },
    { hash: 'm', parents: ['b'] },
    { hash: 'b', parents: [] }
  ])
  assert.deepEqual(rows.map((r) => [r.col, r.color]), [[0, -1], [1, 1], [0, 0], [0, 0]])
})

test('lines run from one row centre to the next', () => {
  const rows = layout([{ hash: 'm', parents: ['a', 'b'] }, { hash: 'b', parents: ['a'] }, { hash: 'a', parents: [] }])
  // The line that stays in its lane comes last, so a merge never paints over it where both run together.
  assert.deepEqual(links(rows)[0].map((l) => [l.a, l.b]), [[0, 1], [0, 0]])
  assert.deepEqual(links(rows)[1].map((l) => [l.a, l.b]), [[1, 0], [0, 0]])
  assert.deepEqual(links(rows)[2], [])
})

test('a colour is used again once its line has ended', () => {
  // Two side branches, one after the other, off the same main line.
  const rows = layout([
    { hash: 'm2', parents: ['b', 's2'] },
    { hash: 's2', parents: ['b'] },
    { hash: 'b', parents: ['m1'] },
    { hash: 'm1', parents: ['a', 's1'] },
    { hash: 's1', parents: ['a'] },
    { hash: 'a', parents: [] }
  ])
  assert.deepEqual(rows.map((r) => r.color), [0, 1, 0, 0, 1, 0])
})

test('column widths make a grid that can still shrink, with hidden columns left out', () => {
  const prefs = { widths: { date: 200 }, hidden: ['author' as const], order: null }
  assert.equal(columnTemplate(prefs, 64), 'minmax(40px, 64px) minmax(120px, 1fr) minmax(40px, 200px) minmax(40px, 80px)')
  assert.equal(columnTemplate({ widths: { graph: 90 }, hidden: [], order: null }, 64),
    'minmax(40px, 90px) minmax(120px, 1fr) minmax(40px, 128px) minmax(40px, 128px) minmax(40px, 80px)')
})

test('unchanged runs fold away, keeping context around each change', () => {
  const changed = (marks: string) => [...marks].map((mark) => mark === 'x')
  const show = (marks: string, context?: number) =>
    segments(changed(marks), context).map((s) => `${s.hidden ? 'hide' : 'show'} ${s.from}-${s.to}`)
  assert.deepEqual(show('........x........', 3), ['hide 0-5', 'show 5-12', 'hide 12-17'])
  // Context of neighbouring changes meets, or leaves a single line that is not worth folding.
  assert.deepEqual(show('x......x', 3), ['show 0-8'])
  assert.deepEqual(show('x.......x', 3), ['show 0-9'])
  assert.deepEqual(show('x........x', 3), ['show 0-4', 'hide 4-6', 'show 6-10'])
  assert.deepEqual(show('xxx', 3), ['show 0-3'])
  assert.deepEqual(show('.....', 3), ['show 0-5'])
  assert.deepEqual(show(''), [])
})
