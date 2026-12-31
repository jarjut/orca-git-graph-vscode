import { h } from './dom.ts'
import { buildTree, type TreeNode } from './filetree.ts'
import { icon, type IconName } from './icons.ts'
import { fileMenu, type Ui } from './menus.ts'
import { menu } from './popup.ts'
import { link } from './links.ts'
import { rich } from './rich.ts'
import { state } from './state.ts'
import { UNCOMMITTED, type Detail, type FileChange, type Review, type Signature } from '../shared/protocol.ts'

export type Panel = {
  jump: (hash: string) => void
  close: () => void
  ui: Ui
  fail: (error: unknown) => void
  /** The Code Review of what is on show, if one is running. */
  review: () => Review | undefined
  toggleReview: () => void
  /** File Tree or File List was chosen: keep it for this repository. */
  view: (chosen: 'File Tree' | 'File List') => void
  /** Folders the person has closed; outlives a redraw. */
  collapsed: Set<string>
  /** A folder was opened or closed. */
  folded: () => void
  /** Undefined until it has been checked, or when signature status is off. */
  signature: () => Signature | undefined
}

const VERDICTS: Record<string, [string, string, string]> = {
  G: ['✓', 'good', 'Good signature'], U: ['✓', 'good', 'Good signature, key of unknown trust'],
  X: ['!', '', 'Good signature that has expired'], Y: ['!', '', 'Good signature by an expired key'],
  R: ['✗', 'bad', 'Good signature by a revoked key'], B: ['✗', 'bad', 'Bad signature'],
  E: ['?', '', 'The signature cannot be checked'], skipped: ['?', '', 'Not checked: this repository names its own signature program']
}

export function badge(signature: Signature | undefined): Node | string {
  const verdict = signature && VERDICTS[signature.status]
  if (!verdict) return ''
  const [mark, kind, words] = verdict
  const by = signature.signer ? ` by ${signature.signer}${signature.key ? ` (${signature.key})` : ''}` : ''
  return h('span', { class: `signature ${kind}`, title: `${words}${by}`, 'aria-label': words }, mark)
}

/** The panel under a commit, or under the first of two being compared. */
export function detailView(detail: Detail, panel: Panel): HTMLElement {
  const { jump, close, fail, ui } = panel
  let tree = (state.prefs.fileView ?? state.settings.fileViewType) === 'File Tree'
  const { collapsed } = panel
  const files = h('div', { class: 'files' })
  const attempt = (work: Promise<void>) => work.then(draw, fail)

  const glyph = (name: IconName) => icon(name) as unknown as Node
  const action = (name: IconName, title: string, run: () => void) =>
    h('button', { class: 'icon-button', title, onclick: (event: Event) => (event.stopPropagation(), run()) }, glyph(name))
  const indent = (depth: number) => `padding-left:${depth * 22}px`

  const fileRow = (file: FileChange, name: string, depth: number) => {
    const unread = panel.review()?.left.includes(file.path)
    const at = file.at ?? detail.hash
    return h(
      'div',
      {
        class: `file${unread ? ' unread' : ''}`,
        style: indent(depth),
        title: `${file.oldPath ? `${file.oldPath} → ` : ''}${file.path}`,
        onclick: () => attempt(ui.diff(file)),
        oncontextmenu: (event: Event) => {
          event.preventDefault()
          const { clientX, clientY } = event as MouseEvent
          menu(clientX, clientY, fileMenu(file, detail.hash, ui).map((item) => ({
            label: item.label,
            sep: item.sep,
            run: () => void attempt(Promise.resolve(item.run()) as Promise<void>)
          })))
        }
      },
      glyph('file'),
      h('span', { class: `name ${file.status}` }, state.settings.enhancedAccessibility ? `${file.status}  ${name}` : name),
      file.added === null ? null : h('span', {}, '( ', h('span', { class: 'add-count' }, `+${file.added}`), ' | ',
        h('span', { class: 'del-count' }, `-${file.removed}`), ' )'),
      h('span', { class: 'actions' },
        file.status !== 'D' && at !== UNCOMMITTED ? action('eye', 'View file at this revision', () => attempt(ui.view(file, at))) : null,
        action('copy', 'Copy file path', () => attempt(ui.copy(file.path))),
        file.status === 'D' ? null : action('open', 'Open file', () => attempt(ui.open(file.path))))
    )
  }

  const branch = (nodes: TreeNode[], depth: number): HTMLElement[] =>
    nodes.flatMap((node) => {
      if (!node.children) return [fileRow(node.file!, node.name, depth)]
      const shut = collapsed.has(node.path)
      const folder = h('div', {
        class: 'folder',
        style: indent(depth),
        onclick: () => (shut ? collapsed.delete(node.path) : collapsed.add(node.path), panel.folded(), draw())
      }, glyph(shut ? 'folder' : 'openFolder'), node.name)
      return [folder, ...(shut ? [] : branch(node.children, depth + 1))]
    })

  const show = (chosen: 'File Tree' | 'File List') => {
    tree = chosen === 'File Tree'
    panel.view(chosen)
    draw()
  }
  const treeButton = action('tree', 'File tree', () => show('File Tree'))
  const listButton = action('list', 'File list', () => show('File List'))
  function draw() {
    treeButton.classList.toggle('on', tree)
    listButton.classList.toggle('on', !tree)
    files.replaceChildren(
      ...(tree
        ? branch(buildTree(detail.files, state.settings.compactFolders), 0)
        : detail.files.map((file) => fileRow(file, file.path, 0)))
    )
  }
  draw()

  const field = (name: string, ...value: (Node | string)[]) => h('div', {}, h('b', {}, `${name}: `), ...value)
  const named = (hash: string) => h('b', {}, hash === UNCOMMITTED ? 'Uncommitted Changes' : hash)
  const meta = detail.base !== undefined
    ? [h('div', {}, 'Displaying all changes from ', named(detail.base), ' to ', named(detail.hash), '.')]
    : detail.hash === UNCOMMITTED
    ? [h('div', {}, 'Displaying all uncommitted changes.')]
    : [
        field('Commit', detail.hash),
        field('Parents', ...detail.parents.flatMap((parent, i) => [
          i ? ', ' : '',
          h('span', { class: 'link', onclick: () => jump(parent) }, parent)
        ])),
        field('Author', `${detail.author} <`,
          link(document.createTextNode(detail.email), { url: `mailto:${encodeURIComponent(detail.email).replace('%40', '@')}` }) as Node, '>'),
        field('Date', new Date(detail.authorDate * 1000).toString()),
        h('div', { class: 'committer' }, h('b', {}, 'Committer: '), `${detail.committer} <${detail.committerEmail}>`, badge(panel.signature())),
        h('pre', {}, ...rich(detail.message))
      ]
  const reviewing = panel.review()
  const review = detail.hash === UNCOMMITTED
    ? null
    : action('review', reviewing ? 'End Code Review' : 'Start Code Review', () => panel.toggleReview())
  if (reviewing) review?.classList.add('on')
  return h(
    'div',
    { class: 'detail' },
    h('div', {}, ...meta),
    files,
    h('div', { class: 'side' }, action('close', 'Close', close), review, treeButton, listButton)
  )
}
