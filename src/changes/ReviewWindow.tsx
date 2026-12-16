import { useCallback, useEffect, useRef, useState } from 'react'
import { editorPool } from '../canvas/editorPool'
import { getModel } from '../canvas/models'
import { monaco } from '../monaco/setup'
import { useApp } from '../store'
import { isOnDisk, saveFile } from '../workspace'
import { keepChanges, useChanges } from './changes'
import { undoChanges } from './ChangesPanel'

export const REVIEW_WINDOW = 'review'

interface ReviewWindowProps {
  path: string
  /** Show another changed file, or close the window with null. */
  onShow: (path: string | null) => void
  onLocate: (path: string) => void
}

/** One changed file, before and after side by side, with steps through all changes. */
export function ReviewWindow({ path, onShow, onLocate }: ReviewWindowProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)
  const byPath = useChanges((s) => s.byPath)
  const canKeep = useChanges((s) => s.since === 'open')
  const unsaved = useApp((s) => path in s.unsaved)
  const change = byPath[path]
  const before = change?.before ?? ''
  const deleted = change?.after === null
  const [step, setStep] = useState({ at: 0, of: 0 })
  /** Where to start in the next file: at its first change, or coming back, at its last. */
  const enterRef = useRef<'first' | 'last' | null>('first')

  const paths = Object.keys(byPath)
  const index = paths.indexOf(path)
  const lastIndex = useRef(0)
  if (index >= 0) lastIndex.current = index
  // Settled, here or elsewhere: go on with the next one.
  useEffect(() => {
    if (index >= 0) return
    enterRef.current = 'first'
    onShow(paths[Math.min(lastIndex.current, paths.length - 1)] ?? null)
  })

  const goTo = useCallback((at: number) => {
    const editor = editorRef.current
    const changes = editor?.getLineChanges() ?? []
    const target = changes[at]
    if (!editor || !target) return
    const line = Math.max(1, target.modifiedStartLineNumber)
    editor.getModifiedEditor().setPosition({ lineNumber: line, column: 1 })
    editor.getModifiedEditor().revealLineInCenter(line)
    setStep({ at, of: changes.length })
  }, [])

  useEffect(() => {
    const host = hostRef.current!
    const editor = monaco.editor.createDiffEditor(host, {
      automaticLayout: true,
      originalEditable: false,
      renderMarginRevertIcon: true,
      useInlineViewWhenSpaceIsLimited: true,
      hideUnchangedRegions: { enabled: true },
      minimap: { enabled: false },
      // The editors show the same marks in their own rulers.
      renderOverviewRuler: false,
      scrollBeyondLastLine: false,
      fontSize: 12,
      lineHeight: 18,
      folding: false,
      glyphMargin: false,
      contextmenu: false,
      fixedOverflowWidgets: true,
    })
    editorRef.current = editor
    editorPool.adopt(REVIEW_WINDOW, editor.getModifiedEditor(), host)
    const updates = editor.onDidUpdateDiff(() => {
      const count = editor.getLineChanges()?.length ?? 0
      const enter = enterRef.current
      enterRef.current = null
      if (enter && count > 0) goTo(enter === 'first' ? 0 : count - 1)
      else setStep((s) => ({ at: Math.min(s.at, Math.max(0, count - 1)), of: count }))
    })
    return () => {
      updates.dispose()
      editorPool.disown(REVIEW_WINDOW)
      editor.setModel(null)
      editor.dispose()
      editorRef.current = null
    }
  }, [goTo])

  const exists = !!change
  const language = change?.language ?? 'plaintext'
  const after = change?.after ?? ''
  const afterRef = useRef(after)
  afterRef.current = after
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !exists) return
    const original = monaco.editor.createModel(before, language)
    // The buffer shared with the canvas, so edits here are edits there.
    const modified = deleted ? monaco.editor.createModel('', language) : getModel(path, afterRef.current, language)
    editor.updateOptions({ readOnly: deleted })
    editor.setModel({ original, modified })
    return () => {
      editorRef.current?.setModel(null)
      // A comparison still being worked out fails loudly if its texts are gone.
      window.setTimeout(() => {
        original.dispose()
        if (deleted) modified.dispose()
      }, 5000)
    }
  }, [path, before, language, deleted, exists])

  const move = (by: 1 | -1) => {
    const next = step.at + by
    if (next >= 0 && next < step.of) return goTo(next)
    const other = paths[(index + by + paths.length) % paths.length]
    if (other === path) return goTo(by > 0 ? 0 : step.of - 1)
    enterRef.current = by > 0 ? 'first' : 'last'
    onShow(other)
  }

  return (
    <div className="review">
      <div className="review__editor" ref={hostRef} />
      <div className="review__foot">
        <button type="button" className="button" onClick={() => move(-1)} title="Previous change">
          ‹
        </button>
        <button type="button" className="button" onClick={() => move(1)} title="Next change">
          ›
        </button>
        <span className="review__position">
          {step.of > 0 && `Change ${step.at + 1} of ${step.of}, `}
          file {index + 1} of {paths.length}
        </span>
        {unsaved && isOnDisk(path) && (
          <button type="button" className="button" onClick={() => void saveFile(path)}>
            Save
          </button>
        )}
        {!deleted && (
          <button type="button" className="button" onClick={() => onLocate(path)}>
            Show on canvas
          </button>
        )}
        <button type="button" className="button" onClick={() => void undoChanges([path])}>
          Undo file
        </button>
        {canKeep && (
          <button type="button" className="button is-primary" onClick={() => keepChanges([path])}>
            Keep file
          </button>
        )}
      </div>
    </div>
  )
}
