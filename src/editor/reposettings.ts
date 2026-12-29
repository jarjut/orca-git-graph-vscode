import { BUILTIN, cleanConfig, parseRemote, type PrConfig, type RepoConfig } from '../shared/config.ts'
import { h } from './dom.ts'
import { icon } from './icons.ts'
import type { Field, Form, Values } from './menus.ts'
import { overlay } from './popup.ts'
import { state } from './state.ts'
import type { Action, ConfigView, RemoteInfo } from '../shared/protocol.ts'

export type SettingsActions = {
  form: (form: Form) => Promise<Values | null>
  load: () => Promise<ConfigView>
  save: (local: RepoConfig) => Promise<ConfigView>
  run: (action: Action) => Promise<void>
  export: () => Promise<void>
  /** Opens the screen with every setting. */
  all: () => void
  fail: (error: unknown) => void
}

const SWITCHES = [
  ['showTags', 'Show Tags'], ['showStashes', 'Show Stashes'],
  ['includeReflogs', 'Include commits mentioned by reflogs'], ['firstParent', 'Only follow the first parent']
] as const

const text = (key: string, label: string, value = '', placeholder = ''): Field => ({ key, label, type: 'text', value, placeholder })
const check = (key: string, label: string, value: boolean): Field => ({ key, label, type: 'check', value })
const onOff = (value: boolean | undefined) => (value ? 'Enabled' : 'Disabled')

/** The screen behind the gear button. */
export async function repositorySettings(actions: SettingsActions): Promise<void> {
  const body = h('div', { class: 'settings-body' })
  const root = h('div', { class: 'settings', role: 'dialog', 'aria-label': 'Repository Settings' })
  let view = await actions.load()
  const close = overlay(root)
  root.append(h('div', { class: 'settings-head' }, h('strong', {}, 'Repository Settings'), h('span', { class: 'spacer' }),
    h('button', { onclick: () => (close(), actions.all()) }, 'All Settings'),
    h('button', { class: 'icon-button', title: 'Close', 'aria-label': 'Close', onclick: () => close() }, icon('close') as unknown as Node)), body)

  /** Every button: do it, then read the repository's configuration again. */
  const then = (work: () => Promise<unknown>) => async () => {
    try {
      await work()
      view = await actions.load()
      draw()
    } catch (error) {
      actions.fail(error)
    }
  }
  const button = (label: string, work: () => Promise<unknown>) => h('button', { onclick: then(work) }, label)
  const change = (patch: Partial<RepoConfig>, remove: (keyof RepoConfig)[] = []) => {
    const local: RepoConfig = { ...view.local, ...patch }
    for (const key of remove) delete local[key]
    // Kept at once: a second change made while this one saves must build on it.
    view = { ...view, local }
    return actions.save(local)
  }

  function switches(): HTMLElement[] {
    return SWITCHES.map(([key, label]) => {
      const select = h('select', {},
        h('option', { value: '' }, `Default (${onOff(view.inherited[key])})`),
        h('option', { value: 'on' }, 'Enabled'), h('option', { value: 'off' }, 'Disabled'))
      select.value = view.local[key] === undefined ? '' : view.local[key] ? 'on' : 'off'
      select.addEventListener('change', then(() =>
        select.value ? change({ [key]: select.value === 'on' }) : change({}, [key])))
      return h('label', { class: 'setting' }, h('span', {}, label), select)
    })
  }

  const remoteForm = (title: string, action: string, remote?: RemoteInfo) => actions.form({
    title, action,
    fields: [
      text('name', 'Name', remote?.name ?? ''), text('url', 'Fetch URL', remote?.url ?? ''),
      text('pushUrl', 'Push URL', remote?.pushUrl ?? '', 'Same as fetch'),
      ...(remote ? [] : [check('fetch', 'Fetch immediately', true)])
    ]
  })

  function remotes(): HTMLElement[] {
    const rows = view.remotes.map((remote) => h('tr', {},
      h('td', {}, remote.name), h('td', { class: 'url' }, remote.url, remote.pushUrl ? h('div', {}, `push: ${remote.pushUrl}`) : null),
      h('td', {}, h('div', { class: 'buttons' },
        button('Fetch', async () => {
          const values = await actions.form({
            title: `Fetch from *${remote.name}*:`, action: 'Fetch',
            fields: [check('prune', 'Prune', state.settings.fetchRemotePrune), { ...check('pruneTags', 'Prune Tags', state.settings.fetchRemotePruneTags), needs: 'prune' }]
          })
          if (values) await actions.run({ kind: 'fetchRemote', name: remote.name, prune: !!values.prune, pruneTags: !!values.pruneTags })
        }),
        button('Edit', async () => {
          const v = await remoteForm(`Edit remote *${remote.name}*:`, 'Save', remote)
          if (v && (!v.name || !v.url)) throw new Error('A remote needs a name and a fetch URL.')
          if (v) await actions.run({ kind: 'editRemote', name: remote.name, to: String(v.name), url: String(v.url), pushUrl: String(v.pushUrl) })
        }),
        button('Delete', async () => {
          if (await actions.form({ title: `Are you sure you want to delete the remote *${remote.name}*?`, action: 'Delete' })) {
            await actions.run({ kind: 'deleteRemote', name: remote.name })
          }
        })))))
    return [
      rows.length ? h('table', {}, ...rows) : h('p', {}, 'No remotes.'),
      button('Add Remote', async () => {
        const v = await remoteForm('Add a remote:', 'Add Remote')
        if (v && (!v.name || !v.url)) throw new Error('A remote needs a name and a fetch URL.')
        if (v) await actions.run({ kind: 'addRemote', name: String(v.name), url: String(v.url), pushUrl: String(v.pushUrl), fetch: !!v.fetch })
      })
    ]
  }

  function issues(): HTMLElement[] {
    const issue = view.config.issue
    const edit = button(issue ? 'Edit' : 'Add', async () => {
      const v = await actions.form({
        title: 'Turn issue numbers in commit messages into links:', action: 'Save',
        fields: [
          text('regex', 'Issue regex', issue ? issue.regex : '', '#(\\d+)'),
          text('url', 'Issue URL', issue ? issue.url : '', 'https://host/issues/$1')
        ]
      })
      if (!v) return
      const next = cleanConfig({ issue: v }).issue
      if (!next) throw new Error('That pattern or address cannot be used. The URL must be http or https, and the regex must not match nothing or nest repeats.')
      await change({ issue: next })
    })
    // Off has to be said when the repository's file would otherwise bring it back.
    const remove = issue ? button('Remove', () => (view.file.issue ? change({ issue: false }) : change({}, ['issue']))) : null
    return [
      h('p', {}, issue ? `${issue.regex}  →  ${issue.url}` : 'Not configured.'),
      h('div', { class: 'buttons' }, edit, remove)
    ]
  }

  async function editPr(): Promise<void> {
    const pr = view.config.pr || undefined
    const providers = view.providers
    const first = await actions.form({
      title: 'Which pull request provider?', action: 'Next',
      fields: [
        { key: 'provider', label: 'Provider', type: 'select', value: pr?.provider ?? providers[0][0], options: providers.map(([n]): [string, string] => [n, n]) },
        { key: 'remote', label: 'Source remote', type: 'select', value: pr?.sourceRemote ?? view.remotes[0]?.name ?? '', options: view.remotes.map((r): [string, string] => [r.name, r.name]) }
      ]
    })
    if (!first) return
    const source = parseRemote(view.remotes.find((r) => r.name === first.remote)?.url ?? '')
    const same = pr && pr.sourceRemote === first.remote && pr.provider === first.provider ? pr : undefined
    const hosts: Record<string, string> = { github: 'https://github.com', gitlab: 'https://gitlab.com', bitbucket: 'https://bitbucket.org' }
    const root = same?.hostRootUrl ?? source?.web ?? hosts[String(first.provider)] ?? ''
    const v = await actions.form({
      title: 'Where do pull requests come from and go to?', action: 'Save',
      fields: [
        text('hostRootUrl', 'Host URL', root),
        text('sourceOwner', 'Source owner', same?.sourceOwner ?? source?.owner ?? ''),
        text('sourceRepo', 'Source repository', same?.sourceRepo ?? source?.repo ?? ''),
        text('destOwner', 'Destination owner', same?.destOwner ?? source?.owner ?? ''),
        text('destRepo', 'Destination repository', same?.destRepo ?? source?.repo ?? ''),
        text('destBranch', 'Destination branch', same?.destBranch ?? state.branch ?? 'main'),
        ...(String(first.provider) in BUILTIN ? [] : [text('destProjectId', 'Project ID', same?.destProjectId ?? '')])
      ]
    })
    if (!v) return
    const template = providers.find(([name]) => name === first.provider)![1]
    const next = cleanConfig({
      pr: { destProjectId: '', ...v, provider: first.provider, template, sourceRemote: first.remote }
    }).pr as PrConfig | undefined
    if (!next) throw new Error('Check the fields: the host must be an http or https address, names cannot contain spaces, and a provider template must start with $1/.')
    await change({ pr: next })
  }

  function pullRequests(): HTMLElement[] {
    const pr = view.config.pr
    return [
      h('p', {}, pr ? `${pr.provider}: ${pr.sourceOwner}/${pr.sourceRepo} → ${pr.destOwner}/${pr.destRepo} (${pr.destBranch}) on ${pr.hostRootUrl}` : 'Not configured.'),
      h('div', { class: 'buttons' },
        button(pr ? 'Edit' : 'Configure', editPr),
        pr ? button('Remove', () => (view.file.pr ? change({ pr: false }) : change({}, ['pr']))) : null)
    ]
  }

  function draw(): void {
    const section = (title: string, ...content: (Node | null)[]) => h('section', {}, h('h3', {}, title), ...content.filter((c): c is Node => !!c))
    body.replaceChildren(
      section('General', ...switches()),
      section('Remotes', ...remotes()),
      section('Issue Linking', ...issues()),
      section('Pull Request Creation', ...pullRequests()),
      section('Share',
        h('p', {}, view.hasFile
          ? 'This repository has a git-graph-vscode.config.json. Your choices above override it.'
          : 'Write these settings to git-graph-vscode.config.json so that others get them too.'),
        h('div', { class: 'buttons' }, button('Export Configuration', async () => {
          if (view.hasFile && !(await actions.form({ title: 'Overwrite git-graph-vscode.config.json?', action: 'Overwrite' }))) return
          await actions.export()
        }))))
  }
  draw()
}
