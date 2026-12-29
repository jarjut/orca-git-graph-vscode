import { assert, test } from 'orca/testing'
import { findCommits, matcher } from '../src/editor/find.ts'
import { inline, parsePairs, plain } from '../src/editor/text.ts'
import { EMOJI } from '../src/editor/emoji.ts'
import type { CommitRow } from '../src/shared/protocol.ts'

const on = { markdown: true, emoji: EMOJI }

test('pairs come from a one-line setting', () => {
  assert.deepEqual(parsePairs('Features=heads/feature/*; Releases = remotes/origin/r* ;; broken; =x; y='), [
    ['Features', 'heads/feature/*'], ['Releases', 'remotes/origin/r*']
  ])
  assert.deepEqual(parsePairs(''), [])
})

test('shortcodes become emoji, except inside code and when unknown', () => {
  assert.equal(plain(inline(':sparkles: add :not_a_code: `:bug:`', on)), '✨ add :not_a_code: :bug:')
  assert.equal(plain(inline(':me:', { markdown: true, emoji: new Map([...EMOJI, ['me', '🙂']]) })), '🙂')
  assert.equal(EMOJI.get('art'), '🎨')
})

test('inline markdown is marked, and anything unmatched stays as written', () => {
  assert.deepEqual(inline('a **b** *c* ***d*** `e*f*` __g__ _h_', on), [
    { text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', italic: true }, { text: ' ' },
    { text: 'd', bold: true, italic: true }, { text: ' ' }, { text: 'e*f*', code: true }, { text: ' ' },
    { text: 'g', bold: true }, { text: ' ' }, { text: 'h', italic: true }
  ])
  for (const raw of ['2 * 3 * 4', 'a*', '`open', '**', 'snake_case_name', '<b>x</b>']) assert.equal(plain(inline(raw, on)), raw)
  assert.equal(plain(inline('**b**', { markdown: false, emoji: EMOJI })), '**b**')
})

const row = (hash: string, subject: string, author: string): CommitRow => [hash, '', author, '', 100, 200, subject]
const rows = [row('aaaa1111', 'Fix the Login form', 'Ayu'), row('bbbb2222', 'add tests', 'Budi')]
const labels = (hash: string) => (hash === 'bbbb2222' ? ['release/1.0', 'v1'] : [])
const search = (query: string, options = {}) => {
  const re = matcher(query, { caseSensitive: false, regex: false, ...options })
  return re instanceof RegExp ? findCommits(rows, labels, re, () => '29 Dec 2026') : re
}

test('find looks at message, author, date, hash and branch or tag names', () => {
  assert.deepEqual(search('login'), [0])
  assert.deepEqual(search('login', { caseSensitive: true }), [])
  assert.deepEqual(search('budi'), [1])
  assert.deepEqual(search('29 Dec'), [0, 1])
  assert.deepEqual(search('bbbb22'), [1])
  assert.deepEqual(search('release/'), [1])
  assert.deepEqual(search('v1'), [1])
  assert.deepEqual(search('.', {}), [1])
  assert.deepEqual(search('t.sts', { regex: true }), [1])
})

test('a bad or empty pattern is answered, not run', () => {
  assert.equal(search(''), null)
  assert.equal(search('(', { regex: true }), 'invalid')
  assert.equal(search('x*', { regex: true }), 'invalid')
  assert.equal(search('^', { regex: true }), 'invalid')
  assert.deepEqual(search('(', { regex: false }), [])
})

test('patterns that would hang the tab, or match nothingness, are refused', () => {
  for (const bad of ['(a+)+$', '(a*)*', '([a-z]+\\s?)+$', '(\\d{2,})+', '\\b', '(?=f)', 'a*(?=b)']) {
    assert.equal(search(bad, { regex: true }), 'invalid', bad)
  }
  for (const good of ['(add|fix)+', '(ab)+', 'a+b*', 'log(in)?']) assert.equal(Array.isArray(search(good, { regex: true })), true, good)
})

test('a search that takes too long stops and says so', () => {
  let clock = 0
  const slow = findCommits(rows, labels, /x/g, () => '', () => (clock += 600))
  assert.equal(slow, null)
})

test('code keeps its shortcodes inside emphasis too', () => {
  assert.deepEqual(inline('**fix `:bug:` now** :bug:', on), [
    { text: 'fix ', bold: true }, { text: ':bug:', bold: true, code: true }, { text: ' now', bold: true }, { text: ' 🐛' }
  ])
})
