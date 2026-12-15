import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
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

import { FileNode, type FileNodeType } from './canvas/FileNode'
import { LodController } from './canvas/LodController'
import { OverlayLayer } from './canvas/OverlayLayer'
import { Toolbar } from './ui/Toolbar'
import { Stats } from './ui/Stats'
import { AppMenuBar } from './ui/AppMenuBar'
import { Explorer, type ExplorerFile } from './ui/Explorer'
import { ChatPanel, type ChatMessage } from './ui/ChatPanel'
import { PluginsPanel } from './ui/PluginsPanel'
import { ShortcutsModal } from './ui/ShortcutsModal'
import type { AppAction } from './ui/actions'
import { generateNodes } from './sample/generate'
import { selectGpu, useApp } from './store'
import { editorPool } from './canvas/editorPool'
import { disposeUnreferenced, isModified, pathOfModel, resetModels } from './canvas/models'
import {
  acceptFromDisk,
  describeFolder,
  isOnDisk,
  saveAll,
  saveFile,
  trackFolder,
  type LoadedFile,
  type OpenedFolder,
  type SaveResult,
  type WorkspaceChanges,
} from './workspace'
import { clearPreviewSnapshots } from './canvas/colorize'
import { runHitTest } from './canvas/hitTest'
import { NodeActionsContext } from './canvas/nodeActions'
import { applyMonacoTheme } from './monaco/theme'
import { MiniMapCanvas } from './canvas/MiniMapCanvas'
import { FolderRegions } from './canvas/FolderRegions'
import { computeFolderRegions, findFreeSpot, type FolderItem, type FolderRegion, type Rect } from './canvas/folders'
import { nodeAt, nodeHeight, nodeWidth, useBoard } from './canvas/board'
import { placeByFolder } from './canvas/placeByFolder'
import { SceneLayer } from './canvas/SceneLayer'
import { GridBackground } from './canvas/GridBackground'
import { scheduleCanvasWork } from './canvas/workQueue'
import { respondToChat, type AssistantContext } from './chat/assistant'

interface CanvasBridge {
  platform?: string
  openFolder: () => Promise<OpenedFolder | null>
  closeFolder: () => Promise<boolean>
  saveFile: (file: { path: string; content: string; mtimeMs: number }) => Promise<SaveResult>
  reportUnsaved: (count: number) => void
  onWorkspaceChanges: (callback: (changes: WorkspaceChanges) => void) => () => void
  windowControl?: (action: 'minimize' | 'toggle-maximize' | 'close') => void
  onMaximizedChange?: (callback: (maximized: boolean) => void) => () => void
  onMenuAction?: (callback: (action: string) => void) => () => void
}

declare global {
  interface Window {
    canvas?: CanvasBridge
  }
}

const nodeTypes = { file: FileNode }
/** Breathing room around the board when fitting it, as a fraction of the viewport. */
const FIT_PADDING = 0.06
const NO_REGIONS: FolderRegion[] = []

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  text:
    "Hi — I'm the built-in CanvasCode assistant. I can switch zoom modes, run the click test, " +
    'toggle panels and plugins, and report canvas stats. Type /help to see every command.',
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

const toItem = (n: FileNodeType): FolderItem & Rect => ({
  id: n.id,
  folder: n.data.folder,
  x: n.position.x,
  y: n.position.y,
  width: nodeWidth(n),
  height: nodeHeight(n),
})

const regionsOf = (nodes: FileNodeType[]) => computeFolderRegions(nodes.map(toItem))

const byPath = (a: { path: string }, b: { path: string }) =>
  a.path.localeCompare(b.path, undefined, { numeric: true })

let fileSeq = 0

/** Canvas node for a file on disk, not yet placed. */
function fileItem({ mtimeMs: _, ...file }: LoadedFile): { id: string; data: FileNodeType['data'] } {
  return { id: `file-${fileSeq++}`, data: { ...file, width: 440, height: 320 } }
}

/** The board after files were edited, added or deleted by another program. */
function applyChanges(
  nodes: FileNodeType[],
  changes: WorkspaceChanges,
  kept: ReadonlySet<string>,
): FileNodeType[] {
  const changed = new Map(changes.changed.map((file) => [file.path, file]))
  const removed = new Set(changes.removed.filter((path) => !changed.has(path) && !kept.has(path)))
  const next = nodes.flatMap((node) => {
    if (removed.has(node.data.path)) return []
    const file = changed.get(node.data.path)
    changed.delete(node.data.path)
    if (!file || file.content === node.data.content) return [node]
    return [{ ...node, data: { ...node.data, content: file.content } }]
  })
  // Whatever is left is new.
  for (const file of [...changed.values()].sort(byPath)) {
    const item = fileItem(file)
    const [node] = placeByFolder([item])
    next.push({ ...node, position: findFreeSpot(file.folder, item.data, next.map(toItem)) })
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
  const [loading, setLoading] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE])

  const flowRef = useRef<ReactFlowInstance<FileNodeType, never> | null>(null)
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes

  const poolMax = useApp((s) => s.poolMax)
  const explorerOpen = useApp((s) => s.explorerOpen)
  const sidePanelOpen = useApp((s) => s.sidePanelOpen)
  const sidePanelTab = useApp((s) => s.sidePanelTab)
  const plugins = useApp((s) => s.plugins)
  const theme = useApp((s) => s.theme)
  const notice = useApp((s) => s.notice)
  const [totalFiles, setTotalFiles] = useState(0)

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

  // Before paint, so the GPU canvas draws moved cards in the same frame.
  useLayoutEffect(() => useBoard.setState({ nodes }), [nodes])

  const mounted = useBoard((s) => s.mounted)
  const hovered = useBoard((s) => s.hovered)
  const flowNodes = useMemo(
    () => (mounted ? nodes.filter((n) => mounted.has(n.id) || n.id === hovered || n.selected) : nodes),
    [nodes, mounted, hovered],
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

  const regions = useMemo(() => regionsOf(nodes), [nodes])

  /** Frame the whole board, folder outlines included (fitView only knows nodes). */
  const fitBoard = useCallback((board: FileNodeType[], duration = 250) => {
    const [root] = regionsOf(board)
    if (root) void flowRef.current?.fitBounds(root, { padding: FIT_PADDING, duration })
  }, [])

  const focusRegion = useCallback((region: FolderRegion) => {
    void flowRef.current?.fitBounds(region, { padding: FIT_PADDING, duration: 300 })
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

  const openFolder = useCallback(async () => {
    if (!window.canvas) {
      // eslint-disable-next-line no-alert
      alert('Folder loading needs the Electron shell — run `npm start`, not the browser dev server.')
      return
    }
    setLoading(true)
    const { notify } = useApp.getState()
    try {
      const opened = await window.canvas.openFolder()
      if (!opened) return
      if (opened.files.length === 0) {
        notify(`No supported source files in ${opened.name}.`)
        return
      }
      // Dispose old buffers before mounting the new board: a folder re-opened
      // after edits on disk should show disk content, not the cached model.
      resetModels()
      clearPreviewSnapshots()
      trackFolder(opened.files)
      const board = placeByFolder(opened.files.sort(byPath).map(fileItem))
      setNodes(board)
      setEdges([])
      setTotalFiles(opened.total)
      notify(describeFolder(opened))
      fitBoard(board)
    } catch (error) {
      notify(`Could not open the folder: ${error instanceof Error ? error.message : error}`)
    } finally {
      setLoading(false)
    }
  }, [setNodes, setEdges, fitBoard])

  const reset = useCallback(async () => {
    if (window.canvas && !(await window.canvas.closeFolder())) return
    resetModels()
    clearPreviewSnapshots()
    trackFolder([])
    const board = generateNodes()
    setNodes(board)
    setEdges([])
    setTotalFiles(0)
    useApp.getState().notify(null)
    fitBoard(board)
  }, [setNodes, setEdges, fitBoard])

  // Files edited, added or deleted by another program while the folder is open.
  useEffect(
    () =>
      window.canvas?.onWorkspaceChanges((changes) => {
        const { notify } = useApp.getState()
        const kept = changes.changed.filter((file) => !acceptFromDisk(file)).map((f) => f.path)
        const lost = changes.removed.filter(isModified)
        if (kept.length + lost.length > 0) {
          const names = [...kept, ...lost].map((path) => path.split(/[\\/]/).pop()).join(', ')
          notify(`${names} changed on disk. Your unsaved edits are kept; saving will ask before overwriting.`)
        }
        setNodes((nds) => applyChanges(nds, changes, new Set(lost)))
        const before = new Set(nodesRef.current.map((n) => n.data.path))
        const added = changes.changed.filter((f) => !before.has(f.path)).length
        setTotalFiles((total) => total + added - (changes.removed.length - lost.length))
      }),
    [setNodes],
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

  /** Put every file back in its folder's grid, without changing sizes. */
  const tidy = useCallback(() => {
    const placed = new Map(
      placeByFolder(
        [...nodesRef.current]
          .sort((a, b) => byPath(a.data, b.data))
          .map((n) => ({ id: n.id, data: { ...n.data, width: nodeWidth(n), height: nodeHeight(n) } })),
      ).map((n) => [n.id, n.position]),
    )
    const board = nodesRef.current.map((n) => ({ ...n, position: placed.get(n.id) ?? n.position }))
    setNodes(board)
    fitBoard(board)
  }, [setNodes, fitBoard])

  const selfTest = useCallback(() => {
    const { mode, zoom, settledZoom, setSelfTest } = useApp.getState()
    setSelfTest(runHitTest(mode, zoom, settledZoom))
  }, [])

  const focusNode = useCallback((id: string) => {
    const inst = flowRef.current
    const node = nodesRef.current.find((n) => n.id === id)
    if (!inst || !node) return
    const centreX = node.position.x + node.data.width / 2
    const centreY = node.position.y + node.data.height / 2
    void inst.setCenter(centreX, centreY, {
      zoom: Math.max(inst.getZoom(), 0.8),
      duration: 300,
    })
    setNodes((nds) =>
      nds.map((n) => (!!n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })),
    )
  }, [setNodes])

  const regionsRef = useRef(regions)
  regionsRef.current = regions
  const focusFolder = useCallback(
    (path: string) => {
      // While filtering, a folder chain can fold further than it does on the board.
      const region =
        regionsRef.current.find((r) => r.path === path) ??
        regionsRef.current.find((r) => path.startsWith(`${r.path}/`) || r.path.startsWith(`${path}/`))
      if (region) focusRegion(region)
    },
    [focusRegion],
  )

  const explorerFiles = useExplorerFiles(nodes)
  const selected = nodes.filter((n) => n.selected)
  const selectedId = selected.length === 1 ? selected[0].id : null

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

  const nodeActions = useMemo(() => ({ setNodeSize }), [setNodeSize])

  const focusByName = useCallback(
    (query: string): string | null => {
      const q = query.trim().toLowerCase()
      if (!q) return null
      const list = nodesRef.current
      const match =
        list.find((n) => n.data.name.toLowerCase() === q) ??
        list.find(
          (n) => n.data.name.toLowerCase().includes(q) || n.data.path.toLowerCase().includes(q),
        )
      if (!match) return null
      focusNode(match.id)
      return match.data.name
    },
    [focusNode],
  )

  const runAction = useCallback(
    (action: string) => {
      const store = useApp.getState()
      const inst = flowRef.current
      if (action.startsWith('plugin:')) {
        store.togglePlugin(action.slice('plugin:'.length))
        return
      }
      switch (action as AppAction) {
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
        case 'quit':
          window.close()
          break
        case 'toggle-explorer':
          store.toggleExplorer()
          break
        case 'toggle-chat':
          store.toggleSidePanel('chat')
          break
        case 'open-chat':
          store.openSidePanel('chat')
          break
        case 'toggle-plugins':
          store.toggleSidePanel('plugins')
          break
        case 'open-plugins':
          store.openSidePanel('plugins')
          break
        case 'toggle-stats':
          store.toggleStats()
          break
        case 'toggle-theme':
          store.toggleTheme()
          break
        case 'zoom-in':
          void inst?.zoomIn({ duration: 150 })
          break
        case 'zoom-out':
          void inst?.zoomOut({ duration: 150 })
          break
        case 'fit-view':
          fitBoard(nodesRef.current)
          break
        case 'zoom-reset':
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
    [openFolder, reset, selfTest, fitBoard, saveCurrent, tidy],
  )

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
      if (mod && key === 'b') {
        e.preventDefault()
        runAction('toggle-explorer')
        return
      }
      if (mod && key === 'j') {
        e.preventDefault()
        runAction('toggle-chat')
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
      else if (key === '1') runAction('mode-naive')
      else if (key === '2') runAction('mode-counter')
      else if (key === '3') runAction('mode-overlay')
      else if (key === '?') runAction('shortcuts')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [runAction])

  const assistantCtx = useMemo<AssistantContext>(
    () => ({
      zoomIn: () => {
        void flowRef.current?.zoomIn({ duration: 150 })
      },
      zoomOut: () => {
        void flowRef.current?.zoomOut({ duration: 150 })
      },
      resetZoom: () => {
        void flowRef.current?.zoomTo(1, { duration: 150 })
      },
      fitView: () => fitBoard(nodesRef.current),
      openFolder,
      resetBoard: reset,
      runSelfTest: selfTest,
      focusByName,
    }),
    [openFolder, reset, selfTest, focusByName, fitBoard],
  )

  const handleSend = useCallback(
    async (text: string) => {
      setMessages((prev) => [...prev, { id: newId(), role: 'user', text }])
      const reply = await respondToChat(text, assistantCtx)
      setMessages((prev) => [...prev, { id: newId(), role: 'assistant', text: reply }])
    },
    [assistantCtx],
  )

  const minimapOn = !!plugins.minimap
  const regionsOn = !!plugins['folder-regions']
  const gridOn = !!plugins['grid-background']
  const gpuOn = useApp(selectGpu)

  const closeSidePanel = useCallback(() => useApp.getState().toggleSidePanel(), [])

  return (
    <div className="app">
      <AppMenuBar onAction={runAction} />
      <div className="app__body">
        {explorerOpen && (
          <Explorer
            files={explorerFiles}
            selectedId={selectedId}
            onFocusFile={focusNode}
            onFocusFolder={focusFolder}
          />
        )}

        <main className="app__main">
          <Toolbar
            onOpenFolder={openFolder}
            onReset={reset}
            onSelfTest={selfTest}
            loading={loading}
            fileCount={nodes.length}
            totalFiles={totalFiles}
          />
          <div className={`canvas-wrap${gpuOn ? ' gpu-canvas' : ''}`} onPointerMove={onCanvasPointerMove}>
            <NodeActionsContext.Provider value={nodeActions}>
            <ReactFlow
              nodes={flowNodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onInit={(inst) => {
                flowRef.current = inst
                fitBoard(nodesRef.current, 0)
              }}
              nodeTypes={nodeTypes}
              minZoom={0.01}
              // Cards mirror files on disk; a stray Backspace must not drop one
              // together with its unsaved edits.
              deleteKeyCode={null}
              maxZoom={4}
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
              <Controls showInteractive={false} showFitView={false}>
                <ControlButton
                  className="react-flow__controls-fitview"
                  onClick={() => fitBoard(nodesRef.current)}
                  title="Fit view"
                  aria-label="Fit view"
                >
                  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M1 4V1h3M8 1h3v3M11 8v3H8M4 11H1V8" />
                  </svg>
                </ControlButton>
              </Controls>
              {minimapOn && <MiniMapCanvas />}
              <LodController />
              <OverlayLayer />
            </ReactFlow>
            </NodeActionsContext.Provider>
            <Stats />
            {notice && (
              <div className="notice" role="status">
                <span>{notice}</span>
                <button type="button" aria-label="Dismiss" onClick={() => useApp.getState().notify(null)}>
                  ×
                </button>
              </div>
            )}
          </div>
        </main>

        {sidePanelOpen && (
          <aside className="side-panel" aria-label="Assistant and plugins">
            <div className="side-panel__tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sidePanelTab === 'chat'}
                className={`side-panel__tab${sidePanelTab === 'chat' ? ' is-active' : ''}`}
                onClick={() => useApp.getState().openSidePanel('chat')}
              >
                AI Chat
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidePanelTab === 'plugins'}
                className={`side-panel__tab${sidePanelTab === 'plugins' ? ' is-active' : ''}`}
                onClick={() => useApp.getState().openSidePanel('plugins')}
              >
                Plugins
              </button>
              <span className="side-panel__spacer" />
              <button
                type="button"
                className="side-panel__close"
                aria-label="Close side panel"
                onClick={closeSidePanel}
              >
                ×
              </button>
            </div>
            <div className="side-panel__body">
              {sidePanelTab === 'chat' ? (
                <ChatPanel messages={messages} onSend={handleSend} />
              ) : (
                <PluginsPanel />
              )}
            </div>
          </aside>
        )}
      </div>

      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </div>
  )
}
