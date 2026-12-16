import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { Handle, NodeResizer, Position, type NodeProps, type Node } from '@xyflow/react'
import { useChanges } from '../changes/changes'
import { useClaude } from '../claude/session'
import { PluginBadges } from '../plugins/PluginBadges'
import { useApp, selectFontPx, selectGpu, selectTier } from '../store'
import { editorPool, newOwnerKey } from './editorPool'
import { getModel } from './models'
import { countLines, formatCount, getPreviewSnapshot, peekPreviewSnapshot } from './colorize'
import { HEADER_HEIGHT, languageColor } from './languages'
import { scheduleCanvasWork, type WorkHandle } from './workQueue'
import { NodeActionsContext } from './nodeActions'
import { PinIcon } from '../screen/ScreenLayer'
import { applyMonacoTheme } from '../monaco/theme'

export type FileNodeData = {
  path: string
  /** Containing folder, '/'-separated, starting with the opened folder's name. */
  folder: string
  name: string
  language: string
  content: string
  width: number
  height: number
}

export type FileNodeType = Node<FileNodeData, 'file'>

/** Used when the Language Accents plugin is off. */
export const NEUTRAL_ACCENT = '#64748b'

function FileNodeImpl({ id, data, selected, width, height }: NodeProps<FileNodeType>) {
  // With the GPU canvas on, block and preview look the same from here: an empty
  // frame. Folding them into one value avoids a re-render at that threshold.
  const tier = useApp((s) => {
    const own = selectTier(id)(s)
    return own !== 'live' && selectGpu(s) ? 'gpu' : own
  })
  const mode = useApp((s) => s.mode)
  // Only live nodes in counter mode care about settledZoom; preview/block nodes
  // select a constant 1 so a gesture settling does not re-render all 43 nodes.
  const liveSettledZoom = useApp((s) =>
    tier === 'live' && s.mode === 'counter' ? s.settledZoom : 1,
  )
  const settledZoom = mode === 'counter' ? liveSettledZoom : 1
  const fontPx = useApp(selectFontPx(data.path))
  const { setNodeSize, attach, review } = useContext(NodeActionsContext)

  const hostRef = useRef<HTMLDivElement | null>(null)
  const workRef = useRef<WorkHandle | null>(null)
  // Unique per mounted component, not per node id — see newOwnerKey.
  const [owner] = useState(() => newOwnerKey('node', id))
  const accentsOn = useApp((s) => !!s.plugins['language-accents'])
  const unsaved = useApp((s) => data.path in s.unsaved)
  const highlights = useApp((s) => !!s.plugins['change-highlights'])
  const change = useChanges((s) => (highlights ? s.byPath[data.path] : undefined))
  const editing = useClaude((s) => s.editing.includes(data.path))
  const lineMetrics = useApp((s) => !!s.plugins['line-metrics'])

  // NodeResizer updates node.width/height live during a drag; committed sizes
  // live in data.width/height and drive snapshot/raster dimensions.
  // React Flow reports 0 before the first measurement; fall back to data size.
  const nodeWidth = typeof width === 'number' && width > 0 ? width : data.width
  const nodeHeight = typeof height === 'number' && height > 0 ? height : data.height
  const bodyWidth = nodeWidth
  const bodyHeight = Math.max(1, nodeHeight - HEADER_HEIGHT)
  const accent = accentsOn ? languageColor(data.language) : NEUTRAL_ACCENT
  const lineCount = useMemo(
    () => countLines(data.content),
    [data.content],
  )

  // The editor lives in the node only in `naive` and `counter` modes; in
  // `overlay` mode OverlayLayer owns it and the node just reserves the space.
  const hostsEditor = tier === 'live' && mode !== 'overlay'

  // In `counter` mode we lay Monaco out at settledZoom-scaled dimensions and
  // scale the wrapper back down by the same factor. Net transform on the
  // editor's box is exactly 1, so glyphs rasterise at their true size *and*
  // getBoundingClientRect matches Monaco's own layout — which keeps
  // click-to-position and text selection accurate.
  const compensation = mode === 'counter' ? Math.max(settledZoom, 0.05) : 1
  const innerWidth = bodyWidth * compensation
  const innerHeight = bodyHeight * compensation
  const fontSize = mode === 'counter' ? Math.max(2, Math.round(fontPx * compensation)) : fontPx

  useLayoutEffect(() => {
    workRef.current?.cancel()
    workRef.current = null
    if (!hostsEditor) {
      editorPool.release(owner)
      return
    }
    const host = hostRef.current
    if (!host) return

    const model = getModel(data.path, data.content, data.language)
    // Spreading editor attach/layout across idle slices avoids a ~60 ms frame
    // when six nodes become live together or when settledZoom changes.
    workRef.current = scheduleCanvasWork(() => {
      workRef.current = null
      const editor = editorPool.acquire(owner, host, model, fontSize)
      if (editor) editorPool.layout(owner, innerWidth, innerHeight)
    })
    // `data` (object identity) is a dependency so a Reset — which disposes all
    // models and hands over fresh node data with identical path/content — still
    // re-runs this effect and re-acquires an editor with the new model.
    return () => {
      workRef.current?.cancel()
      workRef.current = null
    }
  }, [hostsEditor, owner, data, fontSize, innerWidth, innerHeight])

  useEffect(() => () => editorPool.release(owner), [owner])

  const rootStyle = {
    width: nodeWidth,
    height: nodeHeight,
    borderColor: selected ? accent : undefined,
    '--node-accent': accent,
  } as CSSProperties

  return (
    <div
      className={`file-node tier-${tier}${selected ? ' selected' : ''}${editing ? ' is-editing' : change ? ' is-changed' : ''}`}
      style={rootStyle}
      aria-label={data.name}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={260}
        minHeight={160}
        lineClassName="file-node__resize-line"
        handleClassName="file-node__resize-handle"
        onResizeEnd={(_event, params) =>
          setNodeSize(id, Math.round(params.width), Math.round(params.height))
        }
      />
      <Handle type="target" position={Position.Left} />
      {tier !== 'gpu' && (
        <>
      <div className="file-node__header" style={{ height: HEADER_HEIGHT }}>
        <span className="file-node__dot" style={{ background: accent }} />
        <span className="file-node__name">{unsaved ? `● ${data.name}` : data.name}</span>
        {lineMetrics && (
          <span className="file-node__metrics" title="Lines · characters">
            {lineCount} ln · {formatCount(data.content.length)} ch
          </span>
        )}
        <PluginBadges path={data.path} />
        {change && (
          <button
            type="button"
            className="file-node__changes nodrag nopan"
            title="Review the changes"
            onClick={(e) => {
              e.stopPropagation()
              review(data.path)
            }}
          >
            <span className="changes__added">+{change.added}</span>
            <span className="changes__removed">−{change.removed}</span>
          </button>
        )}
        <span className="file-node__tier">{tier}</span>
        <button
          type="button"
          className="file-node__pin nodrag nopan"
          title="Attach to the screen (A)"
          aria-label={`Attach ${data.name} to the screen`}
          onClick={(e) => {
            e.stopPropagation()
            attach(id)
          }}
        >
          <PinIcon />
        </button>
      </div>

      <div className="file-node__body" style={{ height: bodyHeight }}>
        {tier === 'block' && <BlockTier accent={accent} data={data} />}
        {tier === 'preview' && <PreviewTier data={data} />}
        {tier === 'live' &&
          (mode === 'overlay' ? (
            <div className="file-node__overlay-slot">editor in overlay layer</div>
          ) : (
            <div
              ref={hostRef}
              className="file-node__editor-host"
              style={{
                width: innerWidth,
                height: innerHeight,
                transform: compensation === 1 ? undefined : `scale(${1 / compensation})`,
                transformOrigin: 'top left',
              }}
            />
          ))}
      </div>
        </>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

/**
 * Cheapest tier: no text at all, just enough shape to navigate by.
 *
 * Plain rectangles on purpose. Measured with 200 files on the board, a single
 * SVG path per file made panning several times slower than these; translucent
 * colours avoid the effect layer that `opacity` would add to every line.
 */
const BlockTier = memo(function BlockTier({ accent, data }: { accent: string; data: FileNodeData }) {
  const lines = Math.min(40, Math.max(6, Math.round(data.content.length / 90)))
  return (
    <div className="tier-block__inner">
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="tier-block__line"
          style={{
            width: `${28 + ((i * 37) % 62)}%`,
            background: `color-mix(in srgb, ${accent} ${18 + (i % 5) * 4}%, transparent)`,
          }}
        />
      ))}
    </div>
  )
})

/**
 * Mid tier: real syntax colours as a cached 2D-canvas bitmap snapshot.
 * One `<canvas>` per node instead of ~200 token spans; the same tokenizer and
 * theme produce the colours, and the twin node shares the cached bitmap.
 */
function PreviewTier({ data }: { data: FileNodeData }) {
  const fontPx = useApp(selectFontPx(data.path))
  const theme = useApp((s) => s.theme)
  const model = useMemo(
    () => getModel(data.path, data.content, data.language),
    [data],
  )
  // Snapshot dimensions come from committed data, not live resize dimensions:
  // during a drag the canvas stretches via CSS, then a new bitmap is built for
  // the final size on resize end.
  const snapW = Math.max(1, Math.floor(data.width))
  const snapH = Math.max(1, Math.floor(data.height - HEADER_HEIGHT))
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [entry, setEntry] = useState(() => ({
    model,
    theme,
    w: snapW,
    h: snapH,
    fontPx,
    canvas: peekPreviewSnapshot(data.path, model, snapW, snapH, fontPx),
  }))
  const valid =
    entry.model === model && entry.theme === theme && entry.w === snapW && entry.h === snapH && entry.fontPx === fontPx
  const snapshot = valid ? entry.canvas : null

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined

    // Ensure Monaco's theme (and the preview colour cache) matches the current
    // theme before reading or building a snapshot.
    applyMonacoTheme(theme)

    const commit = (canvas: HTMLCanvasElement | null) => {
      if (!cancelled) setEntry({ model, theme, w: snapW, h: snapH, fontPx, canvas })
    }
    const load = () => {
      void getPreviewSnapshot(data.path, model, snapW, snapH, fontPx).then(
        (canvas) => commit(canvas),
        () => {
          /* tokenizer failure — keep showing the previous snapshot */
        },
      )
    }

    const initial = peekPreviewSnapshot(data.path, model, snapW, snapH, fontPx)
    if (initial) {
      commit(initial)
    } else {
      load()
    }

    // Live edits (typing in the twin node) re-rasterise after a short pause
    // so we don't rebuild the bitmap on every keystroke.
    const sub = model.onDidChangeContent(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(load, 120)
    })

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      sub.dispose()
    }
  }, [data.path, model, snapW, snapH, fontPx, theme])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !snapshot) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(snapshot, 0, 0)
  }, [snapshot, snapW, snapH])

  if (!snapshot) return <div className="tier-preview__pending" />
  return (
    <canvas
      ref={canvasRef}
      className="tier-preview__canvas"
      width={snapW}
      height={snapH}
      aria-hidden="true"
    />
  )
}

export const FileNode = memo(FileNodeImpl)
