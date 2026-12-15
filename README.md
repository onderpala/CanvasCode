# CanvasCode — zoom spike

A throwaway-quality spike with one job: **find out whether Monaco survives living on an infinite, zoomable canvas.**

Everything else about CanvasCode (chat nodes, context edges, agents, persistence) depends on the answer, so nothing else is built here.

## Run it

```bash
npm install
npm run dev      # Vite + Electron with HMR — the normal way to work on it
npm start        # production build, then launch
```

`npm run dev` is the one you want. The browser dev server alone works too, but
"Open folder…" needs the Electron shell.

## The question

React Flow zooms by putting a CSS `transform: scale(z)` on one container. A
Monaco editor inside that container gets scaled as an already-rasterised image:
text goes blurry, and — worse — Monaco's hit-testing computes from
`getBoundingClientRect()`, which no longer matches its internal layout, so the
caret lands somewhere other than where you clicked.

The toolbar switches between three answers. Zoom to ~0.4 and ~2.0 in each, then
click into the middle of a line of text and watch where the caret lands.

| Mode | What it does | Watch for |
|---|---|---|
| **Naive** | Nothing. Monaco sits in the transformed viewport. | The baseline failure: blurry glyphs, caret drifts from the click point |
| **Counter-scale** | Monaco is laid out at `fontSize × settledZoom` inside a wrapper scaled by `1 / settledZoom` | Net transform on the editor box is ~1, so text rasterises true-size *and* hit-testing stays honest |
| **Overlay** | Editors live outside the transformed viewport, positioned by hand from each node's screen rect | Always crisp by construction — but we now own positioning, clipping and z-order, recomputed per frame |

Counter-scale is the current default because it keeps editors inside the canvas
(so clipping, z-order and node chrome are free) while still landing on a net
transform of 1. Overlay is the fallback if it turns out to break somewhere
counter-scale can't be patched.

### Measured with **Test clicks**

The toolbar's **Test clicks** button runs an automated click-to-caret check over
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
Three tiers, switched on zoom, with the thresholds live on the toolbar:

- **block** (`< 0.25`) — filename plus a shape sketch. No text, no tokenizer.
- **preview** (`0.25 – 0.6`) — real syntax colours via `monaco.editor.colorize`,
  rasterised into a cached 2D-canvas bitmap snapshot (one `<canvas>` per node,
  shared by the twin node). Same tokenizer and theme as the live editor, so the
  colours match exactly.
- **live** (`> 0.6`) — a pooled Monaco instance. Strictly rationed.

Live editors are capped by the pool (default 6) and assigned **nearest to
viewport centre first**, so the node you're looking at is always the real one.

### Architecture notes worth keeping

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

The stats panel (top right) reports FPS, frame p95 / max and slow-frame count
(>25 ms), live editor count vs pool slots, model count, and the per-tier
breakdown. **Test clicks** adds a hit-test row and verdict for the last run.

Things worth trying:

1. Zoom out to see all 43 nodes → confirm live editors stays at the pool cap and FPS holds.
2. Pan fast at high zoom → the pool should rotate editors without stutter.
3. Drop the pool to 1 and zoom in → only the centre node should be live.
4. Set `Live @` to 0.2 in **naive** mode → many blurry editors, the failure mode in one view.
5. Click into text at zoom 0.5 in **naive** vs **counter-scale** → the whole point of the spike.
6. Edit the twin node → shared-model buffer sync.
7. **Open folder…** → load a real codebase instead of the synthetic files (caps at 200 files, skips `node_modules`).
8. **Test clicks** in each mode at ~0.5× and ~2× → the measured caret drift in px/columns appears in the stats panel.

## App shell: menus, panels, plugins, AI chat

The window is laid out as an application shell around the canvas:

- **Menu bar** — in-app `File / View / Canvas / Plugins / Help` menus (also
  mirrored as a native Electron menu via `menu:action` IPC). File: open folder,
  reset board, quit. View: toggle Explorer / AI Chat / Plugins / Stats HUD,
  zoom controls. Canvas: zoom mode, click test. Plugins: quick toggles.
- **Explorer** (left) — filterable file list with per-node LOD tier badge;
  clicking a file centres it on the canvas.
- **AI Chat** (right tab) — message panel backed by `src/chat/assistant.ts`, a
  local command interpreter (`status`, `switch to overlay mode`, `test clicks`,
  `zoom in`, `fit view`, `enable/disable <plugin>`, `focus <file>`, `/help`).
  It sits behind a single `respondToChat(text, ctx)` function so a real LLM
  provider can replace it without touching the UI.
- **Plugins** (right tab) — registry of built-in feature flags
  (`src/plugins/registry.ts`): Canvas Minimap, Dotted Grid, Language Accents,
  Line Metrics. Toggle from the panel, the Plugins menu, or chat
  (`disable minimap`).
- **Theme & windows** — light / dark theme toggle in the menu bar, `View`
  menu, `Ctrl/Cmd+Shift+L` or chat (`theme light`); selection reveals resize
  handles on every canvas window (min 260×160), committed on release.
- **Keyboard shortcuts** — `?` opens the shortcuts dialog; `1/2/3` switch zoom
  mode, `F` fits view, `Ctrl/Cmd+O/B/J/Shift+P/0` mirror the menus (in Electron
  the native menu owns modifier shortcuts; in the browser dev server the in-app
  handler does).

## Layout

```
electron/main.ts          window, native menu, folder-load IPC, app:// protocol for prod
electron/preload.ts       canvas.openFolder + menu action bridge
src/monaco/setup.ts       worker wiring, theme, diagnostics off
src/canvas/editorPool.ts  the N-instance pool
src/canvas/models.ts      one model per path, shared across nodes
src/canvas/colorize.ts    cached 2D-canvas bitmap snapshots for preview tier
src/canvas/hitTest.ts     automated click-to-caret measurement
src/canvas/LodController  per-frame tier assignment + zoom settling
src/canvas/FileNode.tsx   the three tiers, naive/counter modes
src/canvas/OverlayLayer   overlay mode
src/plugins/registry.ts   built-in plugin descriptors / defaults
src/chat/assistant.ts     local chat command interpreter (LLM seam)
src/ui/AppMenuBar.tsx     in-app menu bar + panel toggles
src/ui/Explorer.tsx       file list panel
src/ui/ChatPanel.tsx      AI chat panel
src/ui/PluginsPanel.tsx   plugin cards + switches
src/ui/ShortcutsModal.tsx keyboard shortcuts dialog
src/store.ts              app state
```

## Known rough edges

Deliberate, given the spike's scope:

- Semantic validation is off (`src/monaco/setup.ts`) so TS type-checking doesn't
  pollute frame-time measurements. Turn it back on before judging real-world cost.
- Preview snapshots are 1× CSS pixels (no DPR oversampling), so on hi-DPI
  displays at the top of the preview zoom range they can look slightly softer
  than live text. Snapshot cache is capped at 64 entries.
- Models are disposed on Reset / Open folder and unreferenced ones are pruned as
  the board changes. Folder-loaded models are keyed by absolute path, so two
  folders with the same relative file names stay separate; edits are still
  in-memory only and never write back to disk.
- Prod builds are served over a custom `app://` scheme rather than `loadFile`,
  because Chromium refuses to load web workers over `file://` and Monaco needs them.

## Environment note

`npm install` under npm 11 blocks Electron's postinstall, so the binary doesn't
download. This repo's `package.json` already carries the `allowScripts` entry;
if you hit it on a fresh clone: `npm approve-scripts electron esbuild && npm rebuild`.
On this machine the extraction also failed silently and the binary was unzipped
manually into `node_modules/electron/dist/` with `path.txt` set to `electron`
(no trailing newline — Electron doesn't trim it).
