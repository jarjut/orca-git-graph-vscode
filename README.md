# Git Graph for Orca

View the commit graph of a local repository in an Orca editor tab, and run Git actions from it. The plugin is an independent implementation modelled on the behaviour of the [Git Graph](https://github.com/mhutchie/vscode-git-graph) extension for VS Code. It is not affiliated with or endorsed by that project and contains none of its code or assets.

## Requirements

- Orca 1.4.274 or later, desktop app
- `git` on your `PATH`, or set **Git executable** in the settings
- A local repository. SSH and remote server workspaces are not supported.

## Install

On Linux, use `orca-ide` wherever this README says `orca`. There, `orca` is usually the GNOME screen reader.

```sh
orca plugin install git@github.com:jarjut/orca-git-graph-vscode.git
```

The first run stops with `approval_required` and prints the requested access and a fingerprint. Review the list, then run the command again with `--approve <fingerprint>`. If you see `plugin_system_disabled`, turn plugins on in **Settings → Plugins**.

### Permissions

The plugin runs a Node worker with your user account's access, because it has to run `git`. It also asks for:

| Capability | Used for |
| --- | --- |
| `workspace:read` | Finding the repositories of the current project |
| `workspace:write` | Opening files, diff tabs and views in Orca |
| `terminal:send` | Interactive rebase, and retrying commands that need authentication |
| `storage:own` | Column widths, filters, code reviews and other per-repository state |
| `settings:own` | Plugin settings |

## Open the graph

- **+** menu → **Git Graph**
- Command palette → **Git Graph: View Git Graph**
- The **Git Graph** status bar item or sidebar panel

Opening it from the palette, status bar or panel writes a `graph.git-graph-vscode` marker file at the workspace root and adds it to `.git/info/exclude`.

## Features

**Graph**

- Branch, remote, tag and stash labels, plus uncommitted changes
- Branch filter, custom branch patterns, commit ordering and incremental loading
- Resizable and hideable columns, commit tooltips, emoji shortcodes and inline Markdown
- Refreshes itself when the repository changes

**Commit details and diffs**

- File tree or file list, inline and side-by-side diffs with syntax highlighting
- Each changed file opens in its own tab, so the graph stays as you left it. Opening the same change again brings its tab forward
- A diff opens at its first change. Unchanged lines start collapsed, keeping 3 around each change; click a hidden run to show it, or turn **Collapse unchanged** off to see the whole file
- Split or inline layout; both choices are remembered
- Compare two commits with Ctrl/Cmd-click
- Code review mode that tracks which files you have read

Copy actions in the menus and the file list write straight to the clipboard.

**Git actions** (right-click)

- Commits: tag, branch, checkout, cherry-pick, revert, drop, merge, rebase, reset
- Branches: checkout, rename, delete, merge, rebase, push, pull, fetch
- Tags: view details, delete, push
- Stashes: apply, pop, drop, create a branch
- Uncommitted changes: stash, reset, clean

Actions run in the background, so switching tabs does not stop them.

**Repository tools**

- Remote management, issue links, and pull requests for GitHub, GitLab, Bitbucket or a custom provider
- Zip and tar.gz archives of a branch or tag
- Submodules, nested repositories and manually added paths
- Commit signature status (off by default, since it runs GPG)

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl/Cmd+F | Find |
| Ctrl/Cmd+R | Refresh |
| Ctrl/Cmd+H | Scroll to HEAD |
| Ctrl/Cmd+S, Ctrl/Cmd+Shift+S | Next or previous stash |
| Up, Down | Move between commits while details are open |
| F7, Shift+F7 | Next or previous change in a diff |

The letter shortcuts can be changed in the settings. Orca may capture some combinations first.

## Diff tabs

Orca can only open a file in a tab, so each diff tab is backed by a small `.ggdiff` file under `.git-graph-vscode/diffs/` at the workspace root. The plugin adds that folder to `.git/info/exclude` and keeps the 200 most recently opened. The files are safe to delete; a tab whose file is gone has to be opened again from the graph.

## Settings

Open the gear icon, then **All Settings**. Per-repository overrides live under the gear icon in **Repository Settings**.

A repository can share its configuration by committing `git-graph-vscode.config.json` at its root. Your own settings take priority over it. The file is treated as untrusted: its size is limited, URLs must be HTTP or HTTPS, and risky regular expressions are dropped.

## Limitations

- No avatars, and no editing of files inside the diff view.
- A plugin cannot close a tab, name it freely or open a preview tab. Diff tabs are closed with Orca's own controls, and their titles end in `.ggdiff`.
- The repository list only covers the current project.
- Uncommitted changes inside a submodule are not shown in the parent repository. Open the submodule from the dropdown.
- Searching subfolders for repositories works in Git workspaces only.
- Archives are limited to 64 MiB.
- Diffs are not highlighted above 150,000 characters or 5,000 lines, or with very long lines. TOML and INI are not highlighted.
- Warnings from successful Git commands, such as a conflict when an autostash is reapplied, are not shown.
- A tag with the same name as the current branch confuses current branch detection.
- **Delete on remote** is hidden in the Delete Branch dialog while remote branches are hidden.
- **Open Source Control View** toggles Orca's panel, so it closes a panel that is already open.
- Git actions run repository hooks and filters, as they would in a terminal. Signing needs a graphical pinentry.

Parts of the plugin have only been tested against a simulated Orca host, so try destructive actions on a scratch repository first.

## Development

```sh
orca plugin dev load . --json       # load from this folder
orca plugin types .                 # generate types for tsc
orca plugin test .
orca plugin check .
node dev/harness.mjs /path/to/repo  # run in a browser without Orca
```

## Credits

- Syntax highlighting: [highlight.js](https://highlightjs.org) 11.13.0, BSD-3-Clause, © Ivan Sagalaev and contributors. It is vendored in `src/vendor/highlight` with its license.
- Emoji table: the [gitmoji](https://gitmoji.dev) list (MIT, © Carlos Cuesta) and common Unicode shortcode names.
- Icon: [Git Logo](https://git-scm.com/community/logos) by Jason Long, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The sidebar icon is the same shape in a single theme colour, with its rotation applied to the coordinates.

## License

[MIT](LICENSE). Bundled third-party material keeps its own license, listed under Credits.
