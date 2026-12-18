# CanvasCode

A desktop code editor on an infinite canvas. Open a folder and every file is a
window on one zoomable board, grouped by folder: zoom out to see the whole
project, zoom in to edit.

## Download

Windows: get the `.exe` from [Releases](https://github.com/onderpala/CanvasCode/releases/latest).
*Setup* installs the app; *Portable* is one file that runs as is. Neither needs
Node.js or npm. The files are unsigned, so Windows may ask for confirmation the
first time: **More info → Run anyway**.

Linux: on the same page, the `.deb` for Ubuntu, Debian and their relatives, or the
`.AppImage` for any distribution (`chmod +x` it, then open it).

To publish a version, raise `version` in `package.json` and push a matching tag
such as `v0.2.0`. GitHub Actions builds on Windows and Linux, starts each app to
check it, and creates the release. Ordinary pushes do not build anything.

## Run it from source

```bash
npm install
npm run dev      # Vite + Electron with HMR — the normal way to work on it
npm start        # production build, then launch
```

`npm run dev` is the one you want. The browser dev server alone works too, but
"Open folder…" needs the Electron shell.

## What is kept, and where

How you leave a canvas is saved in the folder it shows, in `.canvascode/canvas.json`:
places and sizes of the cards, what is hidden, windows on the screen, text sizes and the
part you were looking at. Opening the folder brings it all back, also after the folder was
moved. Nothing is written until you arrange something. Git ignores the folder through the
`.gitignore` inside it; delete that file to share your canvas with others. Terminals, Claude
Code and the address of the web preview are not started or opened again by it, since a
folder can come from anyone.

Text size goes from 0 to 100, with 50 the ordinary size. *View → Font size* sets it for all
files, and right-clicking files gives them one of their own.

## The web, saved views, and your other computers

The **Web** window (Ctrl+Shift+B) is your dev server next to the code and a browser with
tabs in one. The address of a dev server started in a terminal opens in the tab already on
that site, or in a new one. *Inspect* and the width (full, tablet, phone) work in any tab.
What plays in it goes on while it is hidden. **Sign-ins** brings over the cookies of a
Brave, Chrome, Chromium or Edge profile on this computer, so you stay signed in to the
same sites; passwords are not copied. On Windows, profiles of newer Chrome versions keep
their cookies in a way only Chrome can read, so those stay behind.

**Lock** (Ctrl+Shift+K) keeps the view where it is: the wheel then scrolls the page or
file under the pointer instead of zooming. Locking also arranges what is in view to fill
it, closing the gaps (*View → Arrange When Locking*); unlocking puts everything back.
**Views** keeps an arranged view by name, in the folder's `.canvascode/canvas.json`:
Alt+1 to Alt+9 go to the saved views, locking the canvas, and unlocking puts everything
back as it was before. Terminals and other windows on the canvas are kept in a view too.
On a screen of another size, or with a window of the view no longer open, the view is
arranged again in the same rows to fill the screen, with text as large as when it was
saved.

**Shift and drag** draws a box around cards and windows (a plain drag while the canvas is
locked); Ctrl or Shift and a click on a window's title bar adds it, and *Canvas → Select
Everything in View* (Ctrl+Shift+A) picks all that is in view. Dragging any of them moves
them all, in the order they are in.

Right-click a button in the toolbar for what can be done with it: a window on the canvas
can be brought into view from there, the Web window's DevTools and sign-ins are there too.
**DevTools** of a page open under it, inside the Web window, also on the canvas.

*File → Sync Chats and Canvas with GitHub* keeps Claude Code's chats of the open folder and
its canvas in a private repository of your account, `canvascode-sync`, which CanvasCode
makes the first time. It goes both ways, and first says what it would send and bring,
so you can also only send. Nothing is deleted, here or on GitHub. A chat is only ever
replaced by a longer copy of itself, and the copy it replaces is kept first in
`~/.claude/canvascode-backups`; a chat that went on differently on two computers is left
as it is on both. On another computer the same command brings the chats into Claude
Code's `/resume` list there, even when the folder is somewhere else. A repository of that
name that is public is never written to.

## Editors on a zoomable canvas

CanvasCode began as a *spike*, a small throwaway experiment, to find out whether
the Monaco editor survives being zoomed. It does. This is what was learned.

React Flow zooms by putting a CSS `transform: scale(z)` on one container. A
Monaco editor inside that container gets scaled as an already-rasterised image:
text goes blurry, and — worse — Monaco's hit-testing computes from
`getBoundingClientRect()`, which no longer matches its internal layout, so the
caret lands somewhere other than where you clicked.

The View menu switches between three answers. Zoom to ~0.4 and ~2.0 in each, then
click into the middle of a line of text and watch where the caret lands.

| Mode | What it does | Watch for |
|---|---|---|
| **Naive** | Nothing. Monaco sits in the transformed viewport. | The baseline failure: blurry glyphs, caret drifts from the click point |
| **Counter-scale** | Monaco is laid out at `fontSize × settledZoom` inside a wrapper scaled by `1 / settledZoom` | Net transform on the editor box is ~1, so text rasterises true-size *and* hit-testing stays honest |
| **Overlay** | Editors live outside the transformed viewport, positioned by hand from each node's screen rect | Always crisp by construction — but we now own positioning, clipping and z-order, recomputed per frame |

Naive is the default: clicks turned out to be accurate (see below), and the text
is only softer away from 100% zoom. Counter-scale keeps editors inside the canvas
(so clipping, z-order and node chrome are free) while still landing on a net
transform of 1. Overlay is the fallback if it turns out to break somewhere
counter-scale can't be patched.

### Measured with **Test clicks**

*Canvas → Run Click Test* runs an automated click-to-caret check over
every live editor: it takes a known visible glyph, computes its visual screen
position from Monaco's layout coords × the DOM's real scale, asks Monaco what
position a click there resolves to (`getTargetAtClientPoint`), and reports the
drift in px and columns in the stats panel.

Result on Monaco 0.52: **naive mode measures 0 px caret drift** at 0.45× and
1.9× — its hit-testing goes through `caretRangeFromPoint`, which understands
CSS transforms. The visible cost of naive is blurred, CSS-scaled glyphs, not
misplaced clicks. Counter-scale and overlay also measure 0 px once settled.
(Editors with no text visible on screen are counted as skipped.)

### The settled-zoom trick

Updating Monaco's `fontSize` on every wheel tick would relayout the editor every
frame. Instead the store tracks two values: `zoom` (continuous, drives the
transform) and `settledZoom` (debounced ~130 ms, drives font size). During a
gesture the editor is transiently CSS-scaled — slightly soft — then snaps crisp
when the gesture stops. The stats panel shows `Settled: … rasterising at stale
scale` while that's happening.

Hit-testing is exact whenever `zoom === settledZoom`, i.e. whenever you're not
mid-gesture — which is whenever you'd actually be clicking.

## The other half: level of detail

The zoom fix is worthless if you can't afford the editors in the first place.
Three tiers, switched on zoom, with the thresholds in the View menu:

- **block** (`< 0.25`) — filename plus a shape sketch. No text, no tokenizer.
- **preview** (`0.25 – 0.6`) — real syntax colours via `monaco.editor.colorize`,
  rasterised into a cached 2D-canvas bitmap snapshot (one `<canvas>` per node,
  shared by the twin node). Same tokenizer and theme as the live editor, so the
  colours match exactly.
- **live** (`> 0.6`) — a pooled Monaco instance. Strictly rationed.

Live editors are capped by the pool (default 6) and assigned **nearest to
viewport centre first**, so the node you're looking at is always the real one.

### Architecture notes worth keeping

**GPU canvas** (`src/canvas/SceneLayer.tsx`, `sceneRenderer.ts`) — everything
that is not a live editor (grid, folder areas, file cards) is drawn by one WebGL2
canvas. Borders and corners are computed in the shader; each card's text is one
layer of a mipmapped texture array, painted once with Monaco's own tokenizer.
Every card has a small texture; the nearest 192 also get a full-size one. A pan or zoom frame changes three uniforms and issues two draw calls. File nodes
stay in the DOM as invisible hit targets, so dragging, selecting and connecting
still belong to React Flow. Only nodes in view are mounted, and above 300 files
seen from afar only the card under the pointer is.

Without WebGL2, after a lost context, or with the *GPU Canvas* plugin off, the
DOM tiers described above take over. Frame times with vsync off (median / p95 ms,
RTX 3060 Ti, Electron 45, dev build):

| | DOM, 43 files | GPU, 43 files | DOM, 200 files | GPU, 200 files |
|---|---|---|---|---|
| Pan, whole board | 2.5 / 4.3 | 0.7 / 1.0 | 15.5 / 22.7 | 2.2 / 6.8 |
| Pan, preview zoom | 2.7 / 4.8 | 0.5 / 0.8 | 4.3 / 6.7 | 0.9 / 1.2 |
| Pan, live editors | 1.5 / 2.4 | 1.1 / 2.0 | 5.2 / 8.4 | 1.9 / 3.1 |
| Zoom in and out | 1.6 / 6.6 | 0.9 / 2.4 | 6.6 / 17.2 | 1.3 / 5.1 |

With 2,000 files: pan 1.1 / 4.5, preview 0.7 / 1.1, live 1.5 / 2.2, zoom 1.0 / 6.1.
A 240 Hz display leaves 4.2 ms per frame. Known trade-off: a live editor is
always painted above GPU cards, even where a dragged card overlaps it.

**Editor pooling** (`src/canvas/editorPool.ts`) — constructing a Monaco editor
is expensive; swapping its model is cheap. The pool builds at most N editors for
the lifetime of the app and moves their DOM between nodes, LRU-evicting when
exhausted. Live editor count never exceeds the pool no matter how many nodes exist.

**Shared models** (`src/canvas/models.ts`) — one Monaco model per file path,
shared by every node showing that file. Editors hold the view, models hold the
text. This is what makes pooling safe, and it also solves the two-panes-same-file
problem for free: the board ships with a `(same buffer)` twin node — type in one,
watch the other update, with no sync layer.

**LOD ownership** (`src/canvas/LodController.tsx`) — nodes deliberately do *not*
subscribe to zoom. If they did, all 43 would re-render on every wheel event.
One controller watches the transform, writes each node's tier into the store,
and each node selects only its own tier — so a node re-renders when it crosses
a threshold, not while the viewport is merely moving.

## What to look for

*View → Performance Stats* (off by default) reports FPS, frame p95 / max and slow-frame count
(>25 ms), live editor count vs pool slots, model count, and the per-tier
breakdown. *Run Click Test* adds a hit-test row and verdict for the last run.

Things worth trying:

1. Zoom out to see all 43 nodes → confirm live editors stays at the pool cap and FPS holds.
2. Pan fast at high zoom → the pool should rotate editors without stutter.
3. Drop the pool to 1 and zoom in → only the centre node should be live.
4. Set *Live from zoom* to 20% in **naive** mode → many blurry editors, the failure mode in one view.
5. Click into text at zoom 0.5 in **naive** vs **counter-scale** → compare sharpness and caret position.
6. Edit the twin node → shared-model buffer sync.
7. **Open folder…** → load a real codebase instead of the synthetic files.
8. *Run Click Test* in each mode at ~0.5× and ~2× → the measured caret drift in px/columns appears in the stats panel.

## App shell: menus, panels, plugins

The window is laid out as an application shell around the canvas:

- **Menu bar** — doubles as the title bar of the frameless window: drag it to
  move, window buttons on the right. Holds the `File / View / Canvas / Help` menus; a hidden native menu supplies the keyboard shortcuts (`menu:action` IPC). File: open folder,
  reset board, quit. View: Explorer, Plugins, performance stats, theme, zoom controls,
  editor zoom mode and level-of-detail sliders. Canvas: hiding, tidying, click test.
- **Explorer** (left) — folder tree with the same folder colours as the board.
  Clicking a file centres and selects it, selecting a file on the canvas reveals
  it in the tree, and the target icon on a folder zooms to that folder. A green
  dot marks files open in a live editor. Arrow keys, Home/End and Enter work.
- **Working on real files** — **Open folder…** shows up to 2,000 source files,
  those nearest the top folder first, and says so when there are more. In a git
  repository it follows `.gitignore`. Files over 400 KB, links and anything that
  is not UTF-8 text are left out. `Ctrl/Cmd+S` saves, `Ctrl/Cmd+Shift+S` saves
  all. Changes made by other programs appear on the board as they happen; a file
  with unsaved edits keeps them, and saving asks before overwriting. *Canvas →
  Tidy Up Board* puts everything back in folder order.
- **Hiding files** — hide a file or a whole folder from the right-click menu, the
  eye in the Explorer, or `H` for the selected cards. Hidden files stay in the
  Explorer, dimmed, and keep their place and unsaved edits; clicking one brings
  it back. Files added later to a hidden folder are hidden too. *Show Only This*
  hides everything else, `Shift+H` shows everything. The count of hidden files at
  the top (or `Ctrl+Shift+H`) opens a list of every folder and file: *Show all*
  first, then a box to tick for each, many at once with Shift or Ctrl, or `H`, `S`
  and Space from the keyboard.
- **Automatic ignore** — lock files, generated and minified code, vendored
  libraries, and kinds of files you keep hiding are offered for leaving off the
  canvas, in a line under the Explorer. You decide, or let clear cases go without
  asking. Files that may well be of little use are only offered, never left off by
  themselves: empty `__init__.py` files, an `index.ts`, `mod.rs` or `__init__.py`
  that only points to other files, type stubs (`.pyi`, `vite-env.d.ts`), migrations,
  and test data (`fixtures/`, `testdata/`, `__mocks__/`). Folders you have neither
  opened nor read on the canvas in six visits are offered too, but never more than
  about a third of the board at once. It is remembered per folder, on this computer only. An ignored file comes
  back when you open it or Claude edits it. *Ask Claude to look* sends the names of
  the files, not what is in them, to your own Claude Code (`src/ignore/`).
- **Side panels** — panels and docked windows lie over the canvas, so opening,
  closing or resizing one never moves your files. Drag the inner edge to resize;
  double-click the edge of the Explorer or Plugins to reset. Widths are kept.
- **From far away** — zoomed out below 25%, what is nearest to the pointer is
  outlined and named, and can be dragged from close by. Cards too small to tell
  apart move with their folder. Click a folder, or double-click a card, to go there.
  The middle button, or Space and drag, still moves the canvas.
- **Claude Code** — the *Claude* button or `Ctrl+J` runs your own installed
  [Claude Code](https://code.claude.com/docs) in a window, in the opened folder,
  with your login, settings and permissions. Selected cards are sent along with
  each message, the card being edited gets a green frame, and *Follow edits*
  moves the canvas to it. The session lives on while the window is hidden.
  Claude Code reports its steps through hooks to a server on `127.0.0.1` that
  only accepts this session's token (`electron/claude.ts`).
- **Terminal** — the *Terminal* button or `Ctrl+T` opens your own shell in the opened
  folder, `Ctrl+Shift+T` one more (`electron/shell.ts`). Hiding keeps what runs in
  them; closing one asks first if a command is still running (not on Windows,
  where that cannot be told). Opening another folder ends them.
- **Web** — the *Web* button or `Ctrl+Shift+B` shows web pages in tabs. The
  address of a dev server started in a terminal, or by Claude, is offered by itself.
  *Inspect* picks an element in the page: its size and styles are shown, and it goes
  along with your messages to Claude until you remove it. Pages run apart from the
  app, without access to it or to your files, and may only be `http(s)`
  (`electron/preview.ts`). Out of view, a page stops drawing.
- **On the canvas** — Claude Code, terminals and the web window can be attached to the
  screen or put on the canvas next to the files, with the pin in their title bar.
  What runs in a terminal goes on; a web page loads again. Click one to use it:
  until then, the wheel zooms the canvas over it.
- **Fit Cards to Files** (plugin, off at first) — makes each card as wide as its
  longest line and as tall as its text, up to 120 columns and 80 lines, and lays the
  board out again. *Tidy* does it again after edits; turning it off restores the sizes.
- **Changed files** — every file changed by Claude or another program is listed
  under the Explorer and framed in orange, until you keep or undo the change.
  Changed lines are green on cards and in editors, a red line marks where lines
  were removed (hover it to read them), and a strip at the right edge shows where
  in the file the changes are. Click a file in the list, or the counts on its
  card, to compare it with the version before the first change: step through all
  changes with ‹ ›, put one part back with the arrow between the two sides, or
  keep or undo the whole file. New files that are undone go to the trash. The
  list starts over when the folder is opened again.
- **Git** — the *Git* button or `Ctrl+Shift+G`: switch (after asking) or create branches, pick
  files to commit, pull and push. *Suggest* has your Claude Code write the commit
  message. Files that usually hold secrets (`.env`, keys) are not picked by
  themselves. *Commit a file when I choose Keep*, and pushing those commits, are
  off until you turn them on. Before you open this panel, git only
  lists the files of a folder, because a repository can make git run programs.
- **GitHub** — *File → Open from GitHub…* signs you in with a code you type on
  github.com, lists your repositories, private ones too, and downloads the one
  you pick. Anyone can sign in with their own account. The sign-in is kept
  encrypted by the system and handed to git for `github.com` only; without a
  system keyring it lasts until the app closes. Nothing is given to Claude.
- **Since the last commit** — the list of changed files can compare with the last
  commit instead of with how files were when you opened the folder.
- **Attaching files to the screen** — the pin on a card, *Attach to Screen* in
  the right-click menu, or `A`. The file moves into a window that stays put
  while the canvas moves. Drag its title bar anywhere; drop it at the left or
  right edge to dock it there. The pin in its title bar returns the file to its
  old place on the canvas. The window frame (`src/screen/ScreenLayer.tsx`) does
  not care what is inside, so other things than files can use it.
- **Right-click menus** — on cards, folders, live editors, empty canvas,
  Explorer rows, text fields and the bars around them.
- **Folder regions** — opening a folder lays its files out by directory and
  draws every folder as a nested, tinted area (one hue per branch).
  Click a folder name to zoom to it, drag the name to move everything inside.
  Regions are derived from the file positions, so they follow moves and resizes.
- **Your own plugins** — *Create plugin* in the Plugins panel makes one while you
  keep working, with Claude Code writing it if you like. Plugins are installed from a
  folder or a Git repository, updated, and turned on and off without a restart, and
  reload by themselves when you save their files. Each runs apart from the app and
  gets only what you allow. See [Writing plugins](docs/plugins.md).
- **Built-in plugins** (right panel, closed by default) — registry of feature flags
  (`src/plugins/registry.ts`): GPU Canvas, Folder Regions, Canvas Minimap, Dotted Grid, Language Accents,
  Line Metrics, and the features above. Toggle them in the panel.
- **Theme & windows** — light / dark theme from the `View` menu,
  or `Ctrl/Cmd+Shift+L`; selection reveals resize
  handles on every canvas window (min 260×160), committed on release.
- **Keyboard shortcuts** — `?` opens the shortcuts dialog; `1/2/3` switch zoom
  mode, `F` fits view, `Ctrl/Cmd+O/B/Shift+P/0` mirror the menus (in Electron
  the native menu owns modifier shortcuts; in the browser dev server the in-app
  handler does).

## Layout

```
electron/main.ts          window, native menu, IPC, app:// protocol for prod
electron/workspace.ts     opened folder: listing, watching, saving
src/workspace.ts          page side of the same: saving, taking over disk changes
src/canvas/board.ts       all nodes on the board, and which ones are mounted
src/canvas/visibility.ts  which files are hidden, as rules on folders and files
electron/claude.ts        Claude Code process, and the server its hooks report to
src/claude/               window and session of Claude Code
electron/shell.ts         a shell for a terminal
src/terminal/             the terminal itself, also used for Claude Code
electron/preview.ts       limits on pages in the web window
src/browser/              the web window: tabs, sign-ins
src/preview/              dev server addresses, picking an element
src/panels/               Claude Code, terminals and the web window: on the screen or the canvas
src/canvas/fitSize.ts     card size for a file
electron/git.ts           git commands
electron/github.ts        GitHub sign-in and repositories
src/git/                  Git panel and GitHub window
src/changes/              record of changed files, to keep or undo
src/screen/               windows attached to the screen: frame, placement, file editor
src/ui/contextMenus.ts    what each right-click menu offers
electron/preload.ts       canvas.openFolder + menu action bridge
src/monaco/setup.ts       worker wiring, theme, diagnostics off
src/canvas/editorPool.ts  the N-instance pool
src/canvas/models.ts      one model per path, shared across nodes
src/canvas/colorize.ts    cached 2D-canvas bitmap snapshots for preview tier
src/canvas/SceneLayer.tsx feeds nodes, folders and card bitmaps to the GPU canvas
src/canvas/sceneRenderer.ts  the WebGL2 renderer itself
src/canvas/hitTest.ts     automated click-to-caret measurement
src/canvas/folders.ts      folder tree, layout packing, region rectangles
src/canvas/FolderRegions  nested folder areas behind the files
src/canvas/LodController  per-frame tier assignment + zoom settling
src/canvas/FileNode.tsx   the three tiers, naive/counter modes
src/canvas/OverlayLayer   overlay mode
src/canvas/view.ts        the part of the canvas no panel covers
src/canvas/FarGrab.tsx    taking hold of things when zoomed out
src/plugins/registry.ts   built-in plugin descriptors / defaults
electron/plugins.ts       plugins folder: watching, serving, installing
src/plugins/              frames that plugins run in, and what they can ask for
examples/plugins/         plugins that come with the app
src/ignore/               which files to leave off the canvas
src/ui/AppMenuBar.tsx     in-app menu bar + panel toggles
src/ui/Explorer.tsx       folder tree panel
src/ui/PluginsPanel.tsx   plugin cards + switches
src/ui/ShortcutsModal.tsx keyboard shortcuts dialog
src/store.ts              app state
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Much can be done as a [plugin](docs/plugins.md),
without changing the app.

## Known rough edges

Deliberate, for now:

- Semantic validation is off (`src/monaco/setup.ts`) so TS type-checking doesn't
  pollute frame-time measurements. Turn it back on before judging real-world cost.
- Preview snapshots are 1× CSS pixels (no DPR oversampling), so on hi-DPI
  displays at the top of the preview zoom range they can look slightly softer
  than live text. Snapshot cache is capped at 64 entries.
- Models are disposed on Reset / Open folder and unreferenced ones are pruned as
  the board changes. Folder-loaded models are keyed by absolute path, so two
  folders with the same relative file names stay separate.
- Prod builds are served over a custom `app://` scheme rather than `loadFile`,
  because Chromium refuses to load web workers over `file://` and Monaco needs them.

## Installing on Windows, macOS and Linux

Needs Node.js 22.12 or newer. No Rust, Python or C++ build tools.

```bash
git clone https://github.com/onderpala/CanvasCode.git
cd CanvasCode
npm install
npm run dev
```

Electron downloads its binary the first time the app starts, so that run takes
longer. If the download is interrupted, run `npx install-electron`. Port 5273
has to be free for `npm run dev`.

On a PC with two displays the frame rate follows the one the window is on.

Developed on Linux (GNOME, Wayland). Windows builds are started automatically
before each release; macOS is untested.

## The earlier Docker version

`backend/`, `frontend/`, `Dockerfile` and `docker-compose.yaml` are the original
Rust and browser version. It is independent of the Electron app; see
[README.docker.md](README.docker.md).
