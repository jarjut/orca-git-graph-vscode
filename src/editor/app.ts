import { columnTemplate, dragging, headerCells, type HeaderActions } from './columns.ts'
import { h } from './dom.ts'
import { findCommits, matcher } from './find.ts'
import { findWidget } from './findwidget.ts'
import { claim, neighbour, type Command, type Move } from './keys.ts'
import { setLinkActions } from './links.ts'
import { repositorySettings } from './reposettings.ts'
import { allSettings } from './settingsscreen.ts'
import { createWatcher } from './watch.ts'
import { highlight, rich, shown } from './rich.ts'
import { parsePairs } from './text.ts'
import { forgetReach, hideTooltip } from './tooltip.ts'
import { formatDate } from './format.ts'
import { badge, detailView } from './detail.ts'
import { writeClipboard } from './clipboard.ts'
import { commitMenu, refMenu, stashMenu, uncommittedMenu, type Item, type Ui } from './menus.ts'
import { icon } from './icons.ts'
import { arrows, closeTop, details, form, layered, menu, overlay, progress, show as showText, toast } from './popup.ts'
import { remember, repoLabel, state } from './state.ts'
import { DETAIL, graph, ROW, rowElement, spanLines, type Actions, type Graph } from './table.ts'
import { unpackRef, UNCOMMITTED, type Action, type ArchiveRef, type DiffTarget, type Signature, type Detail, type FileChange, type RefInfo, type Review, type ViewData } from '../shared/protocol.ts'

const toolbar = h('div', { class: 'toolbar' })
const banner = h('div', { class: 'banner', hidden: true, title: 'Click to dismiss', onclick: () => (banner.hidden = true) })
const head = h('div', { class: 'head' })
const box = h('div', { class: 'spacer-box' })
const glyph = (name: Parameters<typeof icon>[0]) => icon(name) as unknown as Node
const spinner = (text: string) => h('div', { class: 'status' }, glyph('refresh'), text)
const loading = spinner('Loading ...')
loading.hidden = true
const more = h('button', { class: 'more', onclick: () => loadMore() }, 'Load More Commits')
const scroller = h('div', { class: 'scroll' }, loading, box, more)

let view: Graph = { data: [], lanes: [], links: [], width: 64 }
let detail: Detail | null = null
/** The signature of the commit on show, once checked. */
let signature: { hash: string; value: Signature } | null = null
/** Which commit, or pair, `detail` and `panel` belong to. */
let shownKey = ''
let panel: HTMLElement | null = null
let busy = false
/** A git action of this tab's repository is running in the worker. */
let acting = ''
/** Jobs already being waited for, so a change of view cannot report one twice. */
const following = new Set<string>()
/** Answers for a repository or filter the person has since left are dropped. */
let generation = 0

export function fail(error: unknown): void {
  banner.textContent = error instanceof Error ? error.message : String(error)
  banner.hidden = false
}

const page = async (offset: number, limit: number): Promise<ViewData> =>
  (await orca.plugin.request('view.load', {
    repo: state.repo!, offset, limit, branches: state.branches, showRemotes: state.showRemotes
  })) as ViewData

/** The reload nobody asked for, while it runs: what the person asks for meanwhile waits for it. */
let reading: Promise<boolean> | null = null
/** Counts the repositories and filters the person has moved between. A reload does not count. */
let moves = 0

/** Where row `index` begins, with the panel's gap above the rows under it. */
const rowTop = (index: number, open = openRow()) => index * ROW + (open >= 0 && index > open ? DETAIL : 0)

const watcher = createWatcher({
  check: async () => (state.repo ? (await orca.plugin.request('repo.fingerprint', { repo: state.repo })).value : ''),
  changed: () => (reading = refresh(true).finally(() => (reading = null))),
  paused: () =>
    !state.settings.autoRefresh || !state.repo || state.initialise || busy || !!acting || layered() || dragging() ||
    // A details request in flight would be thrown away by a reload.
    !!panel?.classList.contains('loading') || document.hidden ||
    // An open dropdown is a layer this page cannot see, and redrawing the toolbar would close it.
    document.activeElement?.tagName === 'SELECT',
  now: () => performance.now(),
  schedule: (run, wait) => void setTimeout(run, wait)
})

/** The first row in sight and how far into it the list is scrolled, to stay there when rows are added above. */
function place(): { hash: string; off: number } | null {
  if (!scroller.scrollTop) return null
  const open = openRow()
  let index = view.data.length - 1
  while (index > 0 && rowTop(index, open) > scroller.scrollTop) index--
  return view.data[index] ? { hash: view.data[index][0], off: scroller.scrollTop - rowTop(index, open) } : null
}

function restorePlace(was: { hash: string; off: number }): void {
  const index = view.data.findIndex((row) => row[0] === was.hash)
  if (index < 0) return
  scroller.scrollTop = rowTop(index) + was.off
  drawRows()
}

/**
 * Reads again as many commits as are on screen. `quiet` is the reload nobody asked for: it shows no
 * progress, leaves any message and the person's place alone, and gives up without a word on failure.
 */
export async function refresh(quiet = false): Promise<boolean> {
  if (!state.repo) return draw(), true
  const mine = ++generation
  busy = true
  if (!quiet) {
    watcher.rebase()
    loading.hidden = state.commits.length > 0
    drawToolbar()
  }
  try {
    forgetReach()
    if (state.prefsFor !== state.repo) {
      const prefs = await orca.plugin.request('prefs.get', { repo: state.repo })
      if (mine !== generation) return false
      state.prefs = prefs
      state.prefsFor = state.repo
    }
    let toHead = false
    if (state.initialise) {
      const { branches } = await orca.plugin.request('view.initial', { repo: state.repo })
      if (mine !== generation) return false
      state.initialise = false
      if (branches) state.branches = branches
      toHead = state.settings.scrollToHeadOnLoad
    }
    const want = Math.max(state.settings.initialLoad, state.commits.length, state.count)
    const first = await page(0, Math.min(want, 1000))
    let data = first
    const commits = data.commits
    const unrelated = [...data.unrelated]
    while (data.more && data.commits.length && commits.length < want) {
      data = await page(commits.length, Math.min(want - commits.length, 1000))
      commits.push(...data.commits)
      unrelated.push(...data.unrelated)
    }
    if (mine !== generation) return false
    if (!quiet) banner.hidden = true
    const was = quiet ? place() : null
    // Branches that no longer exist leave the filter with them.
    if (state.branches) {
      const known = new Set(first.refs.map(unpackRef).map((ref) => `refs/${ref.kind === 'head' ? 'heads' : 'remotes'}/${ref.name}`))
      const left = state.branches.filter((name) => name.startsWith('glob:') || known.has(name))
      state.branches = left.length ? left : null
    }
    Object.assign(state, { commits, more: data.more, refs: first.refs.map(unpackRef), remotes: first.remotes, stashes: first.stashes, unrelated: new Set(unrelated), repoConfig: first.config, count: 0, head: data.state.head, branch: data.state.branch, changes: data.state.changes })
    draw()
    if (was) restorePlace(was)
    const head = view.data.findIndex((row) => row[0] === state.head)
    if (toHead && head >= 0) reveal(head)
    await loadReviews()
    if (first.refsTruncated && !quiet) fail(new Error('This repository has too many refs; some labels are not shown.'))
    const listed = (hash: string | null) => !hash || view.data.some((row) => row[0] === hash)
    if (state.expanded && quiet && (!listed(state.expanded) || !listed(state.compare))) {
      // Amended, rebased or cleaned away: there is no row left for the panel to hang from.
      collapse()
    } else if (state.expanded) {
      // A commit never changes, so its open details stay as they are; the working tree's are read again.
      const keep = quiet && detail && detail.hash !== UNCOMMITTED && `${wanted().base ?? ''} ${wanted().hash}` === shownKey
      if (!keep) await show(false, quiet)
    }
    return true
  } catch (error) {
    // Mid-rebase and the like: the next change will try again.
    if (mine !== generation || quiet) return false
    // A filtered branch may be gone; fall back to everything once.
    if (state.branches) {
      state.branches = null
      await refresh()
    }
    fail(error)
    return false
  } finally {
    if (mine === generation) {
      busy = false
      loading.hidden = true
      drawToolbar()
    }
  }
}

async function loadMore(): Promise<void> {
  if (reading) await reading
  if (busy || !state.more) return
  const mine = generation
  busy = true
  more.disabled = true
  try {
    const data = await page(state.commits.length, state.settings.loadMore)
    if (mine !== generation) return
    const known = new Set(state.commits.map((row) => row[0]))
    state.commits.push(...data.commits.filter((row) => !known.has(row[0])))
    for (const hash of data.unrelated) state.unrelated.add(hash)
    state.more = data.more
    draw()
  } catch (error) {
    fail(error)
  } finally {
    if (mine === generation) busy = false
    more.disabled = false
  }
}

const expandedIndex = () => (panel ? view.data.findIndex((row) => row[0] === state.expanded) : -1)
const docked = () => state.settings.detailsLocation === 'Docked to Bottom'
/** The row the panel pushes apart; none when it is docked below the table. */
const openRow = () => (docked() ? -1 : expandedIndex())

/** Only the rows in sight are in the page. */
function drawRows(): void {
  // The dot a tooltip hangs from is about to be replaced, and would never report the pointer leaving.
  hideTooltip()
  const open = openRow()
  const top = (i: number) => i * ROW + (open >= 0 && i > open ? DETAIL : 0)
  box.style.height = `${view.data.length * ROW + (open >= 0 ? DETAIL : 0)}px`
  const from = Math.max(0, Math.floor((scroller.scrollTop - (open >= 0 ? DETAIL : 0)) / ROW) - 10)
  const to = Math.min(view.data.length, Math.ceil((scroller.scrollTop + scroller.clientHeight) / ROW) + 10)
  const visible: Node[] = []
  // Nothing is marked after a search that gave up.
  const re = state.matches.length ? findPattern() : null
  for (let i = from; i < to; i++) {
    const row = rowElement(view, i, actions, open)
    row.style.top = `${top(i)}px`
    if (re && state.matches.includes(i)) {
      for (const cell of row.querySelectorAll('.description, .date, .author, .commit')) highlight(cell, re)
      if (state.matches[state.matchAt] === i) row.classList.add('found')
    }
    if (view.data[i][0] === flashed) row.classList.add('found')
    visible.push(row)
  }
  for (const node of [...box.children]) if (node !== panel) node.remove()
  box.append(...visible)
  if (docked() && panel) {
    panel.classList.add('docked')
    if (panel.parentElement !== scroller.parentElement) scroller.after(panel)
  }
  if (open >= 0 && panel) {
    panel.style.top = `${(open + 1) * ROW}px`
    panel.style.left = `${graphWidth()}px`
    if (!panel.isConnected) box.append(panel)
    const lines = spanLines(view, open)
    lines.setAttribute('width', String(Math.min(view.width, graphWidth())))
    lines.setAttribute('style', `position:absolute;left:0;top:${(open + 1) * ROW}px`)
    box.append(lines)
  }
}

function draw(): void {
  view = graph()
  more.hidden = !state.more
  drawColumns()
  find.sync()
  search(false)
  drawToolbar()
}

/** As drawn: the column gives way when the tab is narrow. */
const graphWidth = () => head.firstElementChild?.getBoundingClientRect().width || (state.prefs.widths.graph ?? view.width)

function drawColumns(): void {
  document.body.style.setProperty('--cols', columnTemplate(state.prefs, view.width))
  // Replacing the header would take the held handle with it.
  if (!dragging()) head.replaceChildren(...headerCells(headerActions))
}

const headerActions: HeaderActions = {
  changed: () => {
    // The header is left in place while dragging, or the handle being held would vanish.
    document.body.style.setProperty('--cols', columnTemplate(state.prefs, view.width))
    if (head.childElementCount !== headerCells(headerActions).length) drawColumns()
    drawRows()
  },
  save: (reload) => {
    const repo = state.repo
    // Until this repository's own have been read, `state.prefs` are another's.
    if (!repo || state.prefsFor !== repo) return
    orca.plugin.request('prefs.set', { repo, prefs: state.prefs }).then(() => {
      // The order is applied by the worker, which reads it from what was just saved.
      if (reload && repo === state.repo) changeView(() => {})
    }).catch(fail)
  }
}

/** The pattern being looked for, when there is a usable one. */
function findPattern(): RegExp | null {
  const re = state.find.open ? matcher(state.find.query, state.find) : null
  return re instanceof RegExp ? re : null
}

/** Matches the loaded rows against the Find box. `fresh` starts again from the first one. */
function search(fresh: boolean): void {
  const re = state.find.open ? matcher(state.find.query, state.find) : null
  state.matches = []
  let slow = false
  if (re instanceof RegExp) {
    const stash = (hash: string) => state.stashes.findIndex((item) => item.hash === hash)
    const found = findCommits(
      // Searched as shown, so an emoji is found by its sign.
      view.data.map((row) => { const copy = [...row] as typeof row; copy[6] = shown(row[6]); return copy }),
      (hash) => [...state.refs.filter((ref) => ref.hash === hash).map((ref) => ref.name), ...(stash(hash) >= 0 ? [`stash@{${stash(hash)}}`] : [])],
      re,
      (row) => formatDate(state.settings.dateType === 'Commit Date' ? row[5] : row[4], state.settings.dateFormat)
    )
    state.matches = found ?? []
    slow = !found
  }
  // The same commit stays current when rows arrive above it.
  const held = state.matches.findIndex((i) => view.data[i][0] === matchHash)
  if (fresh || (held < 0 && state.matchAt >= state.matches.length)) state.matchAt = 0
  else if (held >= 0) state.matchAt = held
  matchHash = view.data[state.matches[state.matchAt]]?.[0] ?? ''
  find.count.textContent = re === 'invalid' ? 'Invalid pattern' : slow ? 'Pattern too slow'
    : !state.find.query ? '' : state.matches.length ? `${state.matchAt + 1} of ${state.matches.length}` : 'No results'
  if (fresh && state.matches.length) reveal(state.matches[0])
  // Opening waits for a pause, or every letter typed would read another commit.
  if (fresh) clearTimeout(opening)
  if (fresh && state.matches.length && state.find.openDetails) opening = setTimeout(openMatch, 400)
  drawRows()
}

let opening: ReturnType<typeof setTimeout> | undefined
/** The commit of the current match. */
let matchHash = ''

/** Shows the details of the current match. */
function openMatch(): void {
  const index = state.matches[state.matchAt]
  if (!state.find.open || index === undefined || view.data[index][0] === state.expanded) return
  state.expanded = view.data[index][0]
  state.compare = null
  show().catch(fail)
}

/** Scrolls a row to the middle unless it is already in sight. */
function reveal(index: number, center = true): void {
  const open = openRow()
  const top = index * ROW + (open >= 0 && index > open ? DETAIL : 0)
  const seen = top >= scroller.scrollTop && top + ROW <= scroller.scrollTop + scroller.clientHeight
  if (!seen || center) scroller.scrollTop = Math.max(0, top - (scroller.clientHeight - ROW) / 2)
  drawRows()
}

function step(by: 1 | -1): void {
  if (!state.matches.length) return
  state.matchAt = (state.matchAt + by + state.matches.length) % state.matches.length
  find.count.textContent = `${state.matchAt + 1} of ${state.matches.length}`
  const index = state.matches[state.matchAt]
  matchHash = view.data[index][0]
  reveal(index)
  clearTimeout(opening)
  if (state.find.openDetails) openMatch()
}

const find = findWidget({
  search: () => {
    search(true)
    remember()
  },
  step,
  close: closeFind
})

function openFind(): void {
  state.find.open = true
  find.sync()
  find.focus()
  search(true)
  remember()
}

function closeFind(): void {
  state.find.open = false
  find.sync()
  search(false)
  remember()
}

/** The stash last jumped to. By hash: rows move when the graph is read again. */
let atStash = ''

function scrollToStash(by: 1 | -1): void {
  const at = view.data.flatMap((row, i) => (state.stashes.some((stash) => stash.hash === row[0]) ? [i] : []))
  if (!at.length) return fail(new Error('No stash among the loaded commits.'))
  const was = at.findIndex((i) => view.data[i][0] === atStash)
  const next = at[was < 0 ? (by > 0 ? 0 : at.length - 1) : (was + by + at.length) % at.length]
  atStash = view.data[next][0]
  reveal(next)
  flash(view.data[next][0])
}

/** The row just jumped to, pointed out for a moment. Kept here because scrolling redraws the rows. */
let flashed = ''
let unflash: ReturnType<typeof setTimeout> | undefined

function flash(hash: string): void {
  clearTimeout(unflash)
  flashed = hash
  drawRows()
  unflash = setTimeout(() => {
    flashed = ''
    drawRows()
  }, 1200)
}

/** Opens the panel on the row an arrow key leads to. */
function move(by: Move): void {
  const from = view.data.findIndex((row) => row[0] === state.expanded)
  const to = from < 0 ? null : neighbour(view.data, from, by, view.lanes.map((lane) => lane.col))
  if (to === null) return
  state.expanded = view.data[to][0]
  state.compare = null
  reveal(to, false)
  show(false).catch(fail)
}

function command(name: Command): void {
  if (name === 'find') return openFind()
  if (name === 'refresh') return void (busy || refresh())
  if (name === 'stashNext' || name === 'stashPrev') return scrollToStash(name === 'stashNext' ? 1 : -1)
  if (name !== 'head') return move(name)
  const index = view.data.findIndex((row) => row[0] === state.head)
  if (index < 0) return fail(new Error('HEAD is not among the loaded commits.'))
  reveal(index)
  flash(state.head!)
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (closeTop()) return
    if (state.find.open) closeFind()
    else if (state.expanded) collapse()
    return
  }
  const target = event.target as Element & { type?: string }
  const typing = /^(TEXTAREA|SELECT)$/.test(target.tagName) || (target.tagName === 'INPUT' && target.type !== 'checkbox')
  const wanted = claim(event, { typing, layered: layered(), open: !!state.expanded }, state.settings)
  if (wanted.prevent) event.preventDefault()
  if (wanted.command) command(wanted.command)
}

function collapse(): void {
  state.expanded = state.compare = null
  // Closed by hand: opening it again starts with every folder open.
  state.foldersFor = ''
  detail = null
  panel?.remove()
  panel = null
  remember()
  drawRows()
}

/** What the panel is for: one commit, or the changes from the older of two rows to the newer. */
function wanted(): { hash: string; base?: string; stash?: boolean } {
  const index = (hash: string) => view.data.findIndex((row) => row[0] === hash)
  const { expanded, compare } = state
  if (compare && index(compare) >= 0) {
    const [base, hash] = index(compare) > index(expanded!) ? [compare, expanded!] : [expanded!, compare]
    return { hash, base }
  }
  state.compare = null
  return { hash: expanded!, ...(state.stashes.some((stash) => stash.hash === expanded) ? { stash: true } : {}) }
}

const reviewOf = (of: { hash: string; base?: string }): Review | undefined =>
  state.reviews.find((review) => review.hash === of.hash && review.base === (of.base ?? null))

async function loadReviews(): Promise<void> {
  state.reviews = state.repo ? await orca.plugin.request('review.list', { repo: state.repo }) : []
  drawToolbar()
}

function drawPanel(): void {
  if (!detail) return
  // A panel still loading has nothing to keep: what the tab remembered applies.
  const scrolled = panel && !panel.classList.contains('loading') ? [...panel.children].map((child) => child.scrollTop) : [0, state.filesScroll]
  panel?.remove()
  const of = { hash: detail.hash, base: detail.base }
  panel = detailView(detail, {
    jump, close: collapse, fail, ui,
    review: () => reviewOf(of),
    toggleReview: () => void toggleReview().catch(fail),
    view: (chosen) => {
      state.prefs.fileView = chosen
      headerActions.save()
    },
    signature: () => (signature?.hash === detail!.hash ? signature.value : undefined),
    collapsed: state.folders,
    folded: remember
  })
  drawRows()
  scrolled.forEach((top, i) => panel?.children[i] && (panel.children[i].scrollTop = top))
  const list = panel.querySelector('.files')
  list?.addEventListener('scroll', () => {
    state.filesScroll = Math.round(list.scrollTop)
    remember()
  })
}

async function toggleReview(): Promise<void> {
  const repo = state.repo!
  const of = wanted()
  const running = reviewOf(of)
  if (running) await orca.plugin.request('review.end', { repo, key: running.key })
  else await orca.plugin.request('review.start', { repo, ...of })
  await loadReviews()
  drawPanel()
}

/** A diff or an open counts as having looked at the file. The review it was still unread in. */
function unread(path: string): Review | undefined {
  const review = detail ? reviewOf(detail) : undefined
  return review?.left.includes(path) ? review : undefined
}

const without = (review: Review, path: string) => (review.left = review.left.filter((file) => file !== path))

async function seen(path: string): Promise<void> {
  const review = unread(path)
  if (!review) return
  without(review, path)
  await orca.plugin.request('review.seen', { repo: state.repo!, key: review.key, path })
}

/** One request, so the review is marked even if Orca unloads this tab as the new one comes forward. */
async function openDiffTab(target: Omit<DiffTarget, 'repo'>): Promise<void> {
  const review = unread(target.path)
  await orca.plugin.request('diff.open', { target: { repo: state.repo!, ...target }, ...(review ? { reviewKey: review.key } : {}) })
  if (review) without(review, target.path)
}

/** Verification runs GPG, so it comes after the details are already showing. */
async function checkSignature(of: Detail): Promise<void> {
  if (!state.settings.showSignatureStatus || of.base !== undefined || of.hash === UNCOMMITTED) return
  const value = await orca.plugin.request('commit.signature', { repo: state.repo!, hash: of.hash })
  signature = { hash: of.hash, value }
  // Added in place: redrawing would lose closed folders and the scroll position.
  if (detail?.hash === of.hash) panel?.querySelector('.committer')?.append(badge(value))
}

/** Opens the panel for `state.expanded` and `state.compare`. */
async function show(center = true, quiet = false): Promise<void> {
  const of = wanted()
  const key = `${of.base ?? ''} ${of.hash}`
  // The old panel belongs to another commit until this one arrives.
  if (shownKey !== key || !panel) {
    // Kept when this is the same thing as before the tab was switched away from.
    if (state.foldersFor !== key) {
      state.folders.clear()
      state.filesScroll = 0
      state.foldersFor = key
    }
    panel?.remove()
    panel = h('div', { class: 'detail loading' }, spinner('Loading Commit Details ...'))
    shownKey = ''
    detail = null
    drawRows()
  }
  const mine = generation
  const expanded = state.expanded
  let loaded: Detail
  try {
    loaded = (await orca.plugin.request('commit.detail', { repo: state.repo!, ...of })) as Detail
  } catch (error) {
    if (state.expanded === expanded && mine === generation) collapse()
    throw error
  }
  // Dropped when the person has since picked something else.
  if (state.expanded !== expanded || mine !== generation) return
  const now = wanted()
  if (`${now.base ?? ''} ${now.hash}` !== key) return
  // The working tree's files are often saved without the list changing.
  if (quiet && detail && JSON.stringify(detail) === JSON.stringify(loaded)) return
  detail = loaded
  shownKey = key
  drawPanel()
  checkSignature(loaded).catch(fail)
  const index = expandedIndex()
  if (index < 0) return collapse()
  if (docked()) reveal(index, false)
  else if (center && state.settings.autoCenter) scroller.scrollTop = Math.max(0, index * ROW - (scroller.clientHeight - ROW - DETAIL) / 2)
  remember()
}

function open(hash: string, other: boolean): void {
  if (other && state.expanded && hash !== state.expanded) {
    state.compare = state.compare === hash ? null : hash
  } else if (hash === state.expanded) {
    return collapse()
  } else {
    state.expanded = hash
    state.compare = null
  }
  show(!other).catch(fail)
}

function jump(hash: string): void {
  if (!view.data.some((row) => row[0] === hash)) return fail(new Error('That commit is not loaded yet. Load more commits first.'))
  state.expanded = hash
  state.compare = null
  show().catch(fail)
}

/** Reviews started here or in an earlier session. */
function reviewMenu(event: MouseEvent): void {
  const named = (review: Review) =>
    `${review.base ? `${review.base.slice(0, 8)}..` : ''}${review.hash.slice(0, 8)} (${review.left.length} left)`
  const resume = (review: Review) => {
    const loaded = (hash: string) => view.data.some((row) => row[0] === hash)
    if (!loaded(review.hash) || (review.base && !loaded(review.base))) {
      return fail(new Error('A commit of that review is not loaded or no longer exists.'))
    }
    state.expanded = review.base ?? review.hash
    state.compare = review.base ? review.hash : null
    show().catch(fail)
  }
  const end = async (key?: string) => {
    await orca.plugin.request('review.end', { repo: state.repo!, ...(key ? { key } : {}) })
    await loadReviews()
    drawPanel()
  }
  menu(event.clientX, event.clientY, [
    ...state.reviews.flatMap((review) => [
      { label: `Resume Code Review ${named(review)}`, run: () => resume(review) },
      { label: `End Code Review ${named(review)}`, run: () => void end(review.key).catch(fail) }
    ]),
    { label: 'End All Code Reviews', run: () => void end().catch(fail) }
  ])
}

const DOING: Record<Action['kind'], string> = {
  checkout: 'Checking out', fetch: 'Fetching', addTag: 'Adding Tag', deleteTag: 'Deleting Tag', pushTag: 'Pushing Tag',
  createBranch: 'Creating Branch', renameBranch: 'Renaming Branch', deleteBranch: 'Deleting Branch',
  deleteRemoteBranch: 'Deleting Remote Branch', pushBranch: 'Pushing Branch', fetchIntoLocal: 'Fetching Branch',
  pull: 'Pulling Branch', merge: 'Merging', rebase: 'Rebasing', cherryPick: 'Cherry picking Commit',
  revert: 'Reverting Commit', drop: 'Dropping Commit', reset: 'Resetting', stash: 'Stashing uncommitted changes',
  resetUncommitted: 'Resetting uncommitted changes', clean: 'Cleaning untracked files', stashApply: 'Applying Stash',
  stashPop: 'Popping Stash', stashDrop: 'Dropping Stash', stashBranch: 'Creating Branch',
  addRemote: 'Adding Remote', editRemote: 'Saving Remote', deleteRemote: 'Deleting Remote', fetchRemote: 'Fetching'
}

/** Waits for the worker's job, then shows the repository as it is now. */
async function follow(id: string, doing = 'Running git'): Promise<void> {
  const repo = state.repo
  acting = id
  drawToolbar()
  if (following.has(id)) return
  following.add(id)
  const dismiss = progress(`${doing} ...`, glyph('refresh'))
  // Say which repository it was when the person has moved to another.
  const said = (message: string) =>
    new Error(repo === state.repo ? message : `${state.repos.find((item) => item.path === repo)?.name ?? repo}: ${message}`)
  try {
    let result
    do result = await orca.plugin.request('action.wait', { id }, { timeoutMs: 120_000 })
    while (!result.done)
    if (acting === id) acting = ''
    dismiss()
    await refresh()
    if (result.error) fail(said(result.error))
    if (result.error && result.terminal && repo) {
      const yes = await form({ title: 'Signing in failed. Run the command in an Orca terminal?', action: 'Open Terminal' })
      if (yes) await orca.plugin.request('action.terminal', { repo })
    }
  } catch (error) {
    if (acting === id) acting = ''
    drawToolbar()
    fail(error)
  } finally {
    dismiss()
    following.delete(id)
  }
}

/** Picks up an action that was still running when the tab was last unloaded. */
export async function resume(): Promise<void> {
  if (!state.repo) return
  const { id } = await orca.plugin.request('action.current', { repo: state.repo })
  if (id) await follow(id)
}

async function run(action: Action): Promise<void> {
  const repo = state.repo!
  try {
    if (action.kind === 'rebase' && action.interactive) {
      await orca.plugin.request('action.terminal', { repo, action })
      return
    }
    // A filter naming a branch that is about to go would fail the next load.
    const gone = action.kind === 'deleteBranch' || action.kind === 'renameBranch' ? `refs/heads/${action.name}`
      : action.kind === 'deleteRemoteBranch' ? `refs/remotes/${action.remote}/${action.branch}` : null
    const { id } = await orca.plugin.request('action.start', { repo, action })
    // Every branch of a remote goes, or changes its name, with the remote.
    const under = action.kind === 'deleteRemote' || (action.kind === 'editRemote' && action.to !== action.name)
      ? `refs/remotes/${action.name}/` : null
    if ((gone || under) && state.branches) {
      const left = state.branches.filter((name) => name !== gone && !(under && name.startsWith(under)))
      state.branches = left.length ? left : null
      remember()
    }
    await follow(id, DOING[action.kind])
  } catch (error) {
    fail(error)
  }
}

async function copy(text: string): Promise<void> {
  if (await writeClipboard(text)) toast('Copied to clipboard')
  else showText('Copy it from here', text)
}

/** Reads the repository list again, after it or a setting that shapes it changed. */
async function reloadRepos(): Promise<void> {
  const answer = await orca.plugin.request('repos.list', { context: null, ...(state.repo ? { marker: state.repo } : {}) })
  state.repos = answer.repos
  state.settings = answer.settings
  drawToolbar()
}

async function addRepository(): Promise<void> {
  const values = await form({ title: 'Add a Git repository:', action: 'Add', fields: [{ key: 'path', label: 'Full path', type: 'text', value: '' }] })
  if (!values?.path) return
  await orca.plugin.request('repos.add', { path: String(values.path), current: state.repo })
  await reloadRepos()
}

async function removeRepository(path: string): Promise<void> {
  await orca.plugin.request('repos.remove', { path })
  if (state.repo === path) changeView(() => (state.repo = state.marker === path ? null : state.marker))
  await reloadRepos()
}

/** The palette command asks which; only repositories the person added can be removed. */
async function chooseRemoval(): Promise<void> {
  const own = state.repos.filter((repo) => repo.kind === 'added')
  if (!own.length) return fail(new Error('No repository was added here. Workspaces are removed in Orca.'))
  const values = await form({
    title: 'Remove a Git repository from the list:', action: 'Remove',
    fields: [{ key: 'path', label: 'Repository', type: 'select', value: own[0].path, options: own.map((r): [string, string] => [r.path, r.path]) }]
  })
  if (values) await removeRepository(String(values.path))
}

/** Acts on what a palette command left for this tab, once. */
export async function takeIntent(): Promise<void> {
  // Addressed to the tab's own workspace, whichever repository it is showing now.
  const repo = state.marker ?? state.repo
  if (!repo) return
  const { name } = await orca.plugin.request('intent.take', { repo })
  if (name === 'fetch') await run({ kind: 'fetch' })
  if (name === 'addRepo') await addRepository()
  if (name === 'removeRepo') await chooseRemoval()
  if (name === 'resumeReview' || name === 'endReview') {
    if (!state.reviews.length) return fail(new Error('There is no Code Review in this repository.'))
    reviewMenu(new MouseEvent('click', { clientX: innerWidth - 320, clientY: 30 }))
  }
}

function openAllSettings(): void {
  allSettings({
    put: async (key, value) => {
      state.settings = await orca.plugin.request('settings.put', { key, value })
      await reloadRepos()
      // Columns follow the settings until this repository has choices of its own.
      state.prefsFor = null
      await refresh()
      return state.settings
    },
    addRepository,
    removeRepository,
    fail
  })
}

/** Opens the browser. Called straight from a click, which Orca insists on. */
function openUrl(url: string): void {
  orca.host.call('shell.openExternal', { url })
    .then((result) => {
      if (result && !result.opened && result.reason === 'consent-unavailable') showText('Copy it from here', url)
    })
    .catch(() => showText('Copy it from here', url))
}

setLinkActions({
  open: openUrl,
  menu: (event, { url, commit }) => menu(event.clientX, event.clientY, url
    ? [{ label: 'Open URL', run: () => openUrl(url) }, { label: 'Copy URL to Clipboard', run: () => void copy(url) }]
    : [{ label: 'Follow Internal Link', run: () => jump(commit!) }]),
  follow: (hash) => jump(hash)
})

/** Collects the archive piece by piece, then asks for the click that saving needs. */
async function archive(ref: ArchiveRef, format: 'zip' | 'tar.gz'): Promise<void> {
  const repo = state.repo!
  const dismiss = progress('Creating Archive ...', glyph('refresh'))
  let data: Uint8Array<ArrayBuffer>
  let name: string
  try {
    const made = await orca.plugin.request('archive.create', { repo, ref, format }, { timeoutMs: 120_000 })
    data = new Uint8Array(made.size)
    name = made.name
    for (let offset: number | null = 0, at = 0; offset !== null; ) {
      const piece: { data: string; next: number | null } = await orca.plugin.request('archive.chunk', { id: made.id, offset })
      const bytes = atob(piece.data)
      for (let i = 0; i < bytes.length; i++) data[at++] = bytes.charCodeAt(i)
      offset = piece.next
    }
  } finally {
    dismiss()
  }
  const yes = await form({ title: `*${name}* is ready (${(data.length / 1048576).toFixed(1)} MiB).`, action: 'Save...' })
  if (yes) await orca.host.call('files.saveAs', { suggestedName: name, mimeType: format === 'zip' ? 'application/zip' : 'application/gzip', data: data.buffer })
}

function openSettings(): void {
  const repo = state.repo!
  repositorySettings({
    form: (options) => form(options, state.settings.refSpaceSubstitution),
    load: () => orca.plugin.request('config.get', { repo }),
    save: async (local) => {
      const saved = await orca.plugin.request('config.set', { repo, local })
      await refresh()
      return saved
    },
    run,
    export: async () => {
      const { path } = await orca.plugin.request('config.export', { repo })
      showText('Configuration written to', path)
      await refresh()
    },
    all: openAllSettings,
    fail
  }).catch(fail)
}

const ui: Ui = {
  openUrl,
  archive: (ref, format) => archive(ref, format).catch(fail),
  form: (options) => form(options, state.settings.refSpaceSubstitution),
  run,
  copy,
  diff: (file: FileChange, working?: string) => {
    const of = detail!
    const openable = file.status !== 'D'
    return openDiffTab(working
      ? { kind: 'diff', hash: UNCOMMITTED, base: working, path: file.path, openable }
      : {
        kind: 'diff', hash: file.at ?? of.hash, path: file.path, openable,
        ...(of.base && !file.at ? { base: of.base } : {}), ...(file.oldPath ? { oldPath: file.oldPath } : {})
      })
  },
  view: (file, hash) => openDiffTab({ kind: 'file', hash, path: file.path, openable: true }),
  open: async (path) => {
    await orca.plugin.request('file.open', { repo: state.repo!, path })
    await seen(path)
  },
  scm: async () => void (await orca.plugin.request('scm.open', {}).catch(fail)),
  tag: async (name) => {
    try {
      const tag = await orca.plugin.request('tag.detail', { repo: state.repo!, name })
      const field = (label: string, value: string) => h('div', {}, h('b', {}, `${label}: `), value)
      details(`Tag ${tag.name}`, field('Object', tag.hash), field('Tagger', `${tag.tagger} <${tag.email}>`),
        field('Date', formatDate(tag.date, 'Date & Time')), h('div', {}, '\n', ...rich(tag.message)))
    } catch (error) {
      fail(error)
    }
  },
  select: (full, on) => changeView(() => {
    const left = (state.branches ?? []).filter((name) => name !== full)
    if (on) left.push(full)
    state.branches = left.length ? left : null
  })
}

/** Menu items do their work later; anything that goes wrong belongs in the banner. */
const guarded = (items: Item[]) =>
  items.map((item) => ({ label: item.label, run: () => void Promise.resolve(item.run()).catch(fail) }))

const actions: Actions = {
  open,
  uncommittedMenu: (event) => menu(event.clientX, event.clientY, guarded(uncommittedMenu(ui))),
  stashMenu: (event, hash) => {
    const index = state.stashes.findIndex((stash) => stash.hash === hash)
    menu(event.clientX, event.clientY, guarded(stashMenu(hash, `stash@{${index}}`, ui)))
  },
  commitMenu: async (event, hash) => {
    const mine = moves
    try {
      const info = await orca.plugin.request('commit.info', { repo: state.repo!, hash })
      if (mine === moves) menu(event.clientX, event.clientY, commitMenu(hash, info, ui))
    } catch (error) {
      fail(error)
    }
  },
  refMenu: (event, ref: RefInfo) => menu(event.clientX, event.clientY, refMenu(ref, ui))
}

function changeView(change: () => void): void {
  moves++
  change()
  // Nothing of the old repository or filter stays clickable while the new one loads.
  atStash = ''
  Object.assign(state, { commits: [], refs: [], remotes: [], stashes: [], reviews: [], changes: 0, unrelated: new Set(), repoConfig: {}, head: null, branch: null, more: false, expanded: null, compare: null, count: 0, scroll: 0 })
  detail = null
  panel?.remove()
  panel = null
  scroller.scrollTop = 0
  draw()
  remember()
  acting = ''
  refresh().then(resume).catch(fail)
}

const short = (name: string) => {
  if (!name.startsWith('glob:')) return name.replace(/^refs\/(heads|remotes)\//, '')
  const named = parsePairs(state.settings.customBranchGlobs).find(([, pattern]) => `glob:${pattern}` === name)
  return `Glob: ${named?.[0] ?? name.slice(5)}`
}

function branchMenu(event: MouseEvent): void {
  const names = state.refs.filter((ref) => ref.kind !== 'tag' && !ref.name.endsWith('/HEAD')).map((ref) => `refs/${ref.kind === 'head' ? 'heads' : 'remotes'}/${ref.name}`)
  // While filtered, keep the picked names listed even when the refs no longer include them.
  const globs = parsePairs(state.settings.customBranchGlobs).map(([, pattern]) => `glob:${pattern}`)
  const all = [...new Set([...globs, ...names, ...(state.branches ?? [])])]
  const picked = new Set(state.branches ?? [])
  const list = h('div', { class: 'menu' })
  const boxes = [null, ...all].map((name) => {
    const input = h('input', { type: 'checkbox', checked: name === null ? !state.branches : picked.has(name) })
    input.addEventListener('change', () => {
      if (name !== null) input.checked ? picked.add(name) : picked.delete(name)
      else picked.clear()
      for (const [other, box] of boxes) box.checked = other === null ? !picked.size : picked.has(other)
      changeView(() => (state.branches = picked.size ? [...picked] : null))
    })
    return [name, input] as const
  })
  list.append(...boxes.map(([name, input]) => h('label', {}, input, ` ${name === null ? 'Show All' : short(name)}`)))
  const shade = h('div', { class: 'shade' }, list)
  shade.addEventListener('pointerdown', (e) => e.target === shade && closeTop())
  // Under the control that opened it, like a dropdown.
  const from = (event.currentTarget as HTMLElement).getBoundingClientRect()
  list.style.left = `${from.left}px`
  list.style.top = `${from.bottom + 2}px`
  list.style.width = `${from.width}px`
  overlay(shade)
  arrows(list, 'input')
}

function drawToolbar(): void {
  const repo = h('select', { class: 'dropdown', title: 'Repository' }, ...state.repos.map((item) => h('option', { value: item.path }, repoLabel(item, state.repos))))
  if (!state.repo) repo.prepend(h('option', { value: '' }, 'Choose a repository'))
  repo.value = state.repo ?? ''
  repo.addEventListener('change', () => changeView(() => {
    state.repo = repo.value || null
    state.branches = null
    state.initialise = true
  }))
  const remotes = h('input', { type: 'checkbox', checked: state.showRemotes })
  remotes.addEventListener('change', () => changeView(() => {
    state.showRemotes = remotes.checked
    state.branches = null
  }))
  const picked = state.branches ? (state.branches.length === 1 ? short(state.branches[0]) : `${state.branches.length} selected`) : 'Show All'
  const tool = (name: Parameters<typeof icon>[0], title: string, disabled: boolean, onclick: (event: Event) => void, text = '') =>
    h('button', { title, 'aria-label': title, disabled, onclick }, glyph(name), text)
  toolbar.replaceChildren(
    state.repos.length > 1 || !state.repo ? h('label', { class: 'control' }, h('span', {}, 'Repo: '), repo) : '',
    h('div', { class: 'control' }, h('span', {}, 'Branches: '),
      h('button', { class: 'dropdown', disabled: !state.repo, onclick: (e: Event) => branchMenu(e as MouseEvent) },
        h('span', {}, picked), glyph('caret'))),
    h('label', { class: 'control' }, remotes, h('span', {}, 'Show Remote Branches')),
    h('div', { class: 'tools' },
      state.reviews.length
        ? tool('review', 'Code Reviews', false, (e) => reviewMenu(e as MouseEvent), String(state.reviews.length))
        : null,
      tool('search', 'Find', !state.repo, openFind),
      tool('gear', 'Repository Settings', !state.repo, openSettings),
      tool('fetch', 'Fetch from Remote(s)', busy || !!acting || !state.repo, () => void run({ kind: 'fetch' })),
      tool('refresh', 'Refresh', busy || !state.repo, () => void refresh()))
  )
}

export function mountApp(): void {
  document.body.append(toolbar, banner, h('div', { class: 'main' }, head, scroller, find.root))
  find.sync()
  drawColumns()
  scroller.addEventListener('scroll', () => {
    hideTooltip()
    state.scroll = Math.round(scroller.scrollTop)
    remember()
    drawRows()
    const nearEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4 * ROW
    if (nearEnd && state.settings.loadMoreAutomatically) loadMore()
  })
  addEventListener('resize', drawRows)
  addEventListener('keydown', onKey)
  watcher.start()
}

export function restoreScroll(top: number): void {
  state.scroll = top
  scroller.scrollTop = top
  drawRows()
}
