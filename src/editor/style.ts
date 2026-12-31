export const COLOURS = [
  '#0085d9', '#d9008f', '#00d90a', '#d98500', '#a300d9', '#ff0000',
  '#00d9cc', '#e138e8', '#85d900', '#dc5b23', '#6f24d6', '#ffcc00'
]
export const GREY = '#808080'

export const CSS = `
* { box-sizing: border-box; scrollbar-color: var(--orca-border) transparent; scrollbar-width: thin }
[hidden] { display: none !important }
html.dark { color-scheme: dark } html.light { color-scheme: light }
body { margin: 0; height: 100vh; display: flex; flex-direction: column; overflow: hidden; cursor: default;
  --line: color-mix(in srgb, var(--orca-foreground) 18%, transparent);
  --hover: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  --selected: color-mix(in srgb, var(--orca-foreground) 11%, transparent);
  --added: #3fa34d; --deleted: #d9534f; --changed: #2b8fc4;
  background: var(--orca-background); color: var(--orca-foreground); font: 13px var(--orca-font-sans) }
button, input, select, textarea { font: inherit; color: inherit }
button, select { background: transparent; border: 1px solid var(--line); border-radius: 4px; padding: 3px 10px; cursor: pointer }
button:disabled { opacity: .4; cursor: default }
input:not([type=checkbox]) { background: var(--hover); border: 1px solid var(--line); border-radius: 4px; padding: 4px 8px }
input:focus, select:focus { outline: 1px solid var(--changed); outline-offset: -1px }
input[type=checkbox] { appearance: none; width: 16px; height: 16px; margin: 0; flex: none; border: 1px solid var(--line);
  border-radius: 3px; background: var(--hover); display: inline-grid; place-content: center; cursor: pointer }
input[type=checkbox]:checked::after { content: ''; width: 4px; height: 9px; border: solid currentColor;
  border-width: 0 2px 2px 0; transform: translateY(-1px) rotate(45deg) }
svg { flex: none }

.toolbar { display: flex; gap: 24px; align-items: center; justify-content: center; position: relative;
  min-height: 41px; padding: 6px 130px; flex-wrap: wrap }
.toolbar .control { display: flex; gap: 6px; align-items: center; font-weight: 600 }
.toolbar .control > :not(input) { font-weight: 400 }
.toolbar .control > span { font-weight: 600 }
.toolbar .dropdown { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 240px; text-align: left }
.toolbar .dropdown > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
.toolbar .tools { position: absolute; right: 8px; top: 8px; display: flex; gap: 2px }
.tools button, .icon-button { display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 4px; border-radius: 4px }
.tools button:hover:not(:disabled), .icon-button:hover { background: var(--selected) }
.banner { position: relative; z-index: 12; padding: 6px 10px; background: var(--orca-destructive); color: var(--orca-destructive-foreground);
  white-space: pre-wrap; max-height: 120px; overflow: auto }

/* Both reserve the scrollbar's width, or the header drifts out of line with the rows. */
.head, .scroll { scrollbar-gutter: stable }
.head { overflow: hidden; border-block: 1px solid var(--line); flex: none }
.head, .row { display: grid; grid-template-columns: var(--cols); align-items: center }
.head { height: 31px; font-weight: 700; text-align: center }
.head > * { align-self: stretch; line-height: 29px; overflow: hidden; white-space: nowrap }
.head > * + * { border-left: 1px solid var(--line) }
.head > * { position: relative }
.resize { position: absolute; top: 0; bottom: 0; width: 7px; cursor: col-resize; touch-action: none }
.resize.left { left: -3px } .resize.right { right: -3px }
.resize:hover { background: var(--changed); opacity: .6 }
.row > * { padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.row > .graph { padding: 0; align-self: stretch }
.row > .graph svg { display: block }
.scroll { flex: 1; overflow: auto; position: relative }
.spacer-box { position: relative }
.row { position: absolute; left: 0; right: 0; height: 24px; line-height: 24px; cursor: pointer }
.row:hover { background: var(--hover) }
.row.open { background: var(--selected) }
.row.muted > :not(.graph):not(.description), .row.muted .subject { color: color-mix(in srgb, var(--orca-foreground) 45%, transparent) }
.row.uncommitted { font-weight: 700 }
.row .description { display: flex; align-items: center; gap: 5px }
.subject { overflow: hidden; text-overflow: ellipsis }
.head-dot { flex: none; width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--colour) }

.ref { display: inline-flex; flex: none; height: 20px; line-height: 18px; border: 1px solid var(--line); border-radius: 5px;
  overflow: hidden; background: var(--hover) }
.ref > b { display: inline-flex; align-items: center; justify-content: center; width: 19px; background: var(--colour); color: #111 }
.ref > b svg { width: 14px; height: 14px; stroke-width: 1.5 }
.ref > span { padding: 0 6px; font-weight: 400 }
.ref > span + span { border-left: 1px solid var(--line); font-style: italic }
.ref.current { border-color: var(--colour) }
.ref.current > span:first-of-type { font-weight: 700 }

.status { display: flex; gap: 8px; align-items: center; justify-content: center; padding: 16px }
.status svg { animation: spin 1.2s linear infinite }
@keyframes spin { to { transform: rotate(360deg) } }

.detail { position: absolute; right: 0; height: 250px; display: grid; grid-template-columns: 1fr 1fr 34px; line-height: 19px;
  border-bottom: 1px solid var(--line); border-left: 1px solid var(--line); background: var(--hover) }
.detail.loading { display: flex; align-items: flex-start; justify-content: center }
.detail > div { overflow: auto; padding: 10px 14px; min-height: 0; user-select: text }
.detail > .files { border-left: 1px solid var(--line); user-select: none }
.detail > .side { padding: 8px 3px; display: flex; flex-direction: column; gap: 6px; align-items: center; overflow: hidden }
.side .icon-button.on { background: var(--selected) }
.detail pre { white-space: pre-wrap; font: inherit; margin: 16px 0 0 }
.link { color: var(--changed); cursor: pointer; text-decoration: underline }
.file, .folder { display: flex; align-items: center; gap: 6px; white-space: pre; cursor: pointer; line-height: 22px }
.file > svg, .folder > svg { opacity: .65 }
.file:hover, .folder:hover { background: var(--hover) }
.file.unread > .name { font-weight: 700 }
.file .actions { display: inline-flex; gap: 2px; visibility: hidden; margin-left: 6px }
.file .actions .icon-button { padding: 1px 2px }
.file:hover .actions { visibility: visible }
.file .A, .file .U, .add-count { color: var(--added) } .file .D, .del-count { color: var(--deleted) }
.file .M, .file .R { color: var(--changed) }
.detail.docked { position: static; height: 250px; flex: none; border-top: 1px solid var(--line); border-left: 0 }
.tags { display: inline-flex; gap: 5px; margin-left: auto }
.more { display: block; margin: 8px auto; border-radius: 14px; padding: 4px 18px }

.shade { position: fixed; inset: 0; z-index: 10 }
.shade.dim, .shade.clear { display: grid; place-items: center }
.menu { position: absolute; display: flex; flex-direction: column; min-width: 190px; max-height: 80vh; overflow: auto;
  padding: 4px 0; background: var(--orca-popover); color: var(--orca-popover-foreground);
  border: 1px solid var(--line); border-radius: 4px; box-shadow: 0 2px 12px rgba(0,0,0,.45) }
.menu button { border: 0; border-radius: 0; flex: none; text-align: left; padding: 6px 20px; white-space: nowrap }
.menu button:hover, .menu label:hover { background: var(--orca-accent); color: var(--orca-accent-foreground) }
.menu hr { border: 0; border-top: 1px solid var(--line); margin: 4px 10px; width: auto; align-self: stretch }
.menu label { display: flex; flex: none; gap: 8px; align-items: center; padding: 4px 14px; white-space: nowrap }

.dialog { min-width: 340px; max-width: min(520px, 90vw); padding: 16px 18px; background: var(--orca-popover);
  color: var(--orca-popover-foreground); border: 1px solid var(--line); border-radius: 5px; box-shadow: 0 4px 28px rgba(0,0,0,.55) }
.dialog p { text-align: center; margin: 0 0 14px; white-space: pre-wrap; overflow-wrap: anywhere }
.dialog .fields { display: grid; grid-template-columns: auto minmax(180px, 1fr); gap: 10px 12px; align-items: center }
.dialog .fields > input[type=checkbox] { justify-self: start }
.dialog .fields select, .dialog .fields input:not([type=checkbox]) { width: 100%; background: var(--hover) }
.dialog textarea { width: 100%; font: 12px var(--orca-font-mono); background: var(--hover); border: 1px solid var(--line); border-radius: 4px }
.dialog .buttons { display: flex; gap: 16px; justify-content: center; margin-top: 16px }
.dialog .buttons button { min-width: 80px; border-radius: 14px; padding: 4px 18px }
.dialog .buttons button:hover, .dialog .buttons button:focus { background: var(--selected) }
.dialog.progress { min-width: 0; text-align: center }
.dialog.progress .status { padding: 0 8px 12px }

.settings { position: fixed; inset: 0; z-index: 5; display: flex; flex-direction: column; background: var(--orca-background) }
.settings-head .spacer { flex: 1 }
.settings-head { display: flex; gap: 8px; align-items: center; padding: 8px 14px; border-bottom: 1px solid var(--line) }
.settings-body { flex: 1; overflow: auto; padding: 0 14px 24px; width: 100%; max-width: 760px; margin: 0 auto }
.settings h3 { font-size: 13px; border-bottom: 1px solid var(--line); padding-bottom: 4px; margin: 18px 0 8px }
.settings p { margin: 6px 0; overflow-wrap: anywhere }
.settings .setting { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 6px 0 }
.settings select { background: var(--orca-background) }
.settings table { width: 100%; border-collapse: collapse; margin-bottom: 8px }
.settings td { border-bottom: 1px solid var(--line); padding: 5px 8px 5px 0; vertical-align: top }
.settings td.url { overflow-wrap: anywhere; width: 100% }
.settings .setting > input[type=text], .settings .setting > input[type=number] { width: 280px; max-width: 55% }
.settings summary { cursor: pointer; padding: 4px 0 }
.signature { margin-left: 6px; font-weight: 700; cursor: help }
.signature.good { color: var(--added) } .signature.bad { color: var(--deleted) }
.settings .buttons { display: flex; gap: 6px; white-space: nowrap }
.row .graph circle { cursor: help }
.tooltip { position: fixed; z-index: 8; max-width: 420px; padding: 8px 10px; line-height: 19px; pointer-events: none;
  background: var(--orca-popover); color: var(--orca-popover-foreground); border: 1px solid var(--line);
  border-radius: 4px; box-shadow: 0 2px 12px rgba(0,0,0,.45); overflow-wrap: anywhere }
code { font-family: var(--orca-font-mono); font-size: .92em; background: var(--selected); border-radius: 3px; padding: 0 3px }
mark { background: rgba(234, 179, 8, .35); color: inherit }
.row.found { box-shadow: inset 0 0 0 1px rgba(234, 179, 8, .9) }
.row.found mark { background: rgba(234, 179, 8, .65) }
.find { position: absolute; top: 2px; right: 18px; z-index: 6; display: flex; gap: 3px; align-items: center; padding: 4px 6px;
  background: var(--orca-popover); color: var(--orca-popover-foreground); border: 1px solid var(--line);
  border-radius: 4px; box-shadow: 0 2px 8px rgba(0,0,0,.35) }
.find input { width: 210px; padding: 2px 6px }
.find .icon-button { min-width: 24px; justify-content: center; line-height: 16px }
.find .icon-button.on { background: var(--selected); outline: 1px solid var(--changed) }
.find .count { min-width: 84px; padding: 0 4px; text-align: center; white-space: nowrap }
.main { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column }
.dialog .text { max-height: 55vh; overflow: auto; white-space: pre-wrap; user-select: text }
.menu button:focus-visible { background: var(--orca-accent); color: var(--orca-accent-foreground); outline: none }
.diff { position: fixed; inset: 0; display: flex; flex-direction: column; background: var(--orca-background) }
.diff .toolbar { justify-content: flex-start; gap: 10px; padding: 6px 10px; border-bottom: 1px solid var(--line) }
.diff .toolbar .spacer { flex: 1 }
.diff .body { flex: 1; overflow: auto; font: 12px var(--orca-font-mono); line-height: 18px; user-select: text }
.diff .toolbar button.on { background: var(--selected) }
.diff tr.fold td { padding: 0; background: var(--hover) }
.diff tr.fold button { width: 100%; border: 0; border-radius: 0; padding: 1px 10px; text-align: left; color: var(--orca-muted-foreground) }
.diff tr.fold button:hover { background: var(--selected); color: var(--orca-foreground) }
.diff .body > p { padding: 0 10px }
.toast { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 20; padding: 6px 14px; pointer-events: none;
  background: var(--orca-popover); color: var(--orca-popover-foreground); border: 1px solid var(--line);
  border-radius: 14px; box-shadow: 0 2px 12px rgba(0,0,0,.45) }
.diff table { border-collapse: collapse; min-width: 100% }
.diff:focus { outline: none }
/* Orca's theme has no syntax colours, so these follow its light or dark class. */
.diff { --syn-keyword: #569cd6; --syn-string: #ce9178; --syn-comment: #6a9955; --syn-number: #b5cea8; --syn-title: #dcdcaa;
  --syn-type: #4ec9b0; --syn-variable: #9cdcfe; --syn-meta: #c586c0 }
html.light .diff { --syn-keyword: #0000ff; --syn-string: #a31515; --syn-comment: #008000; --syn-number: #098658; --syn-title: #795e26;
  --syn-type: #267f99; --syn-variable: #001080; --syn-meta: #af00db }
.hljs-keyword, .hljs-literal, .hljs-selector-tag, .hljs-tag, .hljs-name { color: var(--syn-keyword) }
.hljs-string, .hljs-regexp, .hljs-addition, .hljs-selector-attr, .hljs-char { color: var(--syn-string) }
.hljs-comment, .hljs-quote, .hljs-doctag { color: var(--syn-comment) }
.hljs-number, .hljs-bullet, .hljs-symbol { color: var(--syn-number) }
.hljs-title, .hljs-section, .hljs-selector-id, .hljs-selector-class { color: var(--syn-title) }
.hljs-type, .hljs-built_in, .hljs-class { color: var(--syn-type) }
.hljs-attr, .hljs-attribute, .hljs-variable, .hljs-template-variable, .hljs-property, .hljs-params { color: var(--syn-variable) }
.hljs-meta { color: var(--syn-meta) }
.diff td { padding: 0 6px; white-space: pre; vertical-align: top; tab-size: 4 }
.diff.split td.code { width: 50%; white-space: pre-wrap; word-break: break-all }
.diff td.n { color: var(--orca-muted-foreground); text-align: right; user-select: none; width: 1% }
.diff td.del { background: rgba(217,83,79,.22) } .diff td.add { background: rgba(63,163,77,.22) }
.diff td.none { background: var(--orca-muted) }
`
