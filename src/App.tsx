import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ReactFlow,
  ControlButton,
  Controls,
  useNodesState,
  useEdgesState,
  addEdge,
  type Connection,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import { FileNode, NEUTRAL_ACCENT, type FileNodeType } from './canvas/FileNode'
import { LodController } from './canvas/LodController'
import { OverlayLayer } from './canvas/OverlayLayer'
import { Stats } from './ui/Stats'
import { AppMenuBar } from './ui/AppMenuBar'
import { HiddenMenu } from './ui/HiddenMenu'
import { ViewsMenu } from './ui/ViewsMenu'
import { freshName, setViews, useViews } from './canvas/views'
import { Explorer, utf8Length, type ExplorerFile, type NameEdit } from './ui/Explorer'
import { PluginsPanel, type PluginActions } from './ui/PluginsPanel'
import { ShortcutsModal } from './ui/ShortcutsModal'
import type { AppAction } from './ui/actions'
import { ContextMenu, type ContextMenuState } from './ui/ContextMenu'
import {
  boardMenu,
  dockItems,
  filesMenu,
  folderMenu,
  pageMenu,
  panelMenu,
  panelsMenu,
  reviewMenu,
  textMenu,
  type BoardOps,
  type TextCommand,
} from './ui/contextMenus'
import { generateNodes } from './sample/generate'
import { selectGpu, useApp, type FolderColors, type Preferences } from './store'
import { MOST_VIEWS, readSession, tidyNumber, withoutView, writeSession, type CanvasSession, type SavedView } from './canvas/session'
import { toPx } from './canvas/fontSize'
import { editorPool } from './canvas/editorPool'
import { peekModel, modelText, disposeUnreferenced, isModified, pathOfModel, resetModels } from './canvas/models'
import {
  acceptFromDisk,
  acceptMoves,
  describeFolder,
  dropEdits,
  isOnDisk,
  saveAll,
  saveFile,
  trackFolder,
  type Entry,
  type FilesBridge,
  type LoadedFile,
  type Moved,
  type OpenedFolder,
  type SaveResult,
  type WorkspaceChanges,
} from './workspace'
import { clearPreviewSnapshots } from './canvas/colorize'
import { runHitTest } from './canvas/hitTest'
import { NodeActionsContext } from './canvas/nodeActions'
import { applyMonacoTheme } from './monaco/theme'
import { FileWindow, windowOwner } from './screen/FileWindow'
import { maxDock, ScreenLayer, type ScreenWindow } from './screen/ScreenLayer'
import { firstPlacement, floatAt, type Placement, type Side } from './screen/placement'
import { absorbChanges, firstNewLine, recordDiskChanges } from './changes/changes'
import { startHighlights } from './changes/highlights'
import { REVIEW_WINDOW, ReviewWindow } from './changes/ReviewWindow'
import { ClaudeStatus, ClaudeWindow } from './claude/ClaudeWindow'
import { claudeTerminal, noteDiskChange, resetClaude, stopClaude, useClaude, type ClaudeEvent, type ClaudeStart } from './claude/session'
import { CanvasPanels, type PanelView } from './panels/CanvasPanels'
import { around, besideBoard, settle as settlePanelsBeside } from './panels/geometry'
import {
  activatePanel, addTerminal, canvasPanels, CLAUDE_PANEL, dropTerminals, front, getPanel, needPluginPanel, pluginPanel, PREVIEW_PANEL, raisePanel,
  removePanel, updatePanel, usePanels, WIDE_DOCK, type Panel, groupMove, setPicked, usePicked,
} from './panels/panels'
import { describePicked } from './preview/picker'
import { openInPreview, usePreview } from './preview/preview'
import { listenForTabs, reloadFocusedPage, WebWindow } from './browser/WebWindow'
import { ChangeTray } from './changes/ChangeTray'
import { endTerminal, terminalView } from './terminal/terminals'
import { ServerButton, TerminalWindow } from './terminal/TerminalWindow'
import { findSuggestions, ignoredPaths, openProject, remember, useIgnore } from './ignore/ignore'
import { IgnoreDialog } from './ignore/IgnoreDialog'
import { ignore, keep, learnHidden, learnSeen, learnShown, learnUsed, moved as movedInMemory } from './ignore/learn'
import { emit, noteEdit, runCommand, setPluginBoard } from './plugins/host'
import { CreateDialog, InstallDialog } from './plugins/PluginDialogs'
import { PluginFrame, PluginScripts } from './plugins/PluginFrame'
import { allowPlugin, isRunning, startPlugins, usePlugins, type Outcome, type PluginsBridge } from './plugins/plugins'
import type { PluginInfo } from './plugins/manifest'
import { DEFAULT_SIZE, fitSize, type CardSize } from './canvas/fitSize'
import { refreshGitSoon, resetGit, startGit, type GitBridge, type GitHubBridge } from './git/git'
import { GitHubDialog } from './git/GitHubDialog'
import { compareWithCommit, GIT_WINDOW, GitWindow } from './git/GitWindow'
import { languageColor } from './canvas/languages'
import { FarGrab } from './canvas/FarGrab'
import type { FarTarget } from './canvas/farTarget'
import { centreOn, CLEAR_VIEW, clearView, frame, MAX_ZOOM, MIN_ZOOM, useCovered } from './canvas/view'
import { SideDock, sideWidth } from './ui/SideDock'
import { INITIAL_WIDTHS, storedWidths, storeWidths, type PanelWidths } from './ui/panelWidths'
import { MiniMapCanvas } from './canvas/MiniMapCanvas'
import { FolderRegions } from './canvas/FolderRegions'
import { computeFolderRegions, FILE_GAP, findFreeSpot, folderHues, type FolderRegion, type Rect } from './canvas/folders'
import { arrange, shareInside, type ArrangeItem } from './canvas/arrange'
import { hiddenIds, movedRules, NO_RULES, onlyShowing, withHidden, type FileRef, type HideRules, type Target } from './canvas/visibility'
import { nodeAt, nodeHeight, nodeWidth, useBoard } from './canvas/board'
import { byPath, layoutNodes, placeAsLeft, placeByFolder, placeReturning, toItem } from './canvas/placeByFolder'
import { SceneLayer } from './canvas/SceneLayer'
import { GridBackground } from './canvas/GridBackground'
import { scheduleCanvasWork } from './canvas/workQueue'

interface CanvasBridge {
  platform?: string
  systemVersion?: string
  /** What went wrong, null when all is well, undefined when the user cancelled. */
  restoreFiles: (
    changes: Array<{ path: string; content: string | null; mtimeMs: number | null }>,
  ) => Promise<string | null | undefined>
  saveSession: (root: string, text: string, wait: boolean) => void
  sync: () => Promise<Outcome<{ up: number; down: number; skipped: number; canvas: string | null; verified: boolean; differ: number; repo: string } | null>>
  files: FilesBridge
  git: GitBridge
  github: GitHubBridge
  claude: {
    start: (options: { cols: number; rows: number; resume: boolean }) => Promise<ClaudeStart>
    write: (data: string) => void
    resize: (cols: number, rows: number) => void
    stop: () => void
    setBoard: (board: { selected: string[]; unsaved: string[]; element: string | null }) => void
    setFocused: (focused: boolean) => void
    onEvent: (callback: (event: ClaudeEvent) => void) => () => void
  }
  terminal: {
    start: (options: { id: number; cols: number; rows: number; plugin?: string }) => Promise<string | null>
    write: (id: number, data: string) => void
    drawn: (id: number, length: number) => void
    resize: (id: number, cols: number, rows: number) => void
    stop: (id: number) => Promise<boolean>
    onEvent: (callback: (event: unknown) => void) => () => void
  }
  plugins: PluginsBridge
  askIgnore: (names: string[]) => Promise<Outcome<string>>
  openOutside: (url: string) => void
  openFolder: () => Promise<OpenedFolder | null>
  closeFolder: () => Promise<boolean>
  saveFile: (file: { path: string; content: string; mtimeMs: number }) => Promise<SaveResult>
  reportUnsaved: (count: number) => void
  onWorkspaceChanges: (callback: (changes: WorkspaceChanges) => void) => () => void
  reveal: (target: { path: string } | { folder: string }) => Promise<void>
  editText: (command: TextCommand) => void
  windowControl?: (action: 'minimize' | 'toggle-maximize' | 'close') => void
  onMaximizedChange?: (callback: (maximized: boolean) => void) => () => void
  onMenuAction?: (callback: (action: string) => void) => () => void
}

declare global {
  interface Window {
    canvas?: CanvasBridge
  }
}

/** A file shown in a window on the screen instead of on the canvas. */
interface Attached {
  id: string
  placement: Placement
  z: number
}

const NOTHING_ATTACHED: Attached[] = []
const GIT_WIDTH = 380
const GIT_PLACEMENT: Placement = {
  x: 24, y: 24, fromRight: false, fromBottom: false, width: GIT_WIDTH, height: 560, dock: 'left',
}
const GIT_ACCENT = '#8b9ab4'
const PANEL_PLUGINS = { claude: 'claude-code', terminal: 'terminal', preview: 'web-preview' } as const
/** Following Claude's edits pauses this long after the user moves the canvas. */
const FOLLOW_PAUSE_MS = 4000
/** Longer than the move to a card, and the wait for its editor. */
const REVEAL_DELAY_MS = 700
/** The canvas is kept in its folder once nothing has changed for this long. */
const SESSION_DELAY_MS = 700
const SAVED_PANEL = /^(claude|preview|plugin:.+)$/
const CHANGE_ACCENT = '#f0a23a'

/** Files that are in the project but not on the canvas. */
function offBoard(rules: HideRules, attached: Attached[], files: ExplorerFile[]): ReadonlySet<string> {
  const ids = hiddenIds(rules, files)
  return attached.length > 0 ? new Set([...ids, ...attached.map((a) => a.id)]) : ids
}

/** A file or folder as the ignore rules know it: inside the project, folders with a '/' at the end. */
const targetPath = (target: Target) =>
  target.kind === 'file'
    ? [...target.file.folder.split('/').slice(1), target.file.name].join('/')
    : `${target.path.split('/').slice(1).join('/')}/`
const pathInside = (file: FileRef) => targetPath({ kind: 'file', file })

/** The sample shows one file twice under another name, but files on disk are named as on the card. */
const toRef = ({ id, data }: FileNodeType): FileRef => ({ id, name: data.name, folder: data.folder })

const nodeTypes = { file: FileNode }
/** Breathing room around the board when fitting it, as a fraction of the viewport. */
const FIT_PADDING = 0.06
const NO_REGIONS: FolderRegion[] = []

let fileSeq = 0

/** Canvas node for a file on disk, not yet placed. */
function fileItem({ mtimeMs: _, ...file }: LoadedFile): { id: string; data: FileNodeType['data'] } {
  return { id: `file-${fileSeq++}`, data: { ...file, ...newCardSize(file.content) } }
}

const newCardSize = (text: string): CardSize =>
  useApp.getState().plugins['fit-cards'] ? fitSize(text, editorPool.metrics()) : DEFAULT_SIZE

/** The measured size too, or the card keeps its old one until it is measured again. */
const withSize = (node: FileNodeType, { width, height }: CardSize): FileNodeType => ({
  ...node, width, height, measured: { width, height }, data: { ...node.data, width, height },
})

/** What to leave off a board from the start: ignored before, and clear cases if those need no question. */
function ignoreRules(board: FileNodeType[], base: HideRules = NO_RULES, total = board.length): HideRules {
  const refs = board.map((node) => ({ ref: toRef(node), path: pathInside(toRef(node)), text: node.data.content }))
  const ignored = new Set(ignoredPaths())
  if (useIgnore.getState().memory.auto) {
    const sure = findSuggestions(refs, ignored).filter((g) => g.sure).flatMap((g) => g.paths)
    if (sure.length > 0) remember((memory, root) => ignore(memory, root, sure))
    for (const path of sure) ignored.add(path)
  }
  const targets = refs.filter(({ path }) => ignored.has(path)).map(({ ref }): Target => ({ kind: 'file', file: ref }))
  // An empty canvas would look broken.
  return targets.length < total ? withHidden(base, targets, true) : base
}

/** The board after files were edited, added or deleted by another program. */
function applyChanges(
  nodes: FileNodeType[],
  changes: WorkspaceChanges,
  kept: ReadonlySet<string>,
  unplaced: ReadonlySet<string>,
  deleted: Map<string, FileNodeType>,
): FileNodeType[] {
  const changed = new Map(changes.changed.map((file) => [file.path, file]))
  const removed = new Set(changes.removed.filter((path) => !changed.has(path) && !kept.has(path)))
  const next = nodes.flatMap((node) => {
    if (removed.has(node.data.path)) {
      deleted.set(node.data.path, node)
      return []
    }
    const file = changed.get(node.data.path)
    changed.delete(node.data.path)
    if (!file || file.content === node.data.content) return [node]
    return [{ ...node, data: { ...node.data, content: file.content } }]
  })
  // Whatever is left is new.
  for (const file of [...changed.values()].sort(byPath)) {
    // Back from being deleted, as an undo does: the same card in the same place.
    const old = deleted.get(file.path)
    if (old) {
      next.push({ ...old, selected: false, data: { ...old.data, content: file.content } })
      continue
    }
    const item = fileItem(file)
    const [node] = placeByFolder([item])
    const others = next.filter((n) => !unplaced.has(n.id)).map(toItem)
    next.push({ ...node, position: findFreeSpot(file.folder, item.data, others) })
  }
  return next
}

/**
 * What the Explorer needs from the nodes, with a stable identity: the nodes
 * array changes on every frame of a drag, the files in it do not.
 */
function useExplorerFiles(nodes: FileNodeType[]): ExplorerFile[] {
  const cache = useRef<ExplorerFile[]>([])
  const files = cache.current
  const same =
    nodes.length === files.length &&
    nodes.every((n, i) => n.id === files[i].id && n.data.path === files[i].path)
  if (!same) {
    cache.current = nodes.map(({ id, data }) => ({
      id,
      name: data.name,
      path: data.path,
      folder: data.folder,
      language: data.language,
    }))
  }
  return cache.current
}

export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState<FileNodeType>(generateNodes())
  const [edges, setEdges, onEdgesChange] = useEdgesState<never>([])
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const flowRef = useRef<ReactFlowInstance<FileNodeType, never> | null>(null)
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes

  const poolMax = useApp((s) => s.poolMax)
  const explorerOpen = useApp((s) => s.explorerOpen)
  const pluginsOpen = useApp((s) => s.pluginsOpen)
  const plugins = useApp((s) => s.plugins)
  const theme = useApp((s) => s.theme)
  const notice = useApp((s) => s.notice)
  const [totalFiles, setTotalFiles] = useState(0)
  /** Name of the opened folder; null on the sample board. */
  const [folder, setFolder] = useState<string | null>(null)
  /** Folders without files, which only the Explorer shows. */
  const [emptyFolders, setEmptyFolders] = useState<readonly string[]>([])
  const [nameEdit, setNameEdit] = useState<NameEdit | null>(null)
  const [gitWindow, setGitWindow] = useState({ open: false, placement: GIT_PLACEMENT, z: 0 })

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    applyMonacoTheme(theme)
  }, [theme])

  useEffect(() => {
    editorPool.setMax(poolMax)
    // Build idle editors ahead of time (one per idle slice) so crossing the
    // live threshold does not pay Monaco's construction cost in one frame.
    let cancelled = false
    const warmNext = () => {
      if (cancelled) return
      if (editorPool.prewarmOne()) scheduleCanvasWork(warmNext)
    }
    scheduleCanvasWork(warmNext)
    return () => {
      cancelled = true
    }
  }, [poolMax])

  // --- Hidden files. They stay in `nodes`, with their place and unsaved edits.
  const explorerFiles = useExplorerFiles(nodes)
  const filesRef = useRef(explorerFiles)
  filesRef.current = explorerFiles
  const [rules, setRules] = useState<HideRules>(NO_RULES)
  const [hiddenMenu, setHiddenMenu] = useState(false)
  const [viewsMenu, setViewsMenu] = useState(false)
  const rulesRef = useRef(rules)
  rulesRef.current = rules
  // Files attached to the screen are off the canvas too, but not hidden.
  const [attached, setAttached] = useState(NOTHING_ATTACHED)
  const attachedRef = useRef(attached)
  attachedRef.current = attached
  const attachedIds = useMemo(() => new Set(attached.map((a) => a.id)), [attached])
  const hidden = useMemo(
    () => new Set([...hiddenIds(rules, explorerFiles)].filter((id) => !attachedIds.has(id))),
    [rules, explorerFiles, attachedIds],
  )
  const off = useMemo(() => offBoard(rules, attached, explorerFiles), [rules, attached, explorerFiles])
  const offRef = useRef(off)
  offRef.current = off
  const visible = useMemo(
    () => (off.size > 0 ? nodes.filter((n) => !off.has(n.id)) : nodes),
    [nodes, off],
  )
  const visibleNow = useCallback(() => nodesRef.current.filter((n) => !offRef.current.has(n.id)), [])
  /** Where the last automatic layout put the cards, and what it left out. */
  const layoutRef = useRef<{ positions: ReturnType<typeof layoutNodes>; unplaced: ReadonlySet<string> }>({
    positions: new Map(),
    unplaced: new Set(),
  })

  // Before paint, so the GPU canvas draws moved cards in the same frame.
  useLayoutEffect(() => useBoard.setState({ nodes: visible }), [visible])

  /** Cards of files deleted since the board was made. */
  const deletedRef = useRef(new Map<string, FileNodeType>())

  const mounted = useBoard((s) => s.mounted)
  const hovered = useBoard((s) => s.hovered)
  const flowNodes = useMemo(
    () => (mounted ? visible.filter((n) => mounted.has(n.id) || n.id === hovered || n.selected) : visible),
    [visible, mounted, hovered],
  )

  /** On a large board seen from afar, make the card under the pointer interactive. */
  const onCanvasPointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    const board = useBoard.getState()
    if (board.mounted?.size !== 0 || e.buttons !== 0 || !flowRef.current) return
    const { x, y } = flowRef.current.screenToFlowPosition(
      { x: e.clientX, y: e.clientY },
      { snapToGrid: false },
    )
    const hit = nodeAt(board.nodes, x, y)?.id ?? null
    if (hit !== board.hovered) useBoard.setState({ hovered: hit })
  }, [])

  // Free models belonging to nodes that are no longer on the board.
  useEffect(() => {
    disposeUnreferenced(new Set(nodes.map((n) => n.data.path)))
  }, [nodes])

  const onConnect = useCallback(
    (connection: Connection) => setEdges((eds) => addEdge(connection, eds) as never[]),
    [setEdges],
  )

  const hues = useMemo(() => folderHues(explorerFiles, emptyFolders), [explorerFiles, emptyFolders])
  const regions = useMemo(() => computeFolderRegions(visible.map(toItem), hues), [visible, hues])

  /** Frame the whole board, folder outlines included (fitView only knows nodes). */
  const fitBoard = useCallback((board: FileNodeType[], duration = 250) => {
    const [root] = computeFolderRegions(board.map(toItem), new Map())
    const all = around([...(root ? [root] : []), ...canvasPanels().map((p) => p.rect)])
    if (all && flowRef.current) frame(flowRef.current, all, FIT_PADDING, duration)
  }, [])

  /** Make way for files that were laid out again. */
  const settlePanels = useCallback((board: FileNodeType[]) => {
    const [root] = computeFolderRegions(board.map(toItem), new Map())
    const { panels } = usePanels.getState()
    const moved = new Map(settlePanelsBeside(panels.filter((p) => p.onCanvas), root ?? null).map((p) => [p.id, p]))
    if (moved.size > 0) usePanels.setState({ panels: panels.map((p) => moved.get(p.id) ?? p) })
  }, [])

  const focusRegion = useCallback((region: FolderRegion) => {
    if (flowRef.current) frame(flowRef.current, region, FIT_PADDING, 300)
  }, [])

  const moveNodes = useCallback(
    (ids: string[], dx: number, dy: number) => {
      const moving = new Set(ids)
      setNodes((nds) =>
        nds.map((n) =>
          moving.has(n.id)
            ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
            : n,
        ),
      )
    },
    [setNodes],
  )

  const selectCard = useCallback(
    (id: string, add: boolean) =>
      setNodes((nds) =>
        nds.map((n) => {
          const selected = n.id === id ? !(add && n.selected) : add && !!n.selected
          return !!n.selected === selected ? n : { ...n, selected }
        }),
      ),
    [setNodes],
  )

  const applyRules = useCallback(
    (next: HideRules, windows: Attached[] = attachedRef.current) => {
      const before = offRef.current
      const after = offBoard(next, windows, filesRef.current)
      const returning = new Set([...before].filter((id) => !after.has(id)))
      // A hidden card must not stay selected, or shortcuts would still act on it.
      let board = nodesRef.current.map((n) => (n.selected && after.has(n.id) ? { ...n, selected: false } : n))
      const { positions, unplaced } = layoutRef.current
      const placed = placeReturning(
        board.filter((n) => !after.has(n.id)),
        returning,
        unplaced,
        positions,
      )
      if (placed.positions.size > 0) {
        board = board.map((n) => ({ ...n, position: placed.positions.get(n.id) ?? n.position }))
      }
      layoutRef.current = {
        positions: placed.relaid ? placed.positions : positions,
        unplaced: new Set([...unplaced].filter((id) => !returning.has(id))),
      }
      // Right away, for callers that go on to zoom to what they just showed.
      nodesRef.current = board
      offRef.current = after
      rulesRef.current = next
      attachedRef.current = windows
      setNodes(board)
      setRules(next)
      setAttached(windows)
    },
    [setNodes],
  )

  /** By hand, which says something about what else to ignore. */
  const setHidden = useCallback(
    (targets: Target[], hide: boolean) => {
      applyRules(withHidden(rulesRef.current, targets, hide))
      const paths = targets.map(targetPath)
      remember((memory, root) =>
        hide ? learnHidden(memory, root, paths) : learnShown(memory, root, paths, filesRef.current.map(pathInside)),
      )
    },
    [applyRules],
  )

  // --- Files left off the canvas because they look like noise ---------------
  const ignoreOn = !!plugins['auto-ignore']
  const ignoreMemory = useIgnore((s) => s.memory)
  const ignoreAsked = useIgnore((s) => s.asked)
  const [ignoreOpen, setIgnoreOpen] = useState(false)
  const closeIgnore = useCallback(() => setIgnoreOpen(false), [])
  const openIgnore = useCallback(() => setIgnoreOpen(true), [])

  const setPathsHidden = useCallback(
    (paths: string[], hide: boolean) => {
      const wanted = new Set(paths)
      const targets = filesRef.current.filter((f) => wanted.has(pathInside(f))).map((file): Target => ({ kind: 'file', file }))
      if (targets.length > 0) applyRules(withHidden(rulesRef.current, targets, hide))
    },
    [applyRules],
  )
  const ignorePaths = useCallback(
    (paths: string[]) => {
      remember((memory, root) => ignore(memory, root, paths))
      setPathsHidden(paths, true)
    },
    [setPathsHidden],
  )

  useEffect(() => {
    if (!ignoreOn) {
      useIgnore.setState({ groups: [] })
      return
    }
    // Typing and moving cards change nothing here; a burst of new files is looked at once.
    const timer = window.setTimeout(() => {
      const contents = new Map(nodesRef.current.map((n) => [n.id, n.data.content]))
      const files = filesRef.current.map((f) => ({ path: pathInside(f), text: contents.get(f.id) ?? '' }))
      const gone = new Set(filesRef.current.filter((f) => offRef.current.has(f.id)).map(pathInside))
      const groups = findSuggestions(files, gone)
      const sure = useIgnore.getState().memory.auto ? groups.filter((g) => g.sure) : []
      if (sure.length > 0) ignorePaths(sure.flatMap((g) => g.paths))
      useIgnore.setState({ groups: groups.filter((g) => !sure.includes(g)) })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [ignoreOn, ignoreMemory, ignoreAsked, explorerFiles, off, ignorePaths])

  // Files read on the canvas, without being opened, are in use too: their folders are not suggested as unused.
  useEffect(() => {
    let timer: number | undefined
    const unsubscribe = useApp.subscribe((s, prev) => {
      if (s.tierById === prev.tierById) return
      window.clearTimeout(timer)
      // Only what stays on screen for a moment, not what flies by while zooming.
      timer = window.setTimeout(() => {
        const { tierById } = useApp.getState()
        const ids = new Set(Object.entries(tierById).filter(([, tier]) => tier !== 'block').map(([id]) => id))
        if (ids.size === 0) return
        const paths = filesRef.current.filter((f) => ids.has(f.id)).map(pathInside)
        remember((memory, root) => learnSeen(memory, root, paths))
      }, 2000)
    })
    return () => {
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [])

  const ignoreWasOn = useRef(ignoreOn)
  useEffect(() => {
    if (ignoreWasOn.current === ignoreOn) return
    ignoreWasOn.current = ignoreOn
    setPathsHidden(ignoredPaths(), ignoreOn)
  }, [ignoreOn, setPathsHidden])

  // Editing a file says it matters.
  useEffect(
    () =>
      useApp.subscribe((s, prev) => {
        if (s.unsaved === prev.unsaved) return
        for (const path of Object.keys(s.unsaved)) {
          const file = path in prev.unsaved ? undefined : filesRef.current.find((f) => f.path === path)
          if (file) remember((memory, root) => learnUsed(memory, root, pathInside(file)))
        }
      }),
    [],
  )

  const showOnly = useCallback(
    (targets: Target[]) => {
      applyRules(onlyShowing(targets))
      fitBoard(visibleNow())
    },
    [applyRules, fitBoard, visibleNow],
  )

  /** A new board, laid out without the files that `rules` hide, or as it was `left`. */
  const startBoard = useCallback(
    (all: FileNodeType[], rules: HideRules = NO_RULES, left: { session: CanvasSession; unplaced: Set<string> } | null = null) => {
      const gone = hiddenIds(rules, all.map(toRef))
      const board = all.filter((n) => !gone.has(n.id))
      if (gone.size > 0 && !left) {
        const positions = layoutNodes(board)
        for (const node of board) node.position = positions.get(node.id) ?? node.position
      }
      layoutRef.current = left
        ? { positions: new Map(), unplaced: left.unplaced }
        : { positions: new Map(board.map((n) => [n.id, n.position])), unplaced: gone }
      deletedRef.current = new Map()
      setReview((r) => ({ ...r, path: null }))
      // Git can run programs named in a repository, so it waits to be asked for.
      setGitWindow((g) => ({ ...g, open: false }))
      setRules(rules)
      setNameEdit(null)
      beforeFitRef.current = new Map()
      setNodes(all)
      if (!left) {
        setAttached(NOTHING_ATTACHED)
        setEdges([])
        settlePanels(board)
        fitBoard(board)
        return
      }
      const { session } = left
      const ids = new Map(all.map((n) => [pathInside(toRef(n)), n.id]))
      setAttached(session.attached.flatMap(({ file, placement }) => {
        const id = ids.get(file)
        return id ? [{ id, placement, z: ++front.current }] : []
      }))
      setEdges(session.links.flatMap(([from, to], i) => {
        const [source, target] = [ids.get(from), ids.get(to)]
        return source && target ? [{ id: `link-${i}`, source, target }] : []
      }) as never[])
      for (const [id, { open, ...panel }] of Object.entries(session.panels)) {
        if (id === CLAUDE_PANEL || id === PREVIEW_PANEL) updatePanel(id, panel)
        const plugin = usePlugins.getState().installed.find((p) => pluginPanel(p.id) === id)
        if (plugin?.panel) updatePanel(needPluginPanel(plugin), { ...panel, open })
      }
      const { view } = session
      if (view && flowRef.current) centreOn(flowRef.current, view.x, view.y, view.zoom, 0)
      else fitBoard(board)
    },
    [setNodes, setEdges, fitBoard, settlePanels],
  )

  // --- The canvas is kept in its folder, to open the same way next time --------
  const sessionRef = useRef<{
    root: string
    name: string
    exists: boolean
    /** As last written. */
    text: string | null
    /** The canvas as it was opened, until something on it is changed. */
    layout: string | null
    /** Cards of files that were not there, such as those on another branch. */
    absent: Array<[string, CanvasSession['cards'][string]]>
  } | null>(null)
  const sessionTimer = useRef<number | undefined>(undefined)
  const edgesRef = useRef(edges)
  edgesRef.current = edges
  const emptyFoldersRef = useRef(emptyFolders)
  emptyFoldersRef.current = emptyFolders

  /** How things were before they were arranged, to go back to on unlocking. */
  const lockRef = useRef<{ viewport: { x: number; y: number; zoom: number }; cards: Map<string, Rect & { id: string }>; panels: Map<string, Rect> } | null>(null)

  /** The point of the canvas in the middle of the clear view, and the zoom. */
  const lookingAt = useCallback((): CanvasSession['view'] => {
    const inst = flowRef.current
    const canvas = document.querySelector('.canvas-wrap')?.getBoundingClientRect()
    if (!inst || !canvas) return null
    const { x, y, zoom } = inst.getViewport()
    const clear = clearView()
    return {
      x: tidyNumber((clear.x - canvas.x + clear.width / 2 - x) / zoom),
      y: tidyNumber((clear.y - canvas.y + clear.height / 2 - y) / zoom),
      zoom: Math.round(zoom * 1e6) / 1e6,
    }
  }, [])

  const takeSession = useCallback((): CanvasSession => {
    const { name, absent } = sessionRef.current!
    const paths = new Map(nodesRef.current.map((n) => [n.id, pathInside(toRef(n))]))
    const { unplaced } = layoutRef.current
    const session: CanvasSession = {
      version: 1, view: null, cards: Object.fromEntries(absent), rules: {}, attached: [], fonts: {}, folders: [], links: [], panels: {},
      views: useViews.getState().views,
    }
    const { fontSizes } = useApp.getState()
    // While locked, things are kept where they were before being arranged.
    const before = lockRef.current?.cards
    for (const node of nodesRef.current) {
      const was = before?.get(node.id)
      const { path } = node.data
      const { width, height } = was ?? node.data
      const position = was ?? node.position
      const key = paths.get(node.id)!
      const lost = unplaced.has(node.id) && offRef.current.has(node.id)
      session.cards[key] = [
        lost ? null : tidyNumber(position.x), lost ? null : tidyNumber(position.y), Math.round(width), Math.round(height),
      ]
      if (path in fontSizes) session.fonts[key] = fontSizes[path]
    }
    for (const [key, hide] of rulesRef.current) session.rules[key.slice(name.length + 1)] = hide
    for (const { id, placement } of [...attachedRef.current].sort((a, b) => a.z - b.z)) {
      if (paths.has(id)) session.attached.push({ file: paths.get(id)!, placement })
    }
    session.folders = emptyFoldersRef.current.filter((f) => f !== name).map((f) => f.slice(name.length + 1))
    session.links = (edgesRef.current as Array<{ source: string; target: string }>).flatMap(({ source, target }) =>
      paths.has(source) && paths.has(target) ? [[paths.get(source)!, paths.get(target)!]] : [],
    )
    for (const { id, open, onCanvas, placed, rect, placement } of usePanels.getState().panels) {
      if (SAVED_PANEL.test(id)) session.panels[id] = { open, onCanvas, placed: !!placed, rect: lockRef.current?.panels.get(id) ?? rect, placement }
    }
    session.view = lookingAt()
    return session
  }, [lookingAt])

  const keepSession = useCallback(
    (wait: boolean) => {
      window.clearTimeout(sessionTimer.current)
      sessionTimer.current = undefined
      const kept = sessionRef.current
      if (!kept || !window.canvas) return
      const session = takeSession()
      // Looking at a folder leaves nothing behind in it; arranging its files does.
      if (!kept.exists) {
        const onScreen = Object.entries(session.panels).filter(([, p]) => p.onCanvas)
        const layout = withoutView({ ...session, panels: Object.fromEntries(onScreen) })
        kept.layout ??= layout
        if (kept.layout === layout) return
      }
      const text = writeSession(session)
      if (text === kept.text) return
      kept.exists = true
      kept.text = text
      window.canvas.saveSession(kept.root, text, wait)
    },
    [takeSession],
  )
  const keepSoon = useCallback(() => {
    if (!sessionRef.current) return
    window.clearTimeout(sessionTimer.current)
    sessionTimer.current = window.setTimeout(() => keepSession(false), SESSION_DELAY_MS)
  }, [keepSession])
  /** Before the folder goes away. */
  const flushSession = useCallback(() => {
    if (sessionTimer.current !== undefined) keepSession(true)
  }, [keepSession])
  useEffect(() => {
    window.addEventListener('pagehide', flushSession)
    return () => window.removeEventListener('pagehide', flushSession)
  }, [flushSession])
  const fontSizes = useApp((s) => s.fontSizes)
  const allPanels = usePanels((s) => s.panels)
  const savedViews = useViews((s) => s.views)
  useEffect(keepSoon, [nodes, rules, attached, edges, emptyFolders, fontSizes, allPanels, savedViews, keepSoon])

  const showFolder = useCallback(
    (opened: OpenedFolder) => {
      const { notify } = useApp.getState()
      if (opened.files.length === 0) {
        notify(`No supported source files in ${opened.name}.`)
        return
      }
      // Another folder starts unlocked; what was arranged belonged to the old one.
      lockRef.current = null
      useApp.getState().setCanvasLocked(false)
      // Dispose old buffers before mounting the new board: a folder re-opened
      // after edits on disk should show disk content, not the cached model.
      resetModels()
      clearPreviewSnapshots()
      trackFolder(opened.files)
      resetClaude()
      dropTerminals()
      resetGit()
      setFolder(opened.name)
      const board = placeByFolder(opened.files.sort(byPath).map(fileItem))
      openProject(opened.root)
      setEmptyFolders([opened.name, ...opened.emptyFolders])
      const ignoring = !!useApp.getState().plugins['auto-ignore']
      const session = readSession(opened.session)
      setViews(session?.views ?? [])
      const insideOf = (node: FileNodeType) => pathInside(toRef(node))
      const known = new Set(board.map(insideOf))
      const cards = session?.cards ?? {}
      sessionRef.current = {
        root: opened.root, name: opened.name, exists: session !== null, text: opened.session, layout: null,
        absent: Object.entries(cards).filter(([path]) => !known.has(path)).slice(0, 2000),
      }
      useApp.setState({
        fontSizes: Object.fromEntries(board.flatMap((n) => {
          const size = session?.fonts[insideOf(n)]
          return size === undefined ? [] : [[n.data.path, size]]
        })),
      })
      if (session && board.some((n) => insideOf(n) in cards)) {
        const left = new Map(Object.entries(session.rules).map(([key, hide]) => [`${opened.name}/${key}`, hide]))
        const rules = ignoring ? ignoreRules(board.filter((n) => !(insideOf(n) in cards)), left, board.length) : left
        const gone = hiddenIds(rules, board.map(toRef))
        const unplaced = placeAsLeft(board, cards, insideOf, (n) => gone.has(n.id))
        startBoard(board, rules, { session, unplaced })
      } else startBoard(board, ignoring ? ignoreRules(board) : NO_RULES)
      setTotalFiles(opened.total)
      notify(describeFolder(opened))
    },
    [startBoard],
  )

  /** A canvas from another computer: the same files, laid out as there. */
  const applySessionText = useCallback(
    (text: string) => {
      const kept = sessionRef.current
      const session = readSession(text)
      if (!kept || !session) return
      setViews(session.views)
      lockRef.current = null
      useApp.getState().setCanvasLocked(false)
      const board = nodesRef.current.map((n) => ({ ...n, position: { ...n.position } }))
      const insideOf = (node: FileNodeType) => pathInside(toRef(node))
      const rules = new Map(Object.entries(session.rules).map(([key, hide]) => [`${kept.name}/${key}`, hide]))
      const gone = hiddenIds(rules, board.map(toRef))
      const unplaced = placeAsLeft(board, session.cards, insideOf, (n) => gone.has(n.id))
      useApp.setState({
        fontSizes: Object.fromEntries(board.flatMap((n) => {
          const size = session.fonts[insideOf(n)]
          return size === undefined ? [] : [[n.data.path, size]]
        })),
      })
      startBoard(board, rules, { session, unplaced })
      kept.exists = true
      kept.text = null
      keepSoon()
    },
    [startBoard],
  )

  const syncWithGitHub = useCallback(async () => {
    const { notify } = useApp.getState()
    if (!window.canvas) return
    flushSession()
    notify('Syncing with GitHub…')
    const result = await window.canvas.sync()
    if (!result.ok) return notify(`Not synced: ${result.message}`)
    if (!result.value) return notify(null)
    const { up, down, skipped, canvas, verified, differ, repo } = result.value
    if (canvas) applySessionText(canvas)
    const parts = [
      up === 0 && down === 0 ? `This computer and ${repo} already had the same.` : `Sent to ${repo}: ${up}. Brought here: ${down}.`,
      up > 0 && (verified ? 'GitHub has it now.' : 'GitHub did not confirm what was sent; try again.'),
      canvas && 'The canvas is now as you left it on your other computer.',
      down > 0 && 'Chats brought here are in Claude Code’s /resume list.',
      differ > 0 && `${differ} chat${differ === 1 ? '' : 's'} went on differently on two computers and stayed as they are.`,
      skipped > 0 && `${skipped} chat${skipped === 1 ? ' is' : 's are'} too large for GitHub and stayed here.`,
    ]
    notify(parts.filter(Boolean).join(' '))
  }, [flushSession, applySessionText])

  const openFolder = useCallback(async () => {
    if (!window.canvas) {
      // eslint-disable-next-line no-alert
      alert('Folder loading needs the Electron shell — run `npm start`, not the browser dev server.')
      return
    }
    const { notify } = useApp.getState()
    flushSession()
    try {
      const opened = await window.canvas.openFolder()
      if (!opened) return
      showFolder(opened)
    } catch (error) {
      notify(`Could not open the folder: ${error instanceof Error ? error.message : error}`)
    }
  }, [showFolder, flushSession])

  const reset = useCallback(async () => {
    flushSession()
    if (window.canvas && !(await window.canvas.closeFolder())) return
    resetModels()
    clearPreviewSnapshots()
    trackFolder([])
    resetClaude()
    dropTerminals()
    resetGit()
    setFolder(null)
    openProject(null)
    sessionRef.current = null
    setEmptyFolders([])
    useApp.setState({ fontSizes: {} })
    startBoard(placeByFolder(generateNodes().map(({ id, data }) => ({ id, data: { ...data, ...newCardSize(data.content) } }))))
    setTotalFiles(0)
    useApp.getState().notify(null)
  }, [startBoard, flushSession])

  /** Files were edited, added or deleted on disk. */
  const takeChanges = useCallback(
    (changes: WorkspaceChanges) => {
        const { notify } = useApp.getState()
        // Show the spot that just changed, once the canvas has got there.
        const [first] = changes.changed
        const line = first && firstNewLine(first)
        if (line && useClaude.getState().follow && useClaude.getState().activity === 'working') {
          window.setTimeout(() => {
            const model = peekModel(first.path)
            if (model) editorPool.reveal(model, line)
          }, REVEAL_DELAY_MS)
        }
        recordDiskChanges(changes)
        refreshGitSoon()
        if (changes.changed.length > 0) noteDiskChange(changes.changed[0].path)
        const kept = changes.changed.filter((file) => !acceptFromDisk(file)).map((f) => f.path)
        const lost = changes.removed.filter(isModified)
        if (kept.length + lost.length > 0) {
          const names = [...kept, ...lost].map((path) => path.split(/[\\/]/).pop()).join(', ')
          notify(`${names} changed on disk. Your unsaved edits are kept; saving will ask before overwriting.`)
        }
        for (const file of changes.changed) noteEdit(file.path)
        setNodes((nds) => applyChanges(nds, changes, new Set(lost), layoutRef.current.unplaced, deletedRef.current))
        const before = new Set(nodesRef.current.map((n) => n.data.path))
        const added = changes.changed.filter((f) => !before.has(f.path)).length
        setTotalFiles((total) => total + added - (changes.removed.length - lost.length))
        const gone = changes.removedFolders ?? []
        if (gone.length > 0) setEmptyFolders((folders) => folders.filter((f) => !gone.includes(f)))
    },
    [setNodes],
  )
  // By another program, while the folder is open.
  useEffect(() => window.canvas?.onWorkspaceChanges(takeChanges), [takeChanges])

  // --- Making, renaming and deleting files in the Explorer --------------------
  const startNaming = useCallback((edit: NameEdit | null) => {
    if (edit && !useApp.getState().explorerOpen) useApp.getState().toggleExplorer()
    setNameEdit(edit)
  }, [])

  /** Everything that goes by the name of a file or folder follows it. */
  const applyMoves = useCallback(
    ({ files, folder }: Moved) => {
      if (files.length === 0 && !folder) return
      const byOld = new Map(files.map(({ from, file }) => [from, file]))
      const nameOf = ({ folder, name }: { folder: string; name: string }) => `${folder}/${name}`
      const first = nodesRef.current.find((n) => byOld.has(n.data.path))
      const names = folder
        ? { from: `${folder.from}/`, to: `${folder.to}/` }
        : { from: nameOf(first!.data), to: nameOf(files[0].file) }
      acceptMoves(files)
      nodesRef.current = nodesRef.current.map((n) => {
        const file = byOld.get(n.data.path)
        if (!file) return n
        const { path, folder, name, language, content } = file
        return { ...n, data: { ...n.data, path, folder, name, language, content } }
      })
      setNodes(nodesRef.current)
      rulesRef.current = movedRules(rulesRef.current, names.from, names.to)
      setRules(rulesRef.current)
      const inside = (name: string) => name.slice(name.indexOf('/') + 1)
      remember((memory, root) => movedInMemory(memory, root, inside(names.from), inside(names.to)))
      const place = (path: string) => byOld.get(path)?.path ?? path
      useApp.setState((s) => ({ fontSizes: Object.fromEntries(Object.entries(s.fontSizes).map(([path, size]) => [place(path), size])) }))
      beforeFitRef.current = new Map([...beforeFitRef.current].map(([path, size]) => [place(path), size]))
      setReview((r) => (r.path === null ? r : { ...r, path: place(r.path) }))
      if (folder) {
        setEmptyFolders((folders) => folders.map((f) => (`${f}/`.startsWith(names.from) ? folder.to + f.slice(folder.from.length) : f)))
      }
      refreshGitSoon()
    },
    [setNodes],
  )

  /** A file to go to once it is on the board. */
  const comingRef = useRef<string | null>(null)
  const applyName = useCallback(
    async (edit: NameEdit, name: string): Promise<string | null> => {
      const bridge = window.canvas!.files
      if (edit.kind === 'rename') {
        const result = await bridge.rename(edit.entry, name)
        if (!result.ok) return result.message
        applyMoves(result.value)
      } else if (edit.kind === 'folder') {
        const result = await bridge.newFolder(edit.parent, name)
        if (!result.ok) return result.message
        setEmptyFolders((folders) => [...folders, result.value])
      } else {
        const result = await bridge.newFile(edit.parent, name)
        if (!result.ok) return result.message
        comingRef.current = result.value.path
        absorbChanges([result.value.path])
        takeChanges({ changed: [result.value], removed: [] })
      }
      return null
    },
    [applyMoves, takeChanges],
  )

  const removeEntries = useCallback(
    async (entries: Entry[]) => {
      const { notify } = useApp.getState()
      const result = await window.canvas!.files.delete(entries)
      if (!result.ok) return notify(result.message)
      if (!result.value) return
      const { done, problem } = result.value
      const removed = done.flatMap((d) => d.removed)
      dropEdits(removed)
      absorbChanges(removed)
      takeChanges({ changed: [], removed, removedFolders: done.flatMap((d) => d.removedFolders ?? []) })
      const emptied = done.flatMap((d) => d.emptied ?? [])
      if (emptied.length > 0) setEmptyFolders((folders) => [...new Set([...folders, ...emptied])])
      if (problem) notify(problem)
    },
    [takeChanges],
  )

  // The main process asks before closing a window with unsaved files.
  useEffect(
    () =>
      useApp.subscribe((s, prev) => {
        if (s.unsaved !== prev.unsaved) window.canvas?.reportUnsaved(Object.keys(s.unsaved).length)
      }),
    [],
  )

  const saveCurrent = useCallback(async () => {
    const model = editorPool.focusedModel()
    const selection = nodesRef.current.filter((n) => n.selected)
    const path = model ? pathOfModel(model) : selection.length === 1 ? selection[0].data.path : null
    if (!path) return
    if (isOnDisk(path)) await saveFile(path)
    else useApp.getState().notify('The sample board is not saved anywhere. Open a folder to edit real files.')
  }, [])

  /** Sizes from before the cards were fitted to their files, by path. */
  const beforeFitRef = useRef(new Map<string, CardSize>())
  const fitOn = !!plugins['fit-cards']

  /** Put every visible file back in its folder's grid. Sizes stay, unless cards are fitted to their files. */
  const tidy = useCallback(() => {
    if (useApp.getState().plugins['fit-cards']) {
      const { fontSize, fontSizes } = useApp.getState()
      const before = beforeFitRef.current
      nodesRef.current = nodesRef.current.map((n) => {
        const { path, content, width, height } = n.data
        if (!before.has(path)) before.set(path, { width, height })
        return withSize(n, fitSize(peekModel(path)?.getValue() ?? content, editorPool.metrics(toPx(fontSizes[path] ?? fontSize))))
      })
    }
    const positions = layoutNodes(visibleNow())
    layoutRef.current = { positions, unplaced: new Set(offRef.current) }
    nodesRef.current = nodesRef.current.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position }))
    setNodes(nodesRef.current)
    settlePanels(visibleNow())
    fitBoard(visibleNow())
  }, [setNodes, fitBoard, visibleNow, settlePanels])

  const fittedRef = useRef(false)
  useEffect(() => {
    if (fittedRef.current === fitOn) return
    fittedRef.current = fitOn
    if (!fitOn) {
      const before = beforeFitRef.current
      nodesRef.current = nodesRef.current.map((n) => withSize(n, before.get(n.data.path) ?? DEFAULT_SIZE))
      beforeFitRef.current = new Map()
    }
    tidy()
  }, [fitOn, tidy])

  const selfTest = useCallback(() => {
    const { mode, zoom, settledZoom, setSelfTest, showStats, toggleStats } = useApp.getState()
    // The result is shown in the stats panel.
    if (!showStats) toggleStats()
    setSelfTest(runHitTest(mode, zoom, settledZoom))
  }, [])

  /** When the user, or a command of theirs, last moved the canvas. */
  const movedAtRef = useRef(0)

  // --- A locked canvas ---------------------------------------------------------

  const arrangeView = useCallback(() => {
    const inst = flowRef.current
    const lock = lockRef.current
    if (!inst || !lock) return
    const view = clearView()
    const topLeft = inst.screenToFlowPosition({ x: view.x, y: view.y }, { snapToGrid: false })
    const bottomRight = inst.screenToFlowPosition({ x: view.right, y: view.bottom }, { snapToGrid: false })
    const seen = { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y }
    const items: ArrangeItem[] = [
      ...visibleNow().map((n) => ({ id: `card:${n.id}`, x: n.position.x, y: n.position.y, width: n.data.width, height: n.data.height })),
      ...canvasPanels().map((p) => ({ id: `panel:${p.id}`, ...p.rect })),
    ].filter((item) => shareInside(item, seen) > 0.3)
    const done = arrange(items, view.width / view.height)
    if (!done) return useApp.getState().notify('Nothing is in view to arrange.')
    for (const item of items) {
      const [kind, id] = [item.id.slice(0, item.id.indexOf(':')), item.id.slice(item.id.indexOf(':') + 1)]
      const before = { x: item.x, y: item.y, width: item.width, height: item.height }
      if (kind === 'card' && !lock.cards.has(id)) lock.cards.set(id, { id, ...before })
      if (kind === 'panel' && !lock.panels.has(id)) lock.panels.set(id, before)
    }
    nodesRef.current = nodesRef.current.map((n) => {
      const rect = done.rects.get(`card:${n.id}`)
      return rect ? { ...withSize(n, rect), position: { x: rect.x, y: rect.y } } : n
    })
    setNodes(nodesRef.current)
    for (const [key, rect] of done.rects) if (key.startsWith('panel:')) updatePanel(key.slice(6), { rect })
    const { frame: box } = done
    centreOn(inst, box.x + box.width / 2, box.y + box.height / 2, Math.min(MAX_ZOOM, (view.width / box.width) * 0.98), 300, true)
  }, [setNodes, visibleNow])

  /** What is in view now, to be saved: cards and windows mostly inside it. */
  const inViewNow = useCallback(() => {
    const inst = flowRef.current
    if (!inst) return []
    const view = clearView()
    const topLeft = inst.screenToFlowPosition({ x: view.x, y: view.y }, { snapToGrid: false })
    const bottomRight = inst.screenToFlowPosition({ x: view.right, y: view.bottom }, { snapToGrid: false })
    const seen = { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y }
    return [
      ...visibleNow().map((n) => ({ id: `card:${n.id}`, x: n.position.x, y: n.position.y, width: n.data.width, height: n.data.height })),
      ...canvasPanels().map((p) => ({ id: `panel:${p.id}`, ...p.rect })),
    ].filter((item) => shareInside(item, seen) > 0.3)
  }, [visibleNow])

  /** Keep what is in view as a view of its own, or over saved view `index`. */
  const saveView = useCallback((index?: number) => {
    const where = lookingAt()
    const { views } = useViews.getState()
    const { notify } = useApp.getState()
    if (!where) return
    if (index === undefined && views.length >= MOST_VIEWS) return notify(`There are ${MOST_VIEWS} saved views already. Delete one, or save over one.`)
    const paths = new Map(nodesRef.current.map((n) => [n.id, pathInside(toRef(n))]))
    const clear = clearView()
    const saved: SavedView = {
      name: index === undefined ? freshName(views) : views[index].name, view: where, cards: {}, panels: {},
      aspect: Math.round((clear.width / clear.height) * 1000) / 1000,
    }
    for (const item of inViewNow()) {
      const at = item.id.indexOf(':')
      const [kind, id] = [item.id.slice(0, at), item.id.slice(at + 1)]
      const rect: [number, number, number, number] = [tidyNumber(item.x), tidyNumber(item.y), Math.round(item.width), Math.round(item.height)]
      if (kind === 'card' && paths.has(id)) saved.cards[paths.get(id)!] = rect
      // Terminals too: one that is still there when the view is shown goes back to its place.
      if (kind === 'panel') saved.panels[id] = { x: rect[0], y: rect[1], width: rect[2], height: rect[3] }
    }
    if (Object.keys(saved.cards).length + Object.keys(saved.panels).length === 0) return notify('Nothing is in view to save.')
    setViews(index === undefined ? [...views, saved] : views.map((v, i) => (i === index ? saved : v)))
    const number = index === undefined ? views.length + 1 : index + 1
    notify(`Saved as “${saved.name}”. Alt+${number} brings it back.`)
  }, [lookingAt, inViewNow])

  /**
   * Go to a saved view: the canvas locks, its cards and windows go where they
   * were saved, and anything another view moved goes back. Unlocking puts all back.
   */
  const showView = useCallback((index: number) => {
    const inst = flowRef.current
    const saved = useViews.getState().views[index]
    const store = useApp.getState()
    if (!inst || !saved) return
    if (!store.canvasLocked || !lockRef.current) {
      lockRef.current = { viewport: inst.getViewport(), cards: new Map(), panels: new Map() }
      store.setCanvasLocked(true)
    }
    const lock = lockRef.current
    const byPath = new Map(nodesRef.current.map((n) => [pathInside(toRef(n)), n.id]))
    const cards = new Map<string, Rect>()
    for (const [path, [x, y, width, height]] of Object.entries(saved.cards)) {
      const id = byPath.get(path)
      if (id) cards.set(id, { x, y, width, height })
    }
    const panelRects = new Map(Object.entries(saved.panels).filter(([id]) => getPanel(id)))
    // Another screen, or docked windows taking room: arranged again in the same rows, to fill this view.
    const clear = clearView()
    const aspect = clear.width / clear.height
    const items = [...[...cards].map(([id, r]) => ({ id: `card:${id}`, ...r })), ...[...panelRects].map(([id, r]) => ({ id: `panel:${id}`, ...r }))]
    if (items.length === 0) return store.notify('Nothing of this view is here any more.')
    // Something of it gone, such as a terminal that was closed: arranged again too, so no hole is left.
    const gone = Object.keys(saved.cards).length + Object.keys(saved.panels).length - items.length
    const again = gone > 0 || (saved.aspect && Math.abs(Math.log(aspect / saved.aspect)) > 0.08) ? arrange(items, aspect) : null
    if (again) {
      for (const [key, r] of again.rects) {
        if (key.startsWith('card:')) cards.set(key.slice(5), r)
        else panelRects.set(key.slice(6), r)
      }
    }
    const placed = [...cards.values(), ...panelRects.values()]
    const box = again?.frame ?? {
      x: Math.min(...placed.map((r) => r.x)), y: Math.min(...placed.map((r) => r.y)),
      width: Math.max(...placed.map((r) => r.x + r.width)) - Math.min(...placed.map((r) => r.x)),
      height: Math.max(...placed.map((r) => r.y + r.height)) - Math.min(...placed.map((r) => r.y)),
    }
    // On a smaller or larger screen, text stays as large as when it was saved:
    // the cards and windows take the size of this screen instead.
    const scale = Math.max(0.4, Math.min(2, Math.min(clear.width / box.width, clear.height / box.height) / saved.view.zoom))
    if (Math.abs(Math.log(scale)) > 0.05) {
      const resize = (r: Rect): Rect => ({
        x: box.x + (r.x - box.x) * scale, y: box.y + (r.y - box.y) * scale,
        width: Math.max(120, r.width * scale), height: Math.max(80, r.height * scale),
      })
      for (const [id, r] of cards) cards.set(id, resize(r))
      for (const [id, r] of panelRects) panelRects.set(id, resize(r))
      box.width *= scale
      box.height *= scale
    }
    // Shown again if it was hidden since: it is part of the view.
    const shown = nodesRef.current.filter((n) => cards.has(n.id) && offRef.current.has(n.id) && !attachedRef.current.some((a) => a.id === n.id))
    if (shown.length > 0) setHidden(shown.map((n): Target => ({ kind: 'file', file: toRef(n) })), false)
    nodesRef.current = nodesRef.current.map((n) => {
      const rect = cards.get(n.id)
      if (rect) {
        if (!lock.cards.has(n.id)) lock.cards.set(n.id, { id: n.id, x: n.position.x, y: n.position.y, width: n.data.width, height: n.data.height })
        return { ...withSize(n, rect), position: { x: rect.x, y: rect.y } }
      }
      const was = lock.cards.get(n.id)
      return was ? { ...withSize(n, was), position: { x: was.x, y: was.y } } : n
    })
    setNodes(nodesRef.current)
    for (const panel of usePanels.getState().panels) {
      const rect = panelRects.get(panel.id)
      if (rect) {
        if (!lock.panels.has(panel.id)) lock.panels.set(panel.id, panel.rect)
        updatePanel(panel.id, panel.onCanvas && panel.open ? { rect } : { rect, open: true, onCanvas: true, placed: true })
      } else if (lock.panels.has(panel.id)) updatePanel(panel.id, { rect: lock.panels.get(panel.id)! })
    }
    // Fitted to this view, whatever the size of the screen it was saved on.
    const zoom = Math.min(MAX_ZOOM, (clear.width / box.width) * 0.98, (clear.height / box.height) * 0.98)
    centreOn(inst, box.x + box.width / 2, box.y + box.height / 2, zoom, 300, true)
    const missing = Object.keys(saved.cards).length - cards.size
    if (missing > 0) store.notify(`${missing} file${missing === 1 ? ' of this view is' : 's of this view are'} not in the folder any more.`)
    else if (gone > 0) store.notify(`${gone} window${gone === 1 ? '' : 's'} of this view ${gone === 1 ? 'is' : 'are'} not open; the rest was arranged to fill the view.`)
  }, [setNodes, setHidden])

  // --- Many things at once -----------------------------------------------------
  /** Where a box around things to pick began. */
  const boxStartRef = useRef<{ x: number; y: number; add: boolean } | null>(null)
  const onBoxStart = useCallback((e: React.MouseEvent) => {
    boxStartRef.current = { x: e.clientX, y: e.clientY, add: e.ctrlKey || e.metaKey }
  }, [])
  const onBoxEnd = useCallback((e: React.MouseEvent) => {
    const start = boxStartRef.current
    const inst = flowRef.current
    boxStartRef.current = null
    if (!start || !inst) return
    const a = inst.screenToFlowPosition({ x: start.x, y: start.y }, { snapToGrid: false })
    const b = inst.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false })
    const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
    const inside = canvasPanels().filter((p) => shareInside(p.rect, box) > 0.5).map((p) => p.id)
    setPicked(start.add ? [...usePicked.getState().ids, ...inside] : inside)
  }, [])

  /** Picked windows go along when selected cards are dragged. */
  const cardDragRef = useRef<{ x: number; y: number; panels: Map<string, Rect> } | null>(null)
  const onCardDragStart = useCallback((_e: unknown, node: FileNodeType) => {
    const { ids } = usePicked.getState()
    cardDragRef.current = node.selected && ids.size > 0
      ? { x: node.position.x, y: node.position.y, panels: new Map(canvasPanels().filter((p) => ids.has(p.id)).map((p) => [p.id, p.rect])) }
      : null
  }, [])
  const onCardDrag = useCallback((_e: unknown, node: FileNodeType) => {
    const start = cardDragRef.current
    if (!start) return
    const dx = node.position.x - start.x
    const dy = node.position.y - start.y
    for (const [id, r] of start.panels) updatePanel(id, { rect: { ...r, x: Math.round(r.x + dx), y: Math.round(r.y + dy) } })
  }, [])
  const onCardDragStop = useCallback(() => {
    cardDragRef.current = null
  }, [])

  // And the cards go along when a picked window is dragged by its title bar.
  useEffect(() => {
    let start: { nodes: Map<string, { x: number; y: number }>; panels: Map<string, Rect> } | null = null
    groupMove.current = {
      start: () => {
        const { ids } = usePicked.getState()
        start = {
          nodes: new Map(nodesRef.current.filter((n) => n.selected).map((n) => [n.id, { ...n.position }])),
          panels: new Map(canvasPanels().filter((p) => ids.has(p.id)).map((p) => [p.id, p.rect])),
        }
      },
      move: (dx, dy) => {
        const from = start
        if (!from) return
        if (from.nodes.size > 0) {
          setNodes((nds) => nds.map((n) => {
            const p = from.nodes.get(n.id)
            return p ? { ...n, position: { x: p.x + dx, y: p.y + dy } } : n
          }))
        }
        for (const [id, r] of from.panels) updatePanel(id, { rect: { ...r, x: Math.round(r.x + dx), y: Math.round(r.y + dy) } })
      },
      end: () => {
        start = null
      },
    }
    return () => {
      groupMove.current = null
    }
  }, [setNodes])

  /** Every card and window mostly in view, picked to move together. */
  const selectInView = useCallback(() => {
    const ids = new Set<string>()
    const panels: string[] = []
    for (const item of inViewNow()) {
      const at = item.id.indexOf(':')
      if (item.id.startsWith('card:')) ids.add(item.id.slice(at + 1))
      else panels.push(item.id.slice(at + 1))
    }
    setNodes((nds) => nds.map((n) => (!!n.selected === ids.has(n.id) ? n : { ...n, selected: ids.has(n.id) })))
    setPicked(panels)
    useApp.getState().notify(`${ids.size + panels.length} picked. Drag one of them to move them all.`)
  }, [inViewNow, setNodes])

  const setLocked = useCallback((locked: boolean) => {
    const inst = flowRef.current
    const store = useApp.getState()
    if (locked === store.canvasLocked || !inst) return
    if (locked) {
      lockRef.current = { viewport: inst.getViewport(), cards: new Map(), panels: new Map() }
      store.setCanvasLocked(true)
      if (store.preferences.arrangeOnLock) arrangeView()
      return
    }
    const lock = lockRef.current
    lockRef.current = null
    store.setCanvasLocked(false)
    if (!lock) return
    nodesRef.current = nodesRef.current.map((n) => {
      const was = lock.cards.get(n.id)
      return was ? { ...withSize(n, was), position: { x: was.x, y: was.y } } : n
    })
    setNodes(nodesRef.current)
    for (const [id, rect] of lock.panels) if (getPanel(id)) updatePanel(id, { rect })
    void inst.setViewport(lock.viewport, { duration: 300 })
  }, [arrangeView, setNodes])

  // --- Windows attached to the screen ----------------------------------------
  const workAreaRef = useRef<HTMLDivElement | null>(null)
  const [dockWidths, setDockWidths] = useState<PanelWidths>(storedWidths)
  useEffect(() => {
    const timer = window.setTimeout(() => storeWidths(dockWidths), 300)
    return () => window.clearTimeout(timer)
  }, [dockWidths])
  const setDockWidth = useCallback(
    (side: keyof PanelWidths, width: number) => setDockWidths((widths) => ({ ...widths, [side]: width })),
    [],
  )
  const panels = usePanels((s) => s.panels)
  const installedPlugins = usePlugins((s) => s.installed)
  const allowedPlugins = usePlugins((s) => s.allowed)
  const isOn = (panel: Panel) => {
    if (panel.kind !== 'plugin') return !!plugins[PANEL_PLUGINS[panel.kind]]
    const plugin = installedPlugins.find((p) => p.id === panel.plugin)
    return !!plugin?.panel && isRunning(plugin, allowedPlugins)
  }
  const shownPanels = panels.filter((p) => p.open && isOn(p))
  const claudeOpen = shownPanels.some((p) => p.kind === 'claude')
  const rightWide = shownPanels.some((p) => !p.onCanvas && p.placement.dock === 'right')
  useEffect(() => {
    if (rightWide) setDockWidths((widths) => (widths.right === INITIAL_WIDTHS.right ? { ...widths, right: WIDE_DOCK } : widths))
  }, [rightWide])

  /** Put a panel in front of the user, wherever it is. */
  /** A window on the canvas, moved to the middle of the view; no larger than the view. */
  const bringHere = useCallback((id: string) => {
    const panel = getPanel(id)
    const inst = flowRef.current
    if (!panel || !inst) return
    const view = clearView()
    const zoom = inst.getViewport().zoom
    const centre = inst.screenToFlowPosition({ x: view.x + view.width / 2, y: view.y + view.height / 2 }, { snapToGrid: false })
    const width = Math.round(Math.min(panel.rect.width, (view.width * 0.9) / zoom))
    const height = Math.round(Math.min(panel.rect.height, (view.height * 0.9) / zoom))
    updatePanel(id, { open: true, rect: { x: Math.round(centre.x - width / 2), y: Math.round(centre.y - height / 2), width, height } })
    raisePanel(id)
  }, [])

  const showPanel = useCallback((id: string) => {
    updatePanel(id, { open: true, ...(id === PREVIEW_PANEL ? { kept: true } : {}) })
    const panel = getPanel(id)
    const inst = flowRef.current
    if (!panel) return
    if (panel.onCanvas && inst) {
      // Locked, the view stays: the window comes to it instead.
      if (useApp.getState().canvasLocked) {
        bringHere(id)
        activatePanel(id)
        return
      }
      const view = clearView()
      const { x, y, width, height } = panel.rect
      const zoom = Math.min(1, (view.width / width) * 0.9, (view.height / height) * 0.9)
      movedAtRef.current = Date.now()
      centreOn(inst, x + width / 2, y + height / 2, zoom, 300)
      activatePanel(id)
      return
    }
    raisePanel(id)
    // Once it is in the page.
    window.setTimeout(() => {
      if (panel.kind === 'claude') claudeTerminal().focus()
      else if (panel.kind === 'terminal') terminalView(panel.number!)?.focus()
    })
  }, [bringHere])

  const closePanel = useCallback(async (id: string) => {
    const panel = getPanel(id)
    if (!panel) return
    if (panel.kind === 'terminal') {
      if (await endTerminal(panel.number!)) removePanel(id)
    } else updatePanel(id, { open: false })
    activatePanel(null)
  }, [])

  const togglePanel = useCallback(
    (id: string) => {
      if (getPanel(id)?.open) void closePanel(id)
      else showPanel(id)
    },
    [closePanel, showPanel],
  )

  // --- Plugins ---------------------------------------------------------------
  useEffect(startPlugins, [])
  useEffect(listenForTabs, [])
  const [pluginDialog, setPluginDialog] = useState<'create' | 'install' | null>(null)
  const closePluginDialog = useCallback(() => setPluginDialog(null), [])
  useEffect(() => {
    for (const { id, name } of installedPlugins) {
      const panel = getPanel(pluginPanel(id))
      if (panel && panel.title !== name) updatePanel(panel.id, { title: name })
    }
  }, [installedPlugins])

  const openPluginPanel = useCallback(
    (id: string) => {
      const plugin = usePlugins.getState().installed.find((p) => p.id === id)
      if (plugin?.panel) showPanel(needPluginPanel(plugin))
    },
    [showPanel],
  )
  const editPluginWithClaude = useCallback((plugin: PluginInfo) => showPanel(addTerminal(plugin).id), [showPanel])

  /** On right away: the user just asked for it, and was told what it may do. */
  const turnOnNew = useCallback(
    (result: Outcome<string>): PluginInfo => {
      if (!result.ok) throw new Error(result.message)
      const plugin = usePlugins.getState().installed.find((p) => p.id === result.value)
      if (!plugin) throw new Error('The new plugin could not be found in the plugins folder.')
      allowPlugin(plugin)
      openPluginPanel(plugin.id)
      return plugin
    },
    [openPluginPanel],
  )
  const createPlugin = useCallback(
    async (name: string, request: string, withClaude: boolean) => {
      const plugin = turnOnNew(await window.canvas!.plugins.create(name, request))
      if (withClaude) editPluginWithClaude(plugin)
    },
    [turnOnNew, editPluginWithClaude],
  )
  const installPlugin = useCallback(async (address: string | null): Promise<boolean> => {
    const bridge = window.canvas!.plugins
    const result = await (address === null ? bridge.installFolder() : bridge.install(address))
    if (!result.ok) throw new Error(result.message)
    return result.value !== null
  }, [])

  const newTerminal = useCallback(() => showPanel(addTerminal().id), [showPanel])

  /** All terminals at once; what runs in them goes on while they are hidden. */
  const toggleTerminals = useCallback(() => {
    const terminals = usePanels.getState().panels.filter((p) => p.kind === 'terminal')
    if (terminals.length === 0) return newTerminal()
    const open = !terminals.some((p) => p.open)
    for (const { id } of terminals) updatePanel(id, { open })
    if (open) showPanel(terminals[terminals.length - 1].id)
  }, [newTerminal, showPanel])

  const toCanvas = useCallback(
    (id: string) => {
      const panel = getPanel(id)
      const inst = flowRef.current
      if (!panel || !inst) return
      if (!panel.placed) {
        const view = clearView()
        const near = inst.screenToFlowPosition({ x: view.x + view.width / 2, y: view.y + view.height / 2 }, { snapToGrid: false })
        const [root] = computeFolderRegions(visibleNow().map(toItem), new Map())
        const others = canvasPanels().map((p) => p.rect)
        updatePanel(id, { placed: true, rect: besideBoard(root ?? null, others, panel.rect, near) })
      }
      updatePanel(id, { onCanvas: true })
      // After the canvas has taken the room of the window that was docked.
      requestAnimationFrame(() => requestAnimationFrame(() => showPanel(id)))
    },
    [showPanel, visibleNow],
  )

  const toScreen = useCallback(
    (id: string) => {
      updatePanel(id, { onCanvas: false })
      activatePanel(null)
      showPanel(id)
    },
    [showPanel],
  )

  const preview = useCallback(
    (url: string) => {
      openInPreview(url)
      showPanel(PREVIEW_PANEL)
    },
    [showPanel],
  )

  useEffect(() => {
    if (!plugins['claude-code'] && useClaude.getState().status !== 'off') stopClaude()
  }, [plugins])

  const [review, setReview] = useState<{ path: string | null; placement: Placement | null; z: number }>({
    path: null, placement: null, z: 0,
  })
  const showReview = useCallback((path: string | null) => {
    const area = workAreaRef.current?.getBoundingClientRect()
    setReview((r) => {
      if (path === null || !area) return { ...r, path: null }
      const width = Math.min(1200, area.width * 0.86)
      const height = Math.min(760, area.height * 0.8)
      const centred = { x: (area.width - width) / 2, y: (area.height - height) / 2, width, height }
      return {
        path,
        placement: r.placement ?? floatAt(centred, area),
        // Stepping to another file in the open window is no reason to raise it.
        z: r.path === null ? ++front.current : r.z,
      }
    })
  }, [])
  useEffect(startHighlights, [])

  const [gitHubOpen, setGitHubOpen] = useState(false)
  const openGitHub = useCallback(() => setGitHubOpen(true), [])
  const closeGitHub = useCallback(() => setGitHubOpen(false), [])
  const toggleGit = useCallback(() => {
    setGitWindow((g) => ({ ...g, open: !g.open, z: g.open ? g.z : ++front.current }))
    setDockWidths((widths) => (widths.left === INITIAL_WIDTHS.left ? { ...widths, left: GIT_WIDTH } : widths))
  }, [])
  useEffect(startGit, [])

  const raise = useCallback((id: string) => {
    if (id === GIT_WINDOW) {
      setGitWindow((g) => (g.z === front.current ? g : { ...g, z: ++front.current }))
      return
    }
    if (id === REVIEW_WINDOW) {
      setReview((r) => (r.z === front.current ? r : { ...r, z: ++front.current }))
      return
    }
    if (getPanel(id)) {
      raisePanel(id)
      return
    }
    setAttached((list) => {
      const window = list.find((a) => a.id === id)
      if (!window || window.z === front.current) return list
      const z = ++front.current
      return list.map((a) => (a === window ? { ...a, z } : a))
    })
  }, [])

  const focusNode = useCallback((id: string) => {
    const inst = flowRef.current
    const file = filesRef.current.find((f) => f.id === id)
    if (attachedRef.current.some((a) => a.id === id)) {
      raise(id)
      editorPool.focusDedicated(windowOwner(id))
      return
    }
    if (file) remember((memory, root) => learnUsed(memory, root, pathInside(file)))
    if (file && offRef.current.has(id)) setHidden([{ kind: 'file', file }], false)
    const node = nodesRef.current.find((n) => n.id === id)
    if (!inst || !node) return
    const zoom = Math.max(inst.getZoom(), 0.8)
    // Of a card too tall for the view, the start of the file rather than its middle.
    const room = clearView().height / zoom
    const centreY = node.position.y + Math.min(node.data.height / 2, room / 2 - FILE_GAP)
    centreOn(inst, node.position.x + node.data.width / 2, centreY, zoom, 300)
    setNodes((nds) =>
      nds.map((n) => (!!n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })),
    )
  }, [setNodes, setHidden, raise])

  const attach = useCallback(
    (id: string) => {
      const inst = flowRef.current
      const area = workAreaRef.current?.getBoundingClientRect()
      const node = nodesRef.current.find((n) => n.id === id)
      const windows = attachedRef.current
      if (!inst || !area || !node || windows.some((a) => a.id === id)) return
      const { x, y } = inst.flowToScreenPosition(node.position)
      const zoom = inst.getZoom()
      const card = offRef.current.has(id)
        ? null
        : { x: x - area.x, y: y - area.y, width: nodeWidth(node) * zoom, height: nodeHeight(node) * zoom }
      applyRules(rulesRef.current, [
        ...windows,
        { id, placement: firstPlacement(card, area, windows.length), z: ++front.current },
      ])
    },
    [applyRules],
  )

  /** How much of a card is inside the view, from 0 to 1. */
  const visibleShare = useCallback((node: FileNodeType) => {
    const inst = flowRef.current
    const view = clearView()
    if (!inst) return 0
    const { x, y } = inst.flowToScreenPosition(node.position)
    const width = nodeWidth(node) * inst.getZoom()
    const height = nodeHeight(node) * inst.getZoom()
    const across = Math.min(x + width, view.right) - Math.max(x, view.left)
    const down = Math.min(y + height, view.bottom) - Math.max(y, view.top)
    return (Math.max(0, across) * Math.max(0, down)) / (width * height)
  }, [])

  /** Back to its place on the canvas, also when its folder was hidden meanwhile. */
  const detach = useCallback(
    (id: string) => {
      const file = filesRef.current.find((f) => f.id === id)
      const rest = attachedRef.current.filter((a) => a.id !== id)
      applyRules(file ? withHidden(rulesRef.current, [{ kind: 'file', file }], false) : rulesRef.current, rest)
      const node = nodesRef.current.find((n) => n.id === id)
      if (!node) return
      if (visibleShare(node) > 0) setNodes((nds) => nds.map((n) => (!!n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })))
      else focusNode(id)
    },
    [applyRules, setNodes, focusNode, visibleShare],
  )

  const place = useCallback(
    (id: string, placement: Placement) => {
      if (getPanel(id)) updatePanel(id, { placement })
      else if (id === REVIEW_WINDOW) setReview((r) => ({ ...r, placement }))
      else if (id === GIT_WINDOW) setGitWindow((g) => ({ ...g, placement }))
      else setAttached((list) => list.map((a) => (a.id === id ? { ...a, placement } : a)))
    },
    [],
  )
  const dock = useCallback(
    (id: string, side: Side | null) => {
      const panel = getPanel(id)
      if (panel) {
        updatePanel(id, { placement: { ...panel.placement, dock: side } })
        return
      }
      if (id === GIT_WINDOW) {
        setGitWindow((g) => ({ ...g, placement: { ...g.placement, dock: side } }))
        return
      }
      if (id === REVIEW_WINDOW) {
        setReview((r) => (r.placement ? { ...r, placement: { ...r.placement, dock: side } } : r))
        return
      }
      setAttached((list) =>
        list.map((a) => (a.id === id ? { ...a, placement: { ...a.placement, dock: side } } : a)),
      )
    },
    [],
  )

  // --- Claude's edits -------------------------------------------------------
  const touched = useClaude((s) => s.touched)
  const followedRef = useRef(0)
  // What Claude works on is worth seeing, also when it was ignored before.
  useEffect(() => {
    const file = touched && filesRef.current.find((f) => f.path === touched.path)
    if (!file) return
    const path = pathInside(file)
    if (offRef.current.has(file.id) && ignoredPaths().includes(path)) setHidden([{ kind: 'file', file }], false)
    remember((memory, root) => learnUsed(memory, root, path))
  }, [touched, explorerFiles, setHidden])
  const pauseFollowing = useCallback(() => {
    movedAtRef.current = Date.now()
  }, [])
  // Again when files arrive: a new one is only on the board once it is written.
  useEffect(() => {
    const inst = flowRef.current
    if (!inst || !touched || touched.n === followedRef.current) return
    const file = explorerFiles.find((f) => f.path === touched.path)
    if (!file) return
    followedRef.current = touched.n
    const node = nodesRef.current.find((n) => n.id === file.id)
    if (!node || offRef.current.has(file.id) || !useClaude.getState().follow) return
    if (Date.now() - movedAtRef.current < FOLLOW_PAUSE_MS) return
    const zoom = inst.getZoom()
    if (zoom >= useApp.getState().previewThreshold && visibleShare(node) > 0.6) return
    // Not selected: that would change what the user is pointing Claude to.
    void inst.setCenter(node.position.x + nodeWidth(node) / 2, node.position.y + nodeHeight(node) / 2, {
      zoom: Math.max(zoom, 0.8),
      duration: 300,
    })
  }, [touched, explorerFiles, visibleShare])

  const openPath = useCallback(
    (path: string) => {
      const file = filesRef.current.find((f) => f.path === path)
      if (file) focusNode(file.id)
    },
    [focusNode],
  )

  useEffect(() => {
    const file = explorerFiles.find((f) => f.path === comingRef.current)
    if (!file) return
    comingRef.current = null
    focusNode(file.id)
  }, [explorerFiles, focusNode])

  const focusFolder = useCallback(
    (path: string) => {
      const inside = (n: FileNodeType) => n.data.folder === path || n.data.folder.startsWith(`${path}/`)
      if (!visibleNow().some(inside)) setHidden([{ kind: 'folder', path }], false)
      const shown = computeFolderRegions(visibleNow().map(toItem), new Map())
      // A folder chain can fold differently in the Explorer than on the board.
      const region =
        shown.find((r) => r.path === path) ??
        shown.find((r) => path.startsWith(`${r.path}/`) || r.path.startsWith(`${path}/`))
      if (region) focusRegion(region)
    },
    [focusRegion, setHidden, visibleNow],
  )

  const selected = nodes.filter((n) => n.selected)
  const selectedId = selected.length === 1 ? selected[0].id : null
  const unsaved = useApp((s) => s.unsaved)
  const picked = usePreview((s) => s.picked)
  const selectedPaths = selected.map((n) => n.data.path).join('\0')
  useEffect(() => {
    window.canvas?.claude.setBoard({
      selected: selectedPaths ? selectedPaths.split('\0') : [],
      unsaved: Object.keys(unsaved),
      element: picked && describePicked(picked.url, picked.element),
    })
  }, [selectedPaths, unsaved, picked])

  const setNodeSize = useCallback(
    (id: string, width: number, height: number) => {
      setNodes((nds) =>
        nds.map((n) =>
          n.id === id && (n.data.width !== width || n.data.height !== height)
            ? { ...n, data: { ...n.data, width, height } }
            : n,
        ),
      )
    },
    [setNodes],
  )

  const hiddenRef = useRef(hidden)
  hiddenRef.current = hidden
  useEffect(() => {
    const asTargets = (ids: string[]) =>
      filesRef.current.filter((f) => ids.includes(f.id)).map((file): Target => ({ kind: 'file', file }))
    setPluginBoard({
      files: () =>
        filesRef.current.map((f) => ({
          id: f.id, path: pathInside(f), full: f.path, language: f.language, hidden: hiddenRef.current.has(f.id),
        })),
      content: (id) => nodesRef.current.find((n) => n.id === id)?.data.content ?? '',
      selection: () => {
        const ids = new Set(nodesRef.current.filter((n) => n.selected).map((n) => n.id))
        return filesRef.current.filter((f) => ids.has(f.id)).map(pathInside)
      },
      select: (ids) => {
        const wanted = new Set(ids)
        setNodes((nds) => nds.map((n) => (!!n.selected === (wanted.has(n.id) && !offRef.current.has(n.id)) ? n : { ...n, selected: wanted.has(n.id) && !offRef.current.has(n.id) })))
      },
      focus: focusNode,
      setHidden: (ids, hide) => applyRules(withHidden(rulesRef.current, asTargets(ids), hide)),
      openPanel: openPluginPanel,
      closePanel: (id) => void closePanel(pluginPanel(id)),
    })
  }, [setNodes, focusNode, applyRules, openPluginPanel, closePanel])
  useEffect(() => {
    const paths = new Set(selectedPaths.split('\0'))
    emit({ event: 'selection', value: filesRef.current.filter((f) => paths.has(f.path)).map(pathInside) })
  }, [selectedPaths])
  useEffect(() => emit({ event: 'files' }), [explorerFiles])

  const pluginActions = useMemo(
    (): PluginActions => ({
      create: () => setPluginDialog('create'),
      install: () => setPluginDialog('install'),
      addExample: (id) =>
        void window.canvas!.plugins.addExample(id).then(turnOnNew).catch((error: Error) => useApp.getState().notify(error.message)),
      openPanel: openPluginPanel,
      editWithClaude: editPluginWithClaude,
      openOnCanvas: (id) =>
        void (flushSession(), window.canvas!.plugins.open(id)).then((result) => {
          if (!result.ok) useApp.getState().notify(result.message)
          else if (result.value) showFolder(result.value)
        }),
      update: async ({ id, name }) => {
        const result = await window.canvas!.plugins.update(id)
        const { notify } = useApp.getState()
        if (!result.ok) notify(`${name} could not be updated: ${result.message}`)
        else notify(result.value === null ? `${name} is up to date.` : `${name} is updated${result.value ? ` to ${result.value}` : ''}.`)
      },
    }),
    [turnOnNew, openPluginPanel, editPluginWithClaude, showFolder, flushSession],
  )

  const openFar = useCallback(
    ({ kind, id }: FarTarget) => {
      if (kind === 'card') focusNode(id)
      else if (kind === 'folder') focusFolder(id)
      else showPanel(id)
    },
    [focusNode, focusFolder, showPanel],
  )

  // The part of the canvas between the side panels.
  const [clearEl, setClearEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!clearEl) return
    const measure = () => {
      const canvas = clearEl.parentElement!
      const left = clearEl.offsetLeft
      useCovered.setState({ left, right: canvas.clientWidth - left - clearEl.offsetWidth })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(clearEl)
    observer.observe(clearEl.parentElement!)
    return () => observer.disconnect()
  }, [clearEl])

  const nodeActions = useMemo(
    () => ({ setNodeSize, attach, review: showReview }),
    [setNodeSize, attach, showReview],
  )

  const runAction = useCallback(
    (action: string) => {
      const store = useApp.getState()
      const inst = flowRef.current
      if (action.startsWith('plugin:')) {
        store.togglePlugin(action.slice('plugin:'.length))
        return
      }
      if (action.startsWith('plugin-panel:')) {
        openPluginPanel(action.slice('plugin-panel:'.length))
        return
      }
      if (action.startsWith('view:')) {
        showView(Number(action.slice('view:'.length)) - 1)
        return
      }
      if (action.startsWith('pref:')) {
        const [key, value] = action.slice('pref:'.length).split(':') as [keyof Preferences, string | undefined]
        if (key === 'folderColors') store.setPreference('folderColors', value as FolderColors)
        else if (key in store.preferences) store.setPreference(key, !store.preferences[key] as never)
        return
      }
      if (action.startsWith('plugin-command:')) {
        const [frame, ...id] = action.slice('plugin-command:'.length).split(' ')
        runCommand(frame, id.join(' '), [])
        return
      }
      switch (action as AppAction) {
        case 'create-plugin':
          if (window.canvas) setPluginDialog('create')
          break
        case 'ignored-files':
          if (store.plugins['auto-ignore']) setIgnoreOpen(true)
          break
        case 'open-folder':
          void openFolder()
          break
        case 'reset':
          void reset()
          break
        case 'save':
          void saveCurrent()
          break
        case 'save-all':
          void saveAll()
          break
        case 'save-all-and-close':
          void saveAll().then((saved) => {
            if (saved) window.canvas?.windowControl?.('close')
          })
          break
        case 'tidy':
          tidy()
          break
        case 'hide-selected': {
          const ids = new Set(nodesRef.current.filter((n) => n.selected).map((n) => n.id))
          const files = filesRef.current.filter((f) => ids.has(f.id))
          if (files.length > 0) setHidden(files.map((file) => ({ kind: 'file', file })), true)
          break
        }
        case 'attach-selected': {
          const picked = nodesRef.current.filter((n) => n.selected)
          if (picked.length === 1) attach(picked[0].id)
          break
        }
        case 'font-reset':
          useApp.setState({ fontSizes: {} })
          break
        case 'new-file':
        case 'new-folder': {
          const root = sessionRef.current?.name
          if (root) startNaming({ kind: action === 'new-file' ? 'file' : 'folder', parent: root })
          break
        }
        case 'show-hidden':
          applyRules(NO_RULES)
          break
        case 'hidden-menu':
          setHiddenMenu((open) => !open)
          break
        case 'quit':
          window.close()
          break
        case 'toggle-explorer':
          store.toggleExplorer()
          break
        case 'toggle-git':
          if (window.canvas) toggleGit()
          break
        case 'open-github':
          if (window.canvas) openGitHub()
          break
        case 'toggle-claude':
          if (store.plugins['claude-code']) togglePanel(CLAUDE_PANEL)
          break
        case 'toggle-terminal':
          if (window.canvas && store.plugins.terminal) toggleTerminals()
          break
        case 'new-terminal':
          if (window.canvas && store.plugins.terminal) newTerminal()
          break
        case 'toggle-preview':
          if (window.canvas && store.plugins['web-preview']) togglePanel(PREVIEW_PANEL)
          break
        case 'reload':
          if (!reloadFocusedPage()) window.location.reload()
          break
        case 'toggle-plugins':
          store.togglePluginsPanel()
          break
        case 'toggle-stats':
          store.toggleStats()
          break
        case 'toggle-theme':
          store.toggleTheme()
          break
        case 'sync-github':
          void syncWithGitHub()
          break
        case 'toggle-lock':
          setLocked(!store.canvasLocked)
          break
        case 'select-in-view':
          selectInView()
          break
        case 'save-view':
          saveView()
          break
        case 'views-menu':
          setViewsMenu((open) => !open)
          break
        case 'arrange-view':
          if (!store.canvasLocked) {
            // Locking is what keeps the way back.
            if (!store.preferences.arrangeOnLock) {
              setLocked(true)
              arrangeView()
            } else setLocked(true)
          } else arrangeView()
          break
        case 'zoom-in':
          if (store.canvasLocked) break
          void inst?.zoomIn({ duration: 150 })
          break
        case 'zoom-out':
          if (store.canvasLocked) break
          void inst?.zoomOut({ duration: 150 })
          break
        case 'fit-view':
          if (store.canvasLocked) break
          fitBoard(visibleNow())
          break
        case 'zoom-reset':
          if (store.canvasLocked) break
          void inst?.zoomTo(1, { duration: 150 })
          break
        case 'mode-naive':
          store.setMode('naive')
          break
        case 'mode-counter':
          store.setMode('counter')
          break
        case 'mode-overlay':
          store.setMode('overlay')
          break
        case 'self-test':
          selfTest()
          break
        case 'shortcuts':
          setShortcutsOpen((open) => !open)
          break
      }
    },
    [openFolder, reset, selfTest, fitBoard, saveCurrent, tidy, setHidden, applyRules, visibleNow, attach, togglePanel, toggleTerminals, newTerminal, toggleGit, openGitHub, openPluginPanel, startNaming, setLocked, arrangeView, syncWithGitHub],
  )

  // --- Right-click menus ----------------------------------------------------
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const boardOps = (): BoardOps => ({
      files: explorerFiles,
      hidden,
      attached: new Map(attached.map((a) => [a.id, a.placement.dock])),
      attach,
      detach,
      dock,
      hide: (targets) => setHidden(targets, true),
      show: (targets) => setHidden(targets, false),
      showOnly,
      focusFile: focusNode,
      focusFolder,
      review: showReview,
      run: runAction,
      disk: folder === null ? null : {
        create: (kind, parent) => startNaming({ kind, parent }),
        rename: (entry) => startNaming({ kind: 'rename', entry }),
        remove: (entries) => void removeEntries(entries),
      },
  })
  const panelOps = () => ({ ...boardOps(), toCanvas, toScreen, bringHere, goTo: showPanel, close: (id: string) => void closePanel(id) })

  /** For a button in the toolbar: what it shows, and what can be done with it. */
  const toolbarMenu = (which: string): ContextMenuState['groups'] => {
    const ops = panelOps()
    const store = useApp.getState()
    if (which === 'claude' || which === 'preview') {
      const panel = getPanel(which === 'claude' ? CLAUDE_PANEL : PREVIEW_PANEL)
      return panel ? panelMenu(panel, ops) : panelsMenu(runAction)
    }
    if (which === 'terminal') {
      const terminals = usePanels.getState().panels.filter((p) => p.kind === 'terminal')
      const one = (p: Panel) => [
        { label: `${p.title}: Show`, run: () => ops.goTo(p.id) },
        ...(p.onCanvas ? [{ label: `${p.title}: Bring Into View`, run: () => ops.bringHere(p.id) }, { label: `${p.title}: Attach to Screen`, run: () => ops.toScreen(p.id) }]
          : [{ label: `${p.title}: Move to Canvas`, run: () => ops.toCanvas(p.id) }]),
        { label: `${p.title}: Close`, run: () => ops.close(p.id) },
      ]
      return [...terminals.map(one), [{ label: 'New Terminal', run: () => runAction('new-terminal'), shortcut: 'Ctrl+Shift+T' }]]
    }
    if (which === 'lock') {
      const { views } = useViews.getState()
      return [
        [
          { label: store.canvasLocked ? 'Unlock Canvas' : 'Lock Canvas', run: () => runAction('toggle-lock'), shortcut: 'Ctrl+Shift+K' },
          { label: 'Arrange What Is in View', run: () => runAction('arrange-view') },
          { label: 'Arrange When Locking', run: () => runAction('pref:arrangeOnLock'), checked: store.preferences.arrangeOnLock },
        ],
        [{ label: 'Save This View', run: () => runAction('save-view') }, { label: 'Saved Views…', run: () => runAction('views-menu') }],
        views.map((view, index) => ({ label: view.name, run: () => runAction(`view:${index + 1}`), shortcut: `Alt+${index + 1}` })),
      ]
    }
    if (which === 'hidden') {
      return [[
        { label: 'Hide and Show Folders…', run: () => runAction('hidden-menu'), shortcut: 'Ctrl+Shift+H' },
        { label: 'Show All Hidden Files', run: () => runAction('show-hidden'), shortcut: 'Shift+H' },
      ]]
    }
    return panelsMenu(runAction)
  }

  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    const target = e.target as Element
    if (target.closest('.modal-backdrop')) return
    const ops = boardOps()
    const open = (groups: ContextMenuState['groups']) => setMenu({ x: e.clientX, y: e.clientY, groups })

    const key = target.closest<HTMLElement>('.explorer__row')?.dataset.key
    if (key) {
      const file = key.startsWith('f:') && explorerFiles.find((f) => f.id === key.slice(2))
      open(file ? filesMenu([file], ops) : folderMenu(key.slice(2), ops))
      return
    }
    const panelId =
      target.closest<HTMLElement>('.canvas-panel')?.dataset.panel ??
      target.closest<HTMLElement>('.screen-window')?.dataset.window
    const panel = panelId ? getPanel(panelId) : undefined
    if (panel) {
      if (target.closest('input')) return open([textMenu()])
      return open(panelMenu(panel, panelOps()))
    }
    if (target.closest(`.screen-window[data-window="${GIT_WINDOW}"]`) && !target.closest('textarea, input')) {
      return open([dockItems(gitWindow.placement.dock, ops, GIT_WINDOW)])
    }
    if (target.closest(`.screen-window[data-window="${REVIEW_WINDOW}"]`)) {
      return open(reviewMenu(review.placement?.dock ?? null, ops, REVIEW_WINDOW))
    }
    const toolbar = target.closest<HTMLElement>('.menubar [data-menu]')?.dataset.menu
    if (toolbar) return open(toolbarMenu(toolbar))
    const editor = target.closest('.monaco-editor')
    if (!editor && target.closest('textarea, input:not([type="range"])')) return open([textMenu()])
    if (target.closest('.explorer__list')) return open(boardMenu(ops))
    const windowId = target.closest<HTMLElement>('.screen-window')?.dataset.window
    const windowFile = windowId && explorerFiles.find((f) => f.id === windowId)
    if (windowFile) {
      if (editor) editorPool.focusAt(editor)
      const groups = filesMenu([windowFile], ops)
      return open(editor ? [textMenu(), ...groups] : groups)
    }
    const inst = flowRef.current
    if (!inst || !target.closest('.canvas-wrap')) return open(panelsMenu(runAction))
    if (target.closest('.stats, .canvas-minimap')) return open(panelsMenu(runAction))
    if (target.closest('.notice, .react-flow__panel')) return open(boardMenu(ops))

    const pad = target.closest<HTMLElement>('.far-pad')?.dataset
    const farPanel = pad?.kind === 'panel' ? getPanel(pad.id!) : undefined
    if (farPanel) return open(panelMenu(farPanel, panelOps()))
    const label =
      pad?.kind === 'folder' ? pad.id : target.closest<HTMLElement>('.folder-region__label')?.parentElement?.dataset.folder
    if (label) return open(folderMenu(label, ops))
    // By position: on a large board most cards have no element of their own.
    const { x, y } = inst.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false })
    const card = pad?.kind === 'card' ? visible.find((n) => n.id === pad.id) : nodeAt(visible, x, y)
    if (card) {
      if (editor) editorPool.focusAt(editor)
      if (!card.selected) {
        setNodes((nds) =>
          nds.map((n) => (!!n.selected === (n.id === card.id) ? n : { ...n, selected: n.id === card.id })),
        )
      }
      const ids = new Set(card.selected ? selected.map((n) => n.id) : [card.id])
      const groups = filesMenu(explorerFiles.filter((f) => ids.has(f.id)), ops)
      return open(editor ? [textMenu(), ...groups] : groups)
    }
    // The innermost folder; the outermost one is simply the board.
    const folder = regionsOn
      ? regions
          .slice(1)
          .reverse()
          .find((r) => x >= r.x && y >= r.y && x <= r.x + r.width && y <= r.y + r.height)
      : undefined
    open(folder ? [...folderMenu(folder.path, ops), ...boardMenu(ops)] : boardMenu(ops))
  }

  // Actions triggered by the native Electron menu.
  useEffect(() => {
    const unsubscribe = window.canvas?.onMenuAction?.((action) => runAction(action))
    return () => unsubscribe?.()
  }, [runAction])

  // In-app keyboard shortcuts (mirrors the menus).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as Element | null
      if (el?.closest?.('input, textarea, [contenteditable="true"], .monaco-editor')) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      // In Electron the native application menu owns every modifier shortcut
      // (accelerators fire in the main process); avoid double-toggling here.
      if (mod && window.canvas?.onMenuAction) return
      if (mod && e.shiftKey && key === 'r') {
        e.preventDefault()
        runAction('reset')
        return
      }
      if (mod && e.shiftKey && key === 'p') {
        e.preventDefault()
        runAction('toggle-plugins')
        return
      }
      if (mod && e.shiftKey && key === 'l') {
        e.preventDefault()
        runAction('toggle-theme')
        return
      }
      if (mod && key === 'o') {
        e.preventDefault()
        runAction('open-folder')
        return
      }
      if (mod && key === 'j') {
        e.preventDefault()
        runAction('toggle-claude')
        return
      }
      if (e.altKey && !mod && /^Digit[1-9]$/.test(e.code) && useViews.getState().views.length > 0) {
        const index = Number(e.code.slice(5)) - 1
        if (index < useViews.getState().views.length) {
          e.preventDefault()
          runAction(`view:${index + 1}`)
          return
        }
      }
      if (mod && e.shiftKey && key === 'h') {
        e.preventDefault()
        runAction('hidden-menu')
        return
      }
      if (mod && key === 'b') {
        e.preventDefault()
        runAction('toggle-explorer')
        return
      }
      if (mod && (key === '=' || key === '+')) {
        e.preventDefault()
        runAction('zoom-in')
        return
      }
      if (mod && key === '-') {
        e.preventDefault()
        runAction('zoom-out')
        return
      }
      if (mod && key === '0') {
        e.preventDefault()
        runAction('zoom-reset')
        return
      }
      if (mod || e.altKey) return
      if (key === 'f') runAction('fit-view')
      else if (key === 'a') runAction('attach-selected')
      else if (key === 'h') runAction(e.shiftKey ? 'show-hidden' : 'hide-selected')
      else if (key === '1') runAction('mode-naive')
      else if (key === '2') runAction('mode-counter')
      else if (key === '3') runAction('mode-overlay')
      else if (key === '?') runAction('shortcuts')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [runAction])

  const minimapOn = !!plugins.minimap
  const regionsOn = !!plugins['folder-regions']
  const gridOn = !!plugins['grid-background']
  const gpuOn = useApp(selectGpu)
  const canvasLocked = useApp((s) => s.canvasLocked)
  const showFileSizes = useApp((s) => s.preferences.showFileSizes)
  const sizeOf = useMemo(() => {
    if (!showFileSizes) return undefined
    const contents = new Map(nodes.map((n) => [n.data.path, n.data.content]))
    const sizes = new Map<string, number>()
    return (path: string) => {
      const text = modelText(path) ?? contents.get(path)
      if (text === undefined) return null
      // Unedited files keep their size; the text of an edited one is asked for again.
      if (!isModified(path) && sizes.has(path)) return sizes.get(path)!
      const size = utf8Length(text)
      sizes.set(path, size)
      return size
    }
  }, [showFileSizes, nodes])

  const windows: ScreenWindow[] = attached.flatMap(({ id, placement, z }) => {
    // Gone when the file was deleted on disk.
    const data = nodes.find((n) => n.id === id)?.data
    if (!data) return []
    return [{
      id,
      placement,
      z,
      title: data.name,
      mark: data.path in unsaved ? '● ' : undefined,
      accent: plugins['language-accents'] ? languageColor(data.language) : NEUTRAL_ACCENT,
      content: <FileWindow id={id} data={data} />,
    }]
  })
  if (gitWindow.open) {
    windows.push({
      id: GIT_WINDOW,
      title: 'Git',
      accent: GIT_ACCENT,
      placement: gitWindow.placement,
      z: gitWindow.z,
      closable: 'Hide',
      content: (
        <GitWindow
          folder={folder}
          onOpenFolder={() => void openFolder()}
          onGitHub={openGitHub}
          onReview={(path) => compareWithCommit(path, showReview)}
        />
      ),
    })
  }
  if (review.path !== null && review.placement) {
    windows.push({
      id: REVIEW_WINDOW,
      title: `Changes in ${review.path.split(/[\\/]/).pop()}`,
      accent: CHANGE_ACCENT,
      placement: review.placement,
      z: review.z,
      closable: 'Hide',
      content: <ReviewWindow path={review.path} onShow={showReview} onLocate={openPath} />,
    })
  }
  const panelView = (panel: Panel): PanelView => {
    switch (panel.kind) {
      case 'claude':
        return {
          status: <ClaudeStatus label />,
          content: (
            <ClaudeWindow
              folder={folder}
              selectedCount={folder ? selected.length : 0}
              onOpenFolder={() => void openFolder()}
              onCanvas={panel.onCanvas}
            />
          ),
        }
      case 'terminal':
        return {
          status: plugins['web-preview'] && <ServerButton id={panel.number!} onOpen={preview} />,
          content: <TerminalWindow id={panel.number!} onCanvas={panel.onCanvas} />,
        }
      case 'preview':
        return { content: <WebWindow claudeOn={!!plugins['claude-code']} onMenu={(x, y, click) => setMenu({ x, y, groups: [...pageMenu(click), ...panelMenu(panel, panelOps())] })} /> }
      case 'plugin': {
        const plugin = installedPlugins.find((p) => p.id === panel.plugin)!
        return { content: <PluginFrame key={plugin.revision} plugin={plugin} page="panel" /> }
      }
    }
  }
  for (const panel of panels) {
    if (panel.onCanvas || !isOn(panel) || !(panel.open || panel.kept)) continue
    windows.push({
      ...panel,
      ...panelView(panel),
      hidden: !panel.open,
      closable: panel.kind === 'terminal' ? 'Close' : 'Hide',
      onCanvas: () => toCanvas(panel.id),
    })
  }

  const panelSides = {
    left: explorerOpen ? sideWidth(dockWidths.explorer) : '0px',
    right: pluginsOpen ? sideWidth(dockWidths.plugins) : '0px',
  }
  const seen = windows.filter((w) => !w.hidden)
  const coveredOn = (side: Side) =>
    seen.some((w) => w.placement.dock === side)
      ? `calc(${panelSides[side]} + min(${dockWidths[side]}px, (100vw - ${panelSides.left} - ${panelSides.right}) * ${maxDock(seen)}))`
      : panelSides[side]
  const covered = { left: coveredOn('left'), right: coveredOn('right') }

  return (
    <div className="app" onContextMenu={onContextMenu}>
      <AppMenuBar onAction={runAction} selectedCount={selected.length} hiddenCount={hidden.size} claudeOpen={claudeOpen} terminalOpen={shownPanels.some((p) => p.kind === 'terminal')} previewOpen={shownPanels.some((p) => p.kind === 'preview')} gitOpen={gitWindow.open} folderOpen={folder !== null} />
      <div className="app__body">
          <div className={`canvas-wrap${gpuOn ? ' gpu-canvas' : ''}`} onPointerMove={onCanvasPointerMove} onPointerDownCapture={pauseFollowing} onWheelCapture={pauseFollowing}>
            <NodeActionsContext.Provider value={nodeActions}>
            <ReactFlow
              nodes={flowNodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onInit={(inst) => {
                flowRef.current = inst
                fitBoard(visibleNow(), 0)
              }}
              nodeTypes={nodeTypes}
              minZoom={MIN_ZOOM}
              // Cards mirror files on disk; a stray Backspace must not drop one
              // together with its unsaved edits.
              deleteKeyCode={null}
              maxZoom={MAX_ZOOM}
              onMoveEnd={keepSoon}
              // Shift and drag draws a box around what to pick; locked, a plain drag does.
              selectionOnDrag={canvasLocked}
              onSelectionStart={onBoxStart}
              onSelectionEnd={onBoxEnd}
              onPaneClick={() => setPicked([])}
              onNodeClick={(e) => !(e.ctrlKey || e.metaKey || e.shiftKey) && setPicked([])}
              onNodeDragStart={onCardDragStart}
              onNodeDrag={onCardDrag}
              onNodeDragStop={onCardDragStop}
              // Locked: the view stays, and the wheel goes to what is under the pointer.
              panOnDrag={!canvasLocked}
              zoomOnScroll={!canvasLocked}
              zoomOnPinch={!canvasLocked}
              zoomOnDoubleClick={!canvasLocked}
              preventScrolling={!canvasLocked}
              proOptions={{ hideAttribution: false }}
              // On the GPU canvas a node is just a hit target, cheap to mount, and
              // every mounted one costs the browser time per frame. The DOM tiers
              // keep all nodes mounted: there, mounting is the expensive part.
              onlyRenderVisibleElements={gpuOn}
            >
              {plugins['gpu-canvas'] && <SceneLayer regions={regionsOn ? regions : NO_REGIONS} />}
              {gridOn && !gpuOn && <GridBackground />}
              {regionsOn && (
                <FolderRegions regions={regions} labelsOnly={gpuOn} onFocus={focusRegion} onMove={moveNodes} />
              )}
              <CanvasPanels view={panelView} isOn={isOn} onAttach={toScreen} onClose={(id) => void closePanel(id)} />
              {clearEl && createPortal(
                <>
              <Controls showInteractive={false} showFitView={false}>
                <ControlButton
                  className="react-flow__controls-fitview"
                  onClick={() => fitBoard(visibleNow())}
                  title="Fit view"
                  aria-label="Fit view"
                >
                  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M1 4V1h3M8 1h3v3M11 8v3H8M4 11H1V8" />
                  </svg>
                </ControlButton>
              </Controls>
              {minimapOn && <MiniMapCanvas />}
                </>,
                clearEl,
              )}
              <FarGrab regions={regionsOn ? regions : NO_REGIONS} onMove={moveNodes} onSelect={selectCard} onOpen={openFar} />
              <LodController />
              <OverlayLayer />
            </ReactFlow>
            </NodeActionsContext.Provider>
            {/* Not inside the canvas, so that its width changes nothing there. */}
            <div className={CLEAR_VIEW} ref={setClearEl} style={{ left: covered.left, right: covered.right }}>
            <Stats />
            {/* The Explorer lists them too; this is for when it is closed. */}
            {folder && !explorerOpen && <ChangeTray onOpen={openPath} onReview={showReview} />}
            {hidden.size > 0 && visible.length === 0 && (
              <div className="board-empty">
                <p>Every file is hidden.</p>
                <button type="button" className="button" onClick={() => runAction('show-hidden')}>
                  Show all files
                </button>
              </div>
            )}
            {viewsMenu && folder !== null && (
              <ViewsMenu
                anchor={document.querySelector<HTMLElement>('.menubar__views') ?? document.querySelector<HTMLElement>('.menubar__toggles') ?? document.body}
                onShow={(index) => {
                  showView(index)
                  setViewsMenu(false)
                }}
                onSave={saveView}
                onClose={() => setViewsMenu(false)}
              />
            )}
            {hiddenMenu && folder !== null && (
              <HiddenMenu
                files={explorerFiles}
                hidden={hidden}
                anchor={document.querySelector<HTMLElement>('.menubar__hidden') ?? document.querySelector<HTMLElement>('.menubar__toggles') ?? document.body}
                onSet={setHidden}
                onShowAll={() => {
                  runAction('show-hidden')
                  setHiddenMenu(false)
                }}
                onClose={() => setHiddenMenu(false)}
              />
            )}
            {notice && (
              <div className="notice" role="status">
                <span>{notice}</span>
                <button type="button" aria-label="Dismiss" onClick={() => useApp.getState().notify(null)}>
                  ×
                </button>
              </div>
            )}
            </div>
          </div>
        {explorerOpen && (
          <SideDock side="left" label="the explorer" width={dockWidths.explorer} min={180} initial={INITIAL_WIDTHS.explorer} onWidth={(width) => setDockWidth('explorer', width)}>
          <Explorer
            files={explorerFiles}
            sizeOf={showFileSizes ? sizeOf : undefined}
            emptyFolders={emptyFolders}
            edit={nameEdit}
            onEdit={folder === null ? null : startNaming}
            onName={applyName}
            onDelete={removeEntries}
            selectedId={selectedId}
            totalFiles={totalFiles}
            hidden={hidden}
            onSetHidden={setHidden}
            attached={attachedIds}
            onAttach={attach}
            onDetach={detach}
            onFocusFile={focusNode}
            onFocusFolder={focusFolder}
            onReview={showReview}
            onIgnored={openIgnore}
          />
          </SideDock>
        )}

        <main className="app__main">
          <div className="work-area" ref={workAreaRef}>
          <ScreenLayer
            windows={windows}
            dockWidths={dockWidths}
            onDockWidth={setDockWidth}
            onPlace={place}
            onRaise={raise}
            onDetach={(id) => {
              if (getPanel(id)) void closePanel(id)
              else if (id === REVIEW_WINDOW) showReview(null)
              else if (id === GIT_WINDOW) toggleGit()
              else detach(id)
            }}
          />
          </div>
        </main>

        {pluginsOpen && (
          <SideDock side="right" label="the plugins panel" width={dockWidths.plugins} min={270} initial={INITIAL_WIDTHS.plugins} onWidth={(width) => setDockWidth('plugins', width)}>
            <PluginsPanel actions={pluginActions} onClose={() => runAction('toggle-plugins')} />
          </SideDock>
        )}
      </div>

      <PluginScripts />
      {pluginDialog === 'create' && <CreateDialog onCreate={createPlugin} onClose={closePluginDialog} />}
      {pluginDialog === 'install' && <InstallDialog onInstall={installPlugin} onClose={closePluginDialog} />}
      {ignoreOpen && (
        <IgnoreDialog
          files={visible.map((n) => pathInside(toRef(n)))}
          canAsk={!!window.canvas && folder !== null && !!plugins['claude-code']}
          onIgnore={(paths) => {
            ignorePaths(paths)
            useApp.getState().notify(`${paths.length.toLocaleString('en')} ${paths.length === 1 ? 'file is' : 'files are'} off the canvas. Tidy Up Board, in the Canvas menu, closes the gaps.`)
          }}
          onKeep={(paths) => remember((memory, root) => keep(memory, root, paths))}
          onShow={(paths) => {
            remember((memory, root) => keep(memory, root, paths))
            setPathsHidden(paths, false)
          }}
          onClose={closeIgnore}
        />
      )}
      {menu && <ContextMenu {...menu} onClose={closeMenu} />}
      {gitHubOpen && (
        <GitHubDialog
          onClose={closeGitHub}
          onOpened={(opened) => {
            closeGitHub()
            showFolder(opened)
            // The new board starts with the window closed.
            if (opened.files.length > 0) toggleGit()
          }}
        />
      )}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </div>
  )
}
