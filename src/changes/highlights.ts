import { onModelChange, onModelCreated, peekModel } from '../canvas/models'
import { monaco } from '../monaco/setup'
import { useApp } from '../store'
import { useChanges } from './changes'
import { diffLines, type Hunk } from './lineDiff'

const RECOMPUTE_MS = 120
const MOST_SHOWN = 12

export const highlightsOn = () => !!useApp.getState().plugins['change-highlights']

/** Where `source`, the current text of a file, differs from before the change. Null without one. */
export function changedHunks(path: string, source: string): Hunk[] | null {
  const change = useChanges.getState().byPath[path]
  return change && highlightsOn() ? diffLines(change.before, source) : null
}

const decorated = new Map<string, { model: monaco.editor.ITextModel; ids: string[] }>()
const timers = new Map<string, number>()

function toDecorations(hunks: Hunk[], language: string, lineCount: number): monaco.editor.IModelDeltaDecoration[] {
  return hunks.flatMap(({ start, added, removed }) => {
    const gone = removed.slice(0, MOST_SHOWN)
    if (removed.length > MOST_SHOWN) gone.push(`… ${removed.length - MOST_SHOWN} more`)
    // A fence longer than any in the text, so the text cannot close it.
    const fence = '`'.repeat(Math.max(3, ...gone.map((line) => (line.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 0))))
    const hoverMessage =
      removed.length > 0 ? { value: `Before:\n${fence}${language}\n${gone.join('\n')}\n${fence}` } : undefined
    const ruler = (color: string) => ({ color: { id: color }, position: monaco.editor.OverviewRulerLane.Full })
    if (added > 0) {
      return [
        {
          range: new monaco.Range(start, 1, start + added - 1, 1),
          options: {
            isWholeLine: true,
            className: 'line-added',
            linesDecorationsClassName: removed.length > 0 ? 'line-mark is-replaced' : 'line-mark is-added',
            hoverMessage,
            overviewRuler: ruler('editorOverviewRuler.addedForeground'),
          },
        },
      ]
    }
    // Nothing is left to colour: mark the edge between the lines around it.
    const last = start > lineCount
    const line = last ? lineCount : start
    return [
      {
        range: new monaco.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: last ? 'line-removed is-below' : 'line-removed',
          linesDecorationsClassName: 'line-mark is-removed',
          hoverMessage,
          overviewRuler: ruler('editorOverviewRuler.deletedForeground'),
        },
      },
    ]
  })
}

function refresh(path: string): void {
  const model = peekModel(path)
  const known = decorated.get(path)
  if (!model) {
    decorated.delete(path)
    return
  }
  const hunks = changedHunks(path, model.getValue())
  if (!hunks && !known) return
  const before = known?.model === model ? known.ids : []
  const ids = model.deltaDecorations(
    before,
    hunks ? toDecorations(hunks, model.getLanguageId(), model.getLineCount()) : [],
  )
  if (hunks) decorated.set(path, { model, ids })
  else decorated.delete(path)
}

function refreshSoon(path: string): void {
  if (!(path in useChanges.getState().byPath) && !decorated.has(path)) return
  window.clearTimeout(timers.get(path))
  timers.set(
    path,
    window.setTimeout(() => {
      timers.delete(path)
      refresh(path)
    }, RECOMPUTE_MS),
  )
}

/** Keep changed lines coloured in every editor; the decorations live on the shared buffers. */
export function startHighlights(): () => void {
  const refreshAll = () => {
    for (const path of new Set([...decorated.keys(), ...Object.keys(useChanges.getState().byPath)])) refreshSoon(path)
  }
  refreshAll()
  const stops = [
    onModelCreated(refreshSoon),
    onModelChange(refreshSoon),
    useChanges.subscribe((s, prev) => {
      for (const path of new Set([...Object.keys(s.byPath), ...Object.keys(prev.byPath)])) {
        if (s.byPath[path] !== prev.byPath[path]) refreshSoon(path)
      }
    }),
    useApp.subscribe((s, prev) => {
      if (s.plugins['change-highlights'] !== prev.plugins['change-highlights']) refreshAll()
    }),
  ]
  return () => stops.forEach((stop) => stop())
}
