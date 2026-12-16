import { monaco } from '../monaco/setup'
import { toPx } from './fontSize'
import { useApp } from '../store'
import type { EditorMetrics } from './fitSize'

/**
 * A fixed pool of Monaco editor instances, rotated between canvas nodes.
 *
 * Constructing an editor is the expensive part (DOM, view zones, listeners);
 * swapping which model it displays is cheap. So we build at most `max` editors
 * for the lifetime of the app and move them between nodes as the viewport
 * changes, rather than mounting one per visible file.
 */

interface Slot {
  editor: monaco.editor.IStandaloneCodeEditor
  dom: HTMLDivElement
  owner: string | null
  lastUsed: number
}

let ownerSeq = 0

/**
 * Owner keys identify one mounted component instance, not a node id. After a
 * Reset / Open folder the new node reuses the same id as the old one; if the
 * owner were just the id, the old component's unmount cleanup could run after
 * the new component acquired its slot and release it out from under it.
 */
export function newOwnerKey(kind: 'node' | 'overlay', id: string): string {
  return `${kind}:${id}#${++ownerSeq}`
}

const BASE_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: false,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  renderLineHighlight: 'none',
  // Shows where in the file changed lines are.
  overviewRulerLanes: 1,
  overviewRulerBorder: false,
  occurrencesHighlight: 'off',
  hideCursorInOverviewRuler: true,
  scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
  lineNumbersMinChars: 3,
  folding: false,
  glyphMargin: false,
  contextmenu: false,
  fixedOverflowWidgets: true,
}

class EditorPool {
  private slots: Slot[] = []
  /** Editors outside the pool, for windows attached to the screen. */
  private dedicated = new Map<string, Slot>()
  private max = 6
  private tick = 0

  setMax(max: number): void {
    this.max = Math.max(1, max)
    this.trim()
    this.report()
  }

  /** Build one idle editor ahead of time so crossing the live threshold skips Monaco create cost. */
  prewarmOne(): boolean {
    if (this.slots.length >= this.max) return false
    this.create()
    this.report()
    return true
  }

  /** How large text of this size is in the editors, which make up the live cards. */
  metrics(px = toPx(useApp.getState().fontSize)): EditorMetrics {
    if (this.slots.length === 0) this.create()
    const { editor } = this.slots[0]
    // `acquire` sets the size of the mode in use; cards are measured at the plain one.
    const { typicalHalfwidthCharacterWidth, fontSize } = editor.getOption(monaco.editor.EditorOption.fontInfo)
    return {
      charWidth: (typicalHalfwidthCharacterWidth / fontSize) * px,
      lineHeight: Math.round(px * 1.5),
    }
  }

  get slotCount(): number {
    return this.slots.length
  }

  get liveCount(): number {
    return this.slots.filter((s) => s.owner !== null).length
  }

  /** The buffer the user is typing in, if any. */
  focusedModel(): monaco.editor.ITextModel | null {
    return [...this.slots, ...this.dedicated.values()].find((s) => s.editor.hasTextFocus())?.editor.getModel() ?? null
  }

  /** Focus the editor `element` belongs to, if it is in one. */
  focusAt(element: Element): void {
    ;[...this.slots, ...this.dedicated.values()].find((s) => s.dom.contains(element))?.editor.focus()
  }

  /** An editor that stays with `owner` until released, whatever the pool does. */
  dedicate(
    owner: string,
    host: HTMLElement,
    model: monaco.editor.ITextModel,
    fontSize: number,
  ): monaco.editor.IStandaloneCodeEditor {
    const dom = document.createElement('div')
    dom.className = 'pooled-editor'
    host.appendChild(dom)
    const editor = monaco.editor.create(dom, {
      ...BASE_OPTIONS,
      model,
      fontSize,
      lineHeight: Math.round(fontSize * 1.5),
      dimension: { width: host.clientWidth, height: host.clientHeight },
    })
    this.dedicated.set(owner, { editor, dom, owner, lastUsed: 0 })
    return editor
  }

  setDedicatedFont(owner: string, fontSize: number): void {
    this.dedicated.get(owner)?.editor.updateOptions({ fontSize, lineHeight: Math.round(fontSize * 1.5) })
  }

  releaseDedicated(owner: string): void {
    const slot = this.dedicated.get(owner)
    if (!slot) return
    this.dedicated.delete(owner)
    // The model is shared with the canvas and outlives the editor.
    slot.editor.setModel(null)
    slot.editor.dispose()
    slot.dom.remove()
  }

  /** Let saving and the text menu find an editor made and disposed elsewhere. */
  adopt(owner: string, editor: monaco.editor.IStandaloneCodeEditor, dom: HTMLDivElement): void {
    this.dedicated.set(owner, { editor, dom, owner, lastUsed: 0 })
  }

  disown(owner: string): void {
    this.dedicated.delete(owner)
  }

  /** Scroll to a line wherever the buffer is shown, except where the user is typing. */
  reveal(model: monaco.editor.ITextModel, line: number): void {
    for (const { editor, owner } of [...this.slots, ...this.dedicated.values()]) {
      if (owner !== null && editor.getModel() === model && !editor.hasTextFocus()) {
        editor.revealLineInCenterIfOutsideViewport(line)
      }
    }
  }

  focusDedicated(owner: string): void {
    this.dedicated.get(owner)?.editor.focus()
  }

  /** Every editor currently assigned to a node — used by the hit-test check. */
  owned(): Array<{ owner: string; editor: monaco.editor.IStandaloneCodeEditor }> {
    const out: Array<{ owner: string; editor: monaco.editor.IStandaloneCodeEditor }> = []
    for (const slot of this.slots) {
      if (slot.owner !== null) out.push({ owner: slot.owner, editor: slot.editor })
    }
    return out
  }

  /**
   * Give `owner` an editor showing `model`, mounted inside `host`.
   * Returns the editor, or null if the pool is full of higher-priority owners.
   */
  acquire(
    owner: string,
    host: HTMLElement,
    model: monaco.editor.ITextModel,
    fontSize: number,
  ): monaco.editor.IStandaloneCodeEditor | null {
    const slot = this.slotFor(owner)
    if (!slot) return null

    slot.owner = owner
    slot.lastUsed = ++this.tick

    if (slot.dom.parentElement !== host) {
      host.appendChild(slot.dom)
    }
    if (slot.editor.getModel() !== model) {
      slot.editor.setModel(model)
    }
    if (slot.editor.getOption(monaco.editor.EditorOption.fontSize) !== fontSize) {
      slot.editor.updateOptions({ fontSize, lineHeight: Math.round(fontSize * 1.5) })
    }
    this.report()
    return slot.editor
  }

  /** Detach the editor owned by `owner`, if any, and return it to the pool. */
  release(owner: string): void {
    const slot = this.slots.find((s) => s.owner === owner)
    if (!slot) return
    slot.owner = null
    slot.dom.remove()
    this.trim()
    this.report()
  }

  /** Re-measure an owner's editor after its container changed size. */
  layout(owner: string, width?: number, height?: number): void {
    const slot = this.slots.find((s) => s.owner === owner)
    if (!slot) return
    if (width !== undefined && height !== undefined) {
      slot.editor.layout({ width, height })
    } else {
      slot.editor.layout()
    }
  }

  private slotFor(owner: string): Slot | null {
    const own = this.slots.find((s) => s.owner === owner)
    if (own) return own

    const free = this.slots.find((s) => s.owner === null)
    if (free) return free

    if (this.slots.length < this.max) return this.create()

    // Pool exhausted — evict the least-recently-used slot.
    let lru: Slot | null = null
    for (const slot of this.slots) {
      if (!lru || slot.lastUsed < lru.lastUsed) lru = slot
    }
    if (!lru) return null
    lru.owner = null
    lru.dom.remove()
    return lru
  }

  /**
   * Drop idle slots beyond `max`. Slots still owned by a mounted node are kept
   * until their owner releases them — disposing a live editor under its node
   * leaves the node blank until something else forces a re-acquire.
   */
  private trim(): void {
    while (this.slots.length > this.max) {
      const idle = this.slots.findIndex((s) => s.owner === null)
      if (idle === -1) break
      const [victim] = this.slots.splice(idle, 1)
      victim.editor.dispose()
      victim.dom.remove()
    }
  }

  private report(): void {
    useApp.getState().setStats({ liveEditors: this.liveCount, poolSlots: this.slotCount })
  }

  private create(): Slot {
    const dom = document.createElement('div')
    dom.className = 'pooled-editor'
    // Monaco measures on construction; give it a real size in a real document
    // or it initialises with a zero viewport and renders nothing on first mount.
    dom.style.width = '400px'
    dom.style.height = '300px'
    document.body.appendChild(dom)

    const editor = monaco.editor.create(dom, BASE_OPTIONS)
    dom.remove()

    const slot: Slot = { editor, dom, owner: null, lastUsed: ++this.tick }
    this.slots.push(slot)
    return slot
  }
}

export const editorPool = new EditorPool()
