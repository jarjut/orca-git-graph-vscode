import { assert, test } from 'orca/testing'
import { BUILTIN, cleanConfig, mergeConfig, parseRemote, prUrl, type PrConfig } from '../src/shared/config.ts'
import { linkify } from '../src/editor/text.ts'
import { isJson } from './orca-json.ts'

const pr: PrConfig = {
  provider: 'github', template: BUILTIN.github, hostRootUrl: 'https://github.com/', sourceRemote: 'origin',
  sourceOwner: 'me', sourceRepo: 'app', destOwner: 'team', destRepo: 'app', destProjectId: '', destBranch: 'main'
}

test('a config keeps only what is known, safe and well formed', () => {
  const hostile = {
    showTags: false, showStashes: 'yes', includeReflogs: true, gitPath: '/tmp/evil', extra: {},
    issue: { regex: '#(\\d+)', url: 'https://t.example/$1', exec: 'x' },
    pr: { ...pr, template: 'javascript:alert($1)' }
  }
  assert.deepEqual(cleanConfig(hostile), {
    showTags: false, includeReflogs: true, issue: { regex: '#(\\d+)', url: 'https://t.example/$1' }
  })
  for (const issue of [
    { regex: '(a+)+', url: 'https://x.example/$1' }, { regex: '(', url: 'https://x.example' }, { regex: 'x*', url: 'https://x.example' },
    { regex: '#1', url: 'file:///etc/passwd' }, { regex: '#1', url: 'javascript:1' }, { regex: 'a'.repeat(300), url: 'https://x.example' }
  ]) assert.deepEqual(cleanConfig({ issue }), {})
  assert.deepEqual(cleanConfig({ issue: false, pr: false }), { issue: false, pr: false })
  assert.deepEqual(cleanConfig({ pr: { ...pr, hostRootUrl: 'ssh://x' } }), {})
  for (const junk of [null, 1, 'x', []]) assert.deepEqual(cleanConfig(junk), {})
  assert.equal(isJson(cleanConfig(hostile)), true)
})

test('later layers win, key by key', () => {
  assert.deepEqual(mergeConfig({ showTags: true, showStashes: true, pr }, { showTags: false }, { pr: false }),
    { showTags: false, showStashes: true, pr: false })
})

test('a remote url gives the host, owner and repository', () => {
  const want = { web: 'https://bitbucket.org', owner: 'team', repo: 'app' }
  for (const url of ['git@bitbucket.org:team/app.git', 'git@ssh.bitbucket.org:team/app.git', 'https://me@bitbucket.org/team/app.git', 'ssh://git@bitbucket.org:22/team/app']) {
    assert.deepEqual(parseRemote(url), want, url)
  }
  assert.deepEqual(parseRemote('https://gitlab.example/group/sub/app.git'), { web: 'https://gitlab.example', owner: 'group/sub', repo: 'app' })
  for (const url of ['/local/path', '../x', '']) assert.equal(parseRemote(url), null)
})

test('pull request urls fill the built-in templates, keeping odd branch names whole', () => {
  assert.equal(prUrl(pr, 'feature/x'), 'https://github.com/team/app/compare/main...me:feature/x')
  assert.equal(prUrl(pr, 'a#b&c?d'), 'https://github.com/team/app/compare/main...me:a%23b%26c%3Fd')
  assert.equal(prUrl({ ...pr, template: BUILTIN.bitbucket, hostRootUrl: 'https://bitbucket.org' }, 'f'),
    'https://bitbucket.org/me/app/pull-requests/new?source=me/app::f&dest=team/app::main')
  assert.equal(prUrl({ ...pr, template: BUILTIN.gitlab, hostRootUrl: 'https://gitlab.com' }, 'f'),
    'https://gitlab.com/me/app/-/merge_requests/new?merge_request[source_branch]=f&merge_request[target_branch]=main')
  assert.equal(prUrl({ ...pr, template: '$4' }, 'f'), null)
})

test('links are found in text, not in code, and only to the web', () => {
  const options = { issue: { regex: 'APP-(\\d+)', url: 'https://t.example/i/$1' }, commit: (h: string) => (h === 'abc1234' ? 'abc1234ffff' : null) }
  assert.deepEqual(linkify([{ text: 'see https://x.example/a). APP-12 in abc1234 and deadbee', bold: true }], options), [
    { text: 'see ', bold: true },
    { text: 'https://x.example/a', bold: true, url: 'https://x.example/a' },
    { text: '). ', bold: true },
    { text: 'APP-12', bold: true, url: 'https://t.example/i/12' },
    { text: ' in ', bold: true },
    { text: 'abc1234', bold: true, commit: 'abc1234ffff' },
    { text: ' and deadbee', bold: true }
  ])
  const code = [{ text: 'https://x.example APP-1', code: true }]
  assert.deepEqual(linkify(code, options), code)
  assert.deepEqual(linkify([{ text: 'javascript:alert(1) file:///x' }], { issue: false, commit: () => null }), [{ text: 'javascript:alert(1) file:///x' }])
})

test('a committed pattern cannot be one that may take seconds on a line', () => {
  const issue = (regex: string) => cleanConfig({ issue: { regex, url: 'https://t.example/$1' } }).issue
  for (const bad of ['(a|a)+$', '((a+))+$', '(\\w|\\d)+#', '.*.*.*x', '(a)\\1+', '(?:ab){2,}']) assert.equal(issue(bad), undefined, bad)
  for (const good of ['#(\\d+)', '([A-Z]+)-(\\d+)', '(?:GH-)?#(\\d+)', 'APP\\((\\d+)\\)']) assert.ok(issue(good), good)
})

test('an odd character in a match never breaks the text', () => {
  const issue = { regex: '(.)', url: 'https://x.example/$1' }
  const spans = linkify([{ text: 'a 🚀' }], { issue, commit: () => null })
  assert.equal(spans.map((s) => s.text).join(''), 'a 🚀')
})

test('a pull request template goes only to the host that is shown', () => {
  for (const template of ['$1.evil.example/$4', '$1@evil.example/$4', 'https://evil.example/$4']) {
    assert.deepEqual(cleanConfig({ pr: { ...pr, template } }), {}, template)
  }
  assert.deepEqual(cleanConfig({ pr: { ...pr, hostRootUrl: 'https://github.com@evil.example' } }), {})
  assert.equal(parseRemote('http://git.local:3000/team/app.git')?.web, 'http://git.local:3000')
})
