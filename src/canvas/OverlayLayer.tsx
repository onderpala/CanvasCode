import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore, type ReactFlowState } from '@xyflow/react'
import { useApp } from '../store'
import { editorPool, newOwnerKey } from './editorPool'
import { getModel } from './models'
import { HEADER_HEIGHT } from './languages'
import { scheduleCanvasWork, type WorkHandle } from './workQueue'
import type { FileNodeData } from './FileNode'

/**
 * `overlay` mode: live editors live *outside* React Flow's transformed viewport,
 * in a plain un-transformed layer, positioned by hand from each node's screen rect.
 *
 * Split in two so the transform subscription lives only while overlay mode is
 * actually active — otherwise this component re-rendered on every pan frame in
 * counter/naive mode just to return null.
 */
export function OverlayLayer() {
  const mode = useApp((s) => s.mode)
  if (mode !== 'overlay') return null
  return <OverlayEditors />
}

function OverlayEditors() {
  const liveIds = useApp((s) => s.liveIds)
  const settledZoom = useApp((s) => s.settledZoom)
  const baseFontSize = useApp((s) => s.baseFontSize)
  const transform = useStore((s: ReactFlowState) => s.transform)
  const nodeLookup = useStore((s: ReactFlowState) => s.nodeLookup)

  const [tx, ty, zoom] = transform
  const sz = Math.max(settledZoom, 0.05)

  return (
    <div className="overlay-layer">
      {liveIds.map((id) => {
        const node = nodeLookup.get(id)
        if (!node) return null
        const data = node.data as FileNodeData

        const width = node.width ?? node.measured?.width ?? data.width
        const height = (node.height ?? node.measured?.height ?? data.height) - HEADER_HEIGHT

        return (
          <OverlayEditor
            key={id}
            id={id}
            data={data}
            left={node.position.x * zoom + tx}
            top={(node.position.y + HEADER_HEIGHT) * zoom + ty}
            width={width * zoom}
            height={height * zoom}
            innerWidth={width * sz}
            innerHeight={height * sz}
            scale={zoom / sz}
            fontSize={Math.max(2, Math.round(baseFontSize * sz))}
          />
        )
      })}
    </div>
  )
}

interface OverlayEditorProps {
  id: string
  data: FileNodeData
  left: number
  top: number
  width: number
  height: number
  innerWidth: number
  innerHeight: number
  scale: number
  fontSize: number
}

function OverlayEditor({
  id,
  data,
  left,
  top,
  width,
  height,
  innerWidth,
  innerHeight,
  scale,
  fontSize,
}: OverlayEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const workRef = useRef<WorkHandle | null>(null)
  // Distinct from the FileNode's owner key for the same node, so the two
  // components can never release each other's editor.
  const [owner] = useState(() => newOwnerKey('overlay', id))

  useLayoutEffect(() => {
    workRef.current?.cancel()
    workRef.current = null
    const host = hostRef.current
    if (!host) return
    const model = getModel(data.path, data.content, data.language)
    workRef.current = scheduleCanvasWork(() => {
      workRef.current = null
      const editor = editorPool.acquire(owner, host, model, fontSize)
      if (editor) editorPool.layout(owner, innerWidth, innerHeight)
    })
    // `data` identity covers Reset replacing all models with fresh ones.
    return () => {
      workRef.current?.cancel()
      workRef.current = null
    }
  }, [owner, data, fontSize, innerWidth, innerHeight])

  useEffect(() => () => editorPool.release(owner), [owner])

  return (
    <div className="overlay-editor" style={{ left, top, width, height }}>
      <div
        ref={hostRef}
        style={{
          width: innerWidth,
          height: innerHeight,
          transform: scale === 1 ? undefined : `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      />
    </div>
  )
}
