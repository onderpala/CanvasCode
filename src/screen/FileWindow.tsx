import { memo, useEffect, useRef } from 'react'
import type { FileNodeData } from '../canvas/FileNode'
import { editorPool } from '../canvas/editorPool'
import { getModel } from '../canvas/models'
import { selectFontPx, useApp } from '../store'

export const windowOwner = (id: string) => `screen:${id}`

/**
 * The editor in a window attached to the screen. It has an editor of its own
 * rather than a pooled one: it stays open however the canvas is moved.
 */
export const FileWindow = memo(function FileWindow({ id, data }: { id: string; data: FileNodeData }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const fontSize = useApp(selectFontPx(data.path))
  const fontRef = useRef(fontSize)
  fontRef.current = fontSize
  const dataRef = useRef(data)
  dataRef.current = data
  const { path, language } = data

  useEffect(() => {
    const host = hostRef.current!
    const owner = windowOwner(id)
    const editor = editorPool.dedicate(owner, host, getModel(path, dataRef.current.content, language), fontRef.current)
    const resize = new ResizeObserver(() => editor.layout({ width: host.clientWidth, height: host.clientHeight }))
    resize.observe(host)
    return () => {
      resize.disconnect()
      editorPool.releaseDedicated(owner)
    }
  }, [id, path, language])

  useEffect(() => editorPool.setDedicatedFont(windowOwner(id), fontSize), [id, fontSize])

  return <div className="screen-window__editor" ref={hostRef} />
})
