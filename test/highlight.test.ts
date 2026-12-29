import { assert, test } from 'orca/testing'
import { changeStarts, languageFor, tokenize } from '../src/editor/highlight.ts'

const text = (lines: { text: string }[][] | null) => lines!.map((line) => line.map((t) => t.text).join(''))

test('the language follows the file name', () => {
  for (const [path, language] of [['a/b.ts', 'typescript'], ['x.TSX', 'typescript'], ['Dockerfile', 'dockerfile'],
    ['Makefile', 'makefile'], ['m.vue', 'xml'], ['q.sql', 'sql'], ['s.yml', 'yaml']]) assert.equal(languageFor(path), language, path)
  for (const path of ['a.unknownext', 'LICENSE', '.gitignore', 'c.toml', 'c.ini', '']) assert.equal(languageFor(path), null)
})

test('every character comes back as text, with a class where the grammar knows it', () => {
  const source = ['const a = "<img src=x onerror=1>" & \'&amp;\'', '/* a comment', '   over two lines */', 'return `t ${a} t`']
  const lines = tokenize(source, 'typescript')!
  assert.deepEqual(text(lines), source)
  assert.equal(lines[0][0].cls, 'hljs-keyword')
  // A comment that opened on an earlier line still colours this one.
  assert.equal(lines[2][0].cls, 'hljs-comment')
  assert.equal(lines.flat().some((t) => t.cls === 'hljs-string'), true)
})

test('large or odd input is left uncoloured rather than making the tab wait', () => {
  assert.equal(tokenize(['x'.repeat(501)], 'javascript'), null)
  assert.equal(tokenize(Array(5001).fill('a'), 'javascript'), null)
  assert.equal(tokenize(Array(400).fill('a '.repeat(200)), 'javascript'), null)
  assert.equal(tokenize([`const k = '${'A'.repeat(101)}'`], 'javascript'), null)
  assert.equal(tokenize(['a'], 'nothing'), null)
  assert.deepEqual(tokenize([], 'javascript'), [[]])
})

test('change blocks are found where removed or added lines begin', () => {
  assert.deepEqual(changeStarts([' a', '-b', '+c', ' d', '+e', '+f', ' g', '-h']), [1, 4, 7])
  assert.deepEqual(changeStarts(['+a', ' b']), [0])
  assert.deepEqual(changeStarts([' a']), [])
})

test('every name the table can give has a grammar', () => {
  const names = ['sh', 'c', 'cpp', 'cs', 'css', 'dart', 'go', 'gql', 'java', 'js', 'json', 'kt', 'less', 'lua', 'md', 'm', 'pl', 'php', 'ps1',
    'properties', 'py', 'r', 'rb', 'rs', 'scala', 'scss', 'sql', 'swift', 'ts', 'vb', 'xml', 'yml']
  for (const ext of names) assert.ok(tokenize(['x'], languageFor(`f.${ext}`)!), ext)
  for (const file of ['Dockerfile', 'Makefile', 'Gemfile']) assert.ok(tokenize(['x'], languageFor(file)!), file)
})

test('a script with a great many tags is left plain', () => {
  const tags = Array(1000).fill('<a>'.repeat(10))
  assert.equal(tokenize(tags, 'javascript'), null)
  assert.equal(tokenize(tags, 'typescript'), null)
  assert.ok(tokenize(tags, 'xml'))
  assert.ok(tokenize(Array(500).fill('return <div><b>x</b></div>'), 'javascript'))
})
