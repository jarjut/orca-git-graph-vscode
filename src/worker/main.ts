import { lstat, readFile, realpath, writeFile, appendFile, mkdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { plan, readRemotes, runSteps, terminalCommand, type Outcome } from './actions.ts'
import type { CommandConfig, Step } from './commands.ts'
import { writeDiffTab } from './difftab.ts'
import { assertRepoPath, fit, readDetail, readDiff, readFileAt } from './detail.ts'
import { assertHash, runGit, type GitOptions } from './git.ts'
import { fingerprint, readCommitInfo, readInitialBranches, readLog, readReach, readSignature, readRefs, readStashes, readState, readTag, readUnrelated } from './history.ts'
import { createArchives } from './archive.ts'
import { createJobs } from './jobs.ts'
import { createPrefs } from './prefs.ts'
import { createRepoConfig, readRemoteInfo } from './repoconfig.ts'
import { cleanSettings, EXTRA, SCHEMA, validSetting } from '../shared/settings.ts'
import { BUILTIN, mergeConfig, type RepoConfig } from '../shared/config.ts'
import { parsePairs } from '../editor/text.ts'
import { createReviews } from './reviews.ts'
import { inside, listRepos, matchRepo, nestedRepo, nestedRepos, ordered, sameProject, type Context } from './repos.ts'
import { packRef, UNCOMMITTED, type Action, type Repo, type Settings } from '../shared/protocol.ts'

const MARKER = 'graph.git-graph-vscode'
/** The manifest's version; Orca gives a worker no way to read its own. */
export const VERSION = '0.1.0'

export default function activate(orca: OrcaWorkerApi): void {
  // Orca refuses a reply holding `undefined`, so every handler is registered through this.
  const handle = ((name: string, handler: (input: any, context: any) => unknown) =>
    orca.panels.handle(name, async (input, context) =>
      JSON.parse(JSON.stringify((await handler(input, context)) ?? null))
    )) as typeof orca.panels.handle

  const extra = async () => ((await orca.storage.get('extra-settings')) ?? {}) as Record<string, unknown>
  const settings = async (): Promise<Settings> => {
    const answer = (await orca.host.call('settings.get')) as { settings?: Partial<Settings> }
    const stored = await extra()
    return cleanSettings({ ...answer.settings, ...Object.fromEntries(EXTRA.map((key) => [key, stored[key]])) })
  }
  const repos = async (): Promise<Repo[]> => listRepos((await orca.host.call('workspace.list')).workspaces)
  const focused = async (): Promise<Context> => (await orca.host.call('workspace.readContext')) as Context

  type Added = { path: string; projectId: string | null }
  const added = async () => ((await orca.storage.get('added-repos')) ?? []) as Added[]
  /** The closest workspace a path lies in, or is. */
  const workspaceOf = async (path: string) => {
    const list = (await repos()).sort((a, b) => b.path.length - a.path.length)
    const own = list.find((repo) => repo.path === path)
    if (own) return own
    for (const repo of list) if (await inside(repo.path, path)) return repo
    return undefined
  }
  /** The project a repository is listed under: its workspace's, else the one it was added to. */
  const projectOf = async (path: string) =>
    (await workspaceOf(path))?.projectId ?? (await added()).find((item) => item.path === path)?.projectId ?? null
  /** One read-change-write at a time, or the later of two would drop the earlier. */
  let queue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work)
    queue = next.catch(() => {})
    return next
  }

  /** What the dropdown offers when `current` is on show: one project's repositories, or everything. */
  const offered = async (current: string | null, config: Settings): Promise<Repo[]> => {
    const list = await repos()
    const project = current ? await projectOf(current) : null
    // A workspace of the project on show, also when what is on show was added from outside.
    const home = list.find((repo) => repo.path === current)?.path ?? list.find((repo) => project && repo.projectId === project)?.path ?? null
    const workspaces = sameProject(list, home)
    const nested = home ? await nestedRepos(workspaces, config.repoSearchDepth, { gitPath: config.gitPath }) : []
    const own = (await added())
      .filter((item) => !project || item.projectId === project || item.path === current)
      .map((item): Repo => ({
        id: item.path, name: basename(item.path), path: item.path, branch: null, project: null, projectId: item.projectId, kind: 'added'
      }))
    const listed = new Set([...workspaces, ...nested].map((repo) => repo.path))
    return ordered([...workspaces, ...nested, ...own.filter((repo) => !listed.has(repo.path))], config.repoOrder)
  }
  /** Workspaces, work trees inside them, and paths the person added. Nothing else. */
  const allowed = async (path: string): Promise<boolean> => {
    if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) return false
    const list = await repos()
    if (list.some((repo) => repo.path === path)) return true
    if ((await added()).some((repo) => repo.path === path)) return true
    for (const repo of list) if (path.startsWith(repo.path + sep) && (await nestedRepo(repo.path, path))) return true
    return false
  }

  /** The frame names a repository by path; only the paths above are accepted. */
  const open = async (path: string, signal?: AbortSignal) => {
    if (!(await allowed(path))) throw new Error(`${path} is not a repository of an Orca workspace`)
    const config = await settings()
    const git: GitOptions = { gitPath: config.gitPath, signal }
    return { config, git }
  }

  const commandConfig = (config: Settings, action: Action): CommandConfig => ({
    signCommits: config.signCommits,
    signTags: config.signTags,
    squashMessage: action.kind === 'pull' ? config.pullSquashMessageFormat : config.mergeSquashMessageFormat,
    fetchAndPrune: config.fetchAndPrune,
    fetchAndPruneTags: config.fetchAndPruneTags
  })
  const jobs = createJobs()
  const prefs = createPrefs(orca.storage)
  const repoConfig = createRepoConfig(orca.storage)
  const archives = createArchives()
  /** What applies to a repository: the person's choices, over its committed file, over the settings. */
  const effective = async (repo: string, config: Settings) => {
    const defaults: RepoConfig = {
      showTags: config.showTags, showStashes: config.showStashes,
      includeReflogs: config.includeReflogs, firstParent: config.onlyFollowFirstParent
    }
    const [local, file] = await Promise.all([repoConfig.local(repo), repoConfig.file(repo)])
    const inherited = mergeConfig(defaults, file.config)
    return { local, file: file.config, hasFile: file.exists, inherited, config: mergeConfig(inherited, local) }
  }
  const configView = async (repo: string, config: Settings, git: GitOptions) => ({
    ...(await effective(repo, config)),
    remotes: await readRemoteInfo(repo, git),
    providers: [...Object.entries(BUILTIN), ...parsePairs(config.customPrProviders)]
  })
  /** A repository never touched shows the columns the settings ask for. */
  const prefsFor = async (repo: string, config: Settings) =>
    (await prefs.get(repo)) ?? {
      widths: {},
      hidden: (['date', 'author', 'commit'] as const).filter(
        (column) => !config[column === 'date' ? 'showDateColumn' : column === 'author' ? 'showAuthorColumn' : 'showCommitColumn']
      ),
      order: null
    }
  /** Per repository: the steps a failed action did not finish. */
  const unfinished = new Map<string, Step[]>()

  /** Keeps the plugin's own files out of `git status`, without touching a tracked .gitignore. */
  const exclude = async (workspace: string, pattern: string) => {
    const { gitPath } = await settings()
    const relative = (await runGit(workspace, ['rev-parse', '--git-path', 'info/exclude'], { gitPath })).trim()
    const file = resolve(workspace, relative)
    const linked = (await lstat(file).catch(() => null))?.isSymbolicLink()
    const current = linked ? '' : await readFile(file, 'utf8').catch(() => '')
    if (!linked && !current.split('\n').includes(pattern)) {
      await mkdir(dirname(file), { recursive: true })
      await appendFile(file, `${current && !current.endsWith('\n') ? '\n' : ''}${pattern}\n`)
    }
  }

  /** `before` runs once the repository is known, ahead of the tab loading. */
  const openTab = async (before?: (repo: string) => Promise<unknown>): Promise<{ opened: boolean }> => {
    const list = await repos()
    const path = matchRepo(await focused(), list)
    const repo = list.find((item) => item.path === path)
    if (!repo) throw new Error('Cannot tell which repository is focused. Use the + menu: Git Graph.')
    const file = join(repo.path, MARKER)
    const content = JSON.stringify({ 'git-graph-vscode': 1, repo: repo.path }) + '\n'
    const info = await lstat(file).catch(() => null)
    const ours = info?.isFile() && (await readFile(file, 'utf8')).startsWith('{"git-graph-vscode":1,')
    if (info && !ours) throw new Error(`${MARKER} exists and was not written by orca-git-graph-vscode; not touching it`)
    await writeFile(file, content, { flag: info ? 'w' : 'wx' })

    await exclude(repo.path, `/${MARKER}`)
    await before?.(repo.path)
    await orca.host.call('editor.open', { workspaceId: repo.id, path: MARKER })
    return { opened: true }
  }

  orca.commands.register('git-graph-vscode.open', async () => {
    await openTab()
    return 'Git Graph opened'
  })
  handle('tab.open', async () => openTab())

  /** A command that needs the tab: leave word for it, open it, and tell one already open. */
  const viaTab = (name: string) => async () => {
    await openTab((repo) => orca.storage.set('intent', { name, repo, at: Date.now() }))
    orca.panels.post?.('intent', { name })
    return 'Continue in the Git Graph tab.'
  }
  for (const name of ['fetch', 'addRepo', 'removeRepo', 'resumeReview', 'endReview']) {
    orca.commands.register(`git-graph-vscode.${name}`, viaTab(name))
  }
  handle('intent.take', ({ repo }) => inTurn(async () => {
    const intent = (await orca.storage.get('intent')) as { name: string; repo: string; at: number } | null
    if (!intent || intent.repo !== repo || Date.now() - intent.at > 60_000) return { name: null }
    await orca.storage.delete('intent')
    return { name: intent.name }
  }))
  orca.commands.register('git-graph-vscode.endAllReviews', async () => {
    const list = await repos()
    const focus = matchRepo(await focused(), list)
    for (const repo of await offered(focus, await settings())) await reviews.endAll(repo.path)
    return 'Ended all Code Reviews.'
  })
  orca.commands.register('git-graph-vscode.version', async () => {
    const { gitPath } = await settings()
    const git = await runGit(process.cwd(), ['--version'], { gitPath }).catch((error) => error.message)
    return `orca-git-graph-vscode ${VERSION}, ${git.trim()}`
  })

  /** Orca keeps a worker with a status bar item running, so this holds until it restarts. */
  const showStatusItem = async () => {
    const { showStatusBarItem } = await settings()
    await orca.host.call('statusBar.update', { id: 'open', visible: showStatusBarItem })
  }
  // Desktop only, and nothing depends on it.
  void showStatusItem().catch(() => {})

  handle('repos.list', async (input) => {
    const config = await settings()
    const marked = input.marker && (await allowed(input.marker)) ? input.marker : null
    const current = marked ?? matchRepo(input.context, await repos())
    return { repos: await offered(current, config), current, settings: config }
  })

  handle('repos.add', async ({ path, current }) => {
    const { gitPath } = await settings()
    // `..` behind a link would check one folder and remember another.
    if (!isAbsolute(path) || resolve(path) !== path) throw new Error('Give the full path of the repository, without . or ..')
    const top = (await runGit(path, ['rev-parse', '--show-toplevel'], { gitPath }).catch(() => '')).trim()
    const real = await realpath(path).catch(() => '')
    if (!top || top !== real) throw new Error(`${path} is not a Git repository.`)
    const projectId = current ? await projectOf(current) : null
    await inTurn(async () => orca.storage.set('added-repos', [...(await added()).filter((repo) => repo.path !== path), { path, projectId }]))
    return { ok: true as const }
  })

  handle('repos.remove', async ({ path }) => {
    await inTurn(async () => orca.storage.set('added-repos', (await added()).filter((repo) => repo.path !== path)))
    return { ok: true as const }
  })

  handle('view.load', async (input, { signal }) => {
    const { repo, offset, limit, branches, showRemotes } = input
    const { config, git } = await open(repo, signal)
    const { config: own } = await effective(repo, config)
    // Needed for every page: the log must walk the same commits each time.
    const stashes = own.showStashes ? await readStashes(repo, git) : []
    const [log, refs, state, remotes] = await Promise.all([
      readLog(
        repo,
        {
          offset, limit, branches, showRemotes,
          extra: [...new Set(stashes.map((stash) => stash.base))],
          order: (await prefs.get(repo))?.order ?? config.order,
          showTags: own.showTags!,
          firstParent: own.firstParent!,
          reflogs: own.includeReflogs,
          tagCommits: config.showTagOnlyCommits,
          useMailmap: config.useMailmap
        },
        git
      ),
      readRefs(repo, git, config.showRemoteHeads),
      readState(repo, { untracked: config.showUntrackedFiles }, git),
      readRemotes(repo, git)
    ])
    // Local branches first, then remotes and tags, so a cut drops the least important.
    const shown = offset
      ? []
      : ['head', 'remote', 'tag'].flatMap((kind) =>
          (kind === 'tag' && !own.showTags) || (kind === 'remote' && !showRemotes) ? [] : refs.filter((ref) => ref.kind === kind)
        )
    const packed = fit(shown.map(packRef), 450_000)
    const commits = fit(log.commits, 450_000)
    return {
      commits,
      more: log.more || commits.length < log.commits.length,
      refs: packed,
      remotes,
      refsTruncated: packed.length < shown.length,
      state: config.showUncommittedChanges ? state : { ...state, changes: 0 },
      stashes: offset ? [] : stashes,
      config: offset ? {} : own,
      unrelated: config.muteNonAncestors ? await readUnrelated(repo, commits.map((row) => row[0]), git) : []
    }
  })

  handle('commit.detail', async (input, { signal }) => {
    const { git } = await open(input.repo, signal)
    return readDetail(input.repo, input.hash, git, { base: input.base, stash: input.stash })
  })

  handle('commit.diff', async (input, { signal }) => {
    const { config, git } = await open(input.repo, signal)
    return readDiff(input.repo, input, { ...git, encoding: config.fileEncoding })
  })

  const reviews = createReviews(orca.storage)

  handle('file.show', async (input, { signal }) => {
    const { config, git } = await open(input.repo, signal)
    return readFileAt(input.repo, input, { ...git, encoding: config.fileEncoding })
  })

  handle('file.open', async ({ repo, path }) => {
    await open(repo)
    const target = await realpath(join(repo, assertRepoPath(path))).catch(() => null)
    if (!target) throw new Error(`${path} is not in the working tree.`)
    if (!target.startsWith((await realpath(repo)) + sep)) throw new Error(`${path} points outside the repository.`)
    const workspace = await workspaceOf(repo)
    if (!workspace) throw new Error(`${repo} is not inside a workspace, so Orca cannot open its files.`)
    await orca.host.call('editor.open', { workspaceId: workspace.id, path: relative(workspace.path, join(repo, path)) })
    return { opened: true as const }
  })

  handle('diff.open', async ({ target, reviewKey }) => {
    const { repo, kind, hash, base, path, oldPath, openable } = target
    await open(repo)
    // Rebuilt field by field: the same change must always give the same file, so its tab is reused.
    const wanted = {
      repo,
      kind: kind === 'file' ? 'file' as const : 'diff' as const,
      hash: hash === UNCOMMITTED ? hash : assertHash(hash),
      ...(base === undefined ? {} : { base: assertHash(base) }),
      path: assertRepoPath(path),
      ...(oldPath === undefined ? {} : { oldPath: assertRepoPath(oldPath) }),
      openable: openable === true
    }
    // The tab belongs beside the graph, in the workspace in front, whichever repository it shows.
    const list = await repos()
    const front = matchRepo(await focused(), list)
    const workspace = list.find((item) => item.path === front) ?? (await workspaceOf(repo))
    if (!workspace) throw new Error('Cannot tell which workspace to open the diff in.')
    const file = await writeDiffTab(workspace.path, wanted)
    // A folder workspace has nothing to exclude it from.
    await exclude(workspace.path, '/.git-graph-vscode/').catch(() => {})
    await orca.host.call('editor.open', { workspaceId: workspace.id, path: file })
    if (reviewKey !== undefined) await reviews.seen(reviewKey, wanted.path)
    return { opened: true as const }
  })

  handle('scm.open', async () => {
    // Orca only offers a toggle, so an open view closes.
    await orca.host.call('commands.run', { action: 'sidebar.sourceControl.toggle' })
    return { ran: true as const }
  })

  handle('review.list', async ({ repo }) => {
    await open(repo)
    return reviews.list(repo)
  })

  handle('review.start', async ({ repo, hash, base, stash }, { signal }) => {
    const { git } = await open(repo, signal)
    // The files are read here, not taken from the frame.
    const { files } = await readDetail(repo, hash, git, { base, stash })
    return reviews.start(repo, hash, base ?? null, files.map((file) => file.path))
  })

  handle('review.seen', async ({ repo, key, path }) => {
    await open(repo)
    await reviews.seen(key, path)
    return { ok: true as const }
  })

  handle('review.end', async ({ repo, key }) => {
    await open(repo)
    await (key === undefined ? reviews.endAll(repo) : reviews.end(key))
    return { ok: true as const }
  })

  handle('commit.reach', async (input, { signal }) => {
    const { git } = await open(input.repo, signal)
    return readReach(input.repo, input.hash, git)
  })

  handle('prefs.get', async ({ repo }) => {
    const { config } = await open(repo)
    return prefsFor(repo, config)
  })

  handle('prefs.set', async ({ repo, prefs: wanted }) => {
    await open(repo)
    return prefs.set(repo, wanted)
  })

  handle('config.get', async ({ repo }) => {
    const { config, git } = await open(repo)
    return configView(repo, config, git)
  })

  handle('config.set', async ({ repo, local }) => {
    const { config, git } = await open(repo)
    await repoConfig.setLocal(repo, local)
    return configView(repo, config, git)
  })

  handle('config.export', async ({ repo }) => {
    const { config } = await open(repo)
    return { path: await repoConfig.export(repo, (await effective(repo, config)).config) }
  })

  handle('archive.create', async ({ repo, ref, format }, { signal }) => {
    const { git } = await open(repo, signal)
    return archives.create(repo, ref, format, git)
  })

  handle('archive.chunk', async ({ id, offset }) => archives.chunk(id, offset))

  handle('settings.all', async () => settings())

  handle('settings.put', async ({ key, value }) => {
    if (key !== 'hiddenMenuItems' && !SCHEMA.some((entry) => entry.key === key)) throw new Error(`Unknown setting: ${key}`)
    if (!validSetting(key, value)) throw new Error(`Invalid value for ${key}`)
    if ((EXTRA as readonly string[]).includes(key)) {
      await inTurn(async () => orca.storage.set('extra-settings', { ...(await extra()), [key]: value } as Record<string, string>))
    }
    // Settings the manifest declares stay in Orca, so its own screen agrees with ours.
    else await orca.settings.set(key, value as string)
    if (key === 'showStatusBarItem') await showStatusItem().catch(() => {})
    return settings()
  })

  handle('view.initial', async ({ repo }) => {
    const { config, git } = await open(repo)
    return { branches: await readInitialBranches(repo, config.branchesOnLoad, config.showCheckedOutBranchOnLoad, git) }
  })

  handle('repo.fingerprint', async ({ repo }, { signal }) => {
    const { config, git } = await open(repo, signal)
    return { value: await fingerprint(repo, { changes: config.showUncommittedChanges, untracked: config.showUntrackedFiles }, git) }
  })

  handle('commit.signature', async (input, { signal }) => {
    const { git } = await open(input.repo, signal)
    return readSignature(input.repo, input.hash, git)
  })

  handle('commit.info', async (input, { signal }) => {
    const { git } = await open(input.repo, signal)
    return readCommitInfo(input.repo, input.hash, git)
  })

  handle('tag.detail', async (input, { signal }) => {
    const { git } = await open(input.repo, signal)
    return readTag(input.repo, input.name, git)
  })

  handle('action.start', async ({ repo, action }) => {
    // No signal: killing git half way leaves the working tree half switched.
    const { config, git } = await open(repo)
    // Run here it would find no editor and quietly become a plain rebase.
    if (action.kind === 'rebase' && action.interactive) throw new Error('An interactive rebase runs in a terminal.')
    const id = jobs.start(repo, async (): Promise<Outcome> => {
      unfinished.delete(repo)
      const outcome = await runSteps(repo, await plan(repo, action, commandConfig(config, action), git), git)
      if (outcome.authFailed) unfinished.set(repo, outcome.rest!)
      return outcome
    })
    return { id }
  })

  handle('action.wait', async ({ id }, { signal }) => {
    const outcome = await jobs.wait(id, signal)
    if (!outcome) return { done: false as const }
    return { done: true as const, error: outcome.error, terminal: outcome.authFailed }
  })

  handle('action.current', async ({ repo }) => ({ id: jobs.current(repo) }))

  handle('action.terminal', async ({ repo, action }) => {
    const { config, git } = await open(repo)
    let list = unfinished.get(repo)
    if (action) {
      if (action.kind !== 'rebase' || !action.interactive) throw new Error('Only an interactive rebase starts in a terminal.')
      list = await plan(repo, action, commandConfig(config, action), git)
    }
    if (!list) throw new Error('There is nothing left to run.')
    const workspace = await workspaceOf(repo)
    if (!workspace) throw new Error(`${repo} is not inside a workspace, so there is no terminal for it.`)
    // The terminal starts at the workspace; `-C` takes git to a repository inside it.
    const command = terminalCommand(config.gitPath,
      workspace.path === repo ? list : list.map((step) => ({ ...step, args: ['-C', repo, ...step.args] })))
    const { terminalId } = (await orca.host.call('terminal.create', {
      workspaceId: workspace.id, title: 'git', command
    })) as { terminalId: string }
    if (!action) unfinished.delete(repo)
    // Bringing it forward is a courtesy; the command is already running.
    await orca.host.call('terminal.focus', { terminalId }).catch(() => {})
    return { opened: true as const }
  })
}
