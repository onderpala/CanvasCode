import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { disposeUnreferenced, resetModels } from './canvas/models'
import { clearPreviewSnapshots } from './canvas/colorize'
import { runHitTest } from './canvas/hitTest'
import { NodeActionsContext } from './canvas/nodeActions'
import { applyMonacoTheme } from './monaco/theme'
import { MiniMapCanvas } from './canvas/MiniMapCanvas'
import { FolderRegions } from './canvas/FolderRegions'
import { computeFolderRegions, type FolderRegion } from './canvas/folders'
import { placeByFolder } from './canvas/placeByFolder'
import { SceneLayer } from './canvas/SceneLayer'
import { GridBackground } from './canvas/GridBackground'
import { scheduleCanvasWork } from './canvas/workQueue'
import { respondToChat, type AssistantContext } from './chat/assistant'

interface LoadedFile {
  path: string
  folder: string
  name: string
  language: string
  content: string
}

interface CanvasBridge {
  platform?: string
  openFolder: () => Promise<LoadedFile[]>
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

function regionsOf(nodes: FileNodeType[]): FolderRegion[] {
  return computeFolderRegions(
    nodes.map((n) => ({
      id: n.id,
      folder: n.data.folder,
      x: n.position.x,
      y: n.position.y,
      width: n.width ?? n.data.width,
      height: n.height ?? n.data.height,
    })),
  )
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
    try {
      const files = await window.canvas.openFolder()
      if (files.length === 0) return
      // Dispose old buffers before mounting the new board: a folder re-opened
      // after edits on disk should show disk content, not the cached model.
      resetModels()
      clearPreviewSnapshots()
      const board = placeByFolder(
        files
          .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
          .map((file, i) => ({ id: `file-${i}`, data: { ...file, width: 440, height: 320 } })),
      )
      setNodes(board)
      setEdges([])
      fitBoard(board)
    } finally {
      setLoading(false)
    }
  }, [setNodes, setEdges, fitBoard])

  const reset = useCallback(() => {
    resetModels()
    clearPreviewSnapshots()
    const board = generateNodes()
    setNodes(board)
    setEdges([])
    fitBoard(board)
  }, [setNodes, setEdges, fitBoard])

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
          reset()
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
    [openFolder, reset, selfTest, fitBoard],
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
          />
          <div className={`canvas-wrap${gpuOn ? ' gpu-canvas' : ''}`}>
            <NodeActionsContext.Provider value={nodeActions}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onInit={(inst) => {
                flowRef.current = inst
                fitBoard(nodesRef.current, 0)
              }}
              nodeTypes={nodeTypes}
              minZoom={0.05}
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
                <FolderRegions regions={regions} onFocus={focusRegion} onMove={moveNodes} />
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
