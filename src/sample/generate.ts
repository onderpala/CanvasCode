import type { FileNodeData, FileNodeType } from '../canvas/FileNode'
import { placeByFolder } from '../canvas/placeByFolder'

interface Template {
  name: string
  language: string
  body: (i: number) => string
}

const TEMPLATES: Template[] = [
  {
    name: 'service.ts',
    language: 'typescript',
    body: (i) => `import { EventEmitter } from 'node:events'
import type { Session, Transcript } from './types'

/** Coordinates agent sessions for workspace ${i}. */
export class SessionService extends EventEmitter {
  private readonly sessions = new Map<string, Session>()
  private disposed = false

  constructor(private readonly maxConcurrent = ${4 + (i % 6)}) {
    super()
  }

  async start(workspace: string, prompt: string): Promise<Session> {
    if (this.disposed) throw new Error('service disposed')
    if (this.sessions.size >= this.maxConcurrent) {
      throw new Error(\`at capacity: \${this.maxConcurrent}\`)
    }

    const session: Session = {
      id: crypto.randomUUID(),
      workspace,
      status: 'running',
      startedAt: Date.now(),
      transcript: [],
    }

    this.sessions.set(session.id, session)
    this.emit('session:start', session)
    return session
  }

  append(id: string, entry: Transcript): void {
    const session = this.sessions.get(id)
    if (!session) return
    session.transcript.push(entry)
    this.emit('session:append', id, entry)
  }

  stop(id: string): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    session.status = 'stopped'
    this.sessions.delete(id)
    this.emit('session:stop', session)
    return true
  }

  dispose(): void {
    for (const id of [...this.sessions.keys()]) this.stop(id)
    this.disposed = true
    this.removeAllListeners()
  }
}
`,
  },
  {
    name: 'reducer.ts',
    language: 'typescript',
    body: (i) => `import { produce } from 'immer'

export interface State {
  nodes: Record<string, NodeState>
  selection: string[]
  revision: number
}

export interface NodeState {
  id: string
  x: number
  y: number
  pinned: boolean
}

export type Action =
  | { type: 'move'; id: string; x: number; y: number }
  | { type: 'select'; ids: string[] }
  | { type: 'pin'; id: string; pinned: boolean }
  | { type: 'remove'; id: string }

const INITIAL_REVISION = ${100 + i}

export const initialState: State = {
  nodes: {},
  selection: [],
  revision: INITIAL_REVISION,
}

export function reducer(state: State, action: Action): State {
  return produce(state, (draft) => {
    draft.revision++
    switch (action.type) {
      case 'move': {
        const node = draft.nodes[action.id]
        if (!node || node.pinned) return
        node.x = action.x
        node.y = action.y
        return
      }
      case 'select':
        draft.selection = [...new Set(action.ids)]
        return
      case 'pin': {
        const node = draft.nodes[action.id]
        if (node) node.pinned = action.pinned
        return
      }
      case 'remove':
        delete draft.nodes[action.id]
        draft.selection = draft.selection.filter((id) => id !== action.id)
        return
    }
  })
}
`,
  },
  {
    name: 'layout.css',
    language: 'css',
    body: (i) => `:root {
  --surface: #151922;
  --surface-raised: #1c2230;
  --border: #2a3242;
  --text: #e6edf3;
  --muted: #8b98ab;
  --accent: hsl(${(i * 47) % 360} 70% 58%);
  --radius: ${4 + (i % 5)}px;
}

.panel {
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.panel__header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: var(--surface-raised);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  color: var(--muted);
}

.panel__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.panel--focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}

@media (prefers-reduced-motion: no-preference) {
  .panel {
    transition: border-color 120ms ease, box-shadow 120ms ease;
  }
}
`,
  },
  {
    name: 'worker.js',
    language: 'javascript',
    body: (i) => `const QUEUE_LIMIT = ${32 + i * 4}
const queue = []
let draining = false

self.onmessage = (event) => {
  const { type, payload } = event.data
  if (type === 'enqueue') {
    if (queue.length >= QUEUE_LIMIT) {
      self.postMessage({ type: 'rejected', reason: 'queue-full' })
      return
    }
    queue.push(payload)
    schedule()
  } else if (type === 'flush') {
    queue.length = 0
    self.postMessage({ type: 'flushed' })
  }
}

function schedule() {
  if (draining) return
  draining = true
  queueMicrotask(drain)
}

async function drain() {
  while (queue.length > 0) {
    const item = queue.shift()
    try {
      const result = await handle(item)
      self.postMessage({ type: 'done', id: item.id, result })
    } catch (error) {
      self.postMessage({ type: 'error', id: item.id, message: String(error) })
    }
  }
  draining = false
}

async function handle(item) {
  const start = performance.now()
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.text))
  return {
    hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
    elapsed: performance.now() - start,
  }
}
`,
  },
  {
    name: 'notes.md',
    language: 'markdown',
    body: (i) => `# Design note ${i}

## Problem

The canvas holds more panes than we can afford to render as live editors.
At 40+ nodes a naive implementation mounts 40 editor instances and the
frame budget is gone before we draw anything.

## Approach

Three tiers, switched on zoom:

1. **Block** — filename and a shape sketch. Costs nothing.
2. **Preview** — colorised static HTML from the same tokenizer. Cheap.
3. **Live** — a pooled Monaco instance. Expensive, strictly rationed.

## Open questions

- [ ] Does counter-scaling hold up during a fast pinch-zoom?
- [ ] Where should the live/preview threshold sit — 0.5? 0.7?
- [ ] Can the preview tier be a cached bitmap instead of DOM?
- [x] Do two nodes on the same file share a buffer? *Yes — shared model.*

> Editors hold the view, models hold the text. Everything follows from that.
`,
  },
  {
    name: 'config.json',
    language: 'json',
    body: (i) => `{
  "name": "workspace-${i}",
  "version": "1.${i}.0",
  "canvas": {
    "grid": ${16 + (i % 3) * 8},
    "snapToGrid": ${i % 2 === 0},
    "minZoom": 0.05,
    "maxZoom": 4
  },
  "lod": {
    "previewThreshold": 0.25,
    "liveThreshold": 0.6,
    "poolSize": ${4 + (i % 5)}
  },
  "agents": {
    "model": "claude-opus-5",
    "maxConcurrent": ${2 + (i % 4)},
    "tools": ["read", "edit", "bash", "grep"]
  }
}
`,
  },
]

/** Where each template's copies live, cycled, so the sample has a real hierarchy. */
const FOLDERS: Record<string, string[]> = {
  'service.ts': ['src/services', 'src/services/agents'],
  'reducer.ts': ['src/state'],
  'layout.css': ['src/ui/styles', 'src/ui'],
  'worker.js': ['src/workers'],
  'notes.md': ['docs', 'docs/decisions'],
  'config.json': ['config'],
}

const SAMPLE_ROOT = 'sample'

export function generateNodes(count = 42): FileNodeType[] {
  const files: Array<{ id: string; data: FileNodeData }> = []

  for (let i = 0; i < count; i++) {
    const template = TEMPLATES[i % TEMPLATES.length]
    const suffix = Math.floor(i / TEMPLATES.length)
    const name = suffix === 0 ? template.name : template.name.replace('.', `-${suffix}.`)
    const folders = FOLDERS[template.name]
    const folder = `${SAMPLE_ROOT}/${folders[suffix % folders.length]}`

    files.push({
      id: `node-${i}`,
      data: {
        path: `${folder}/${name}`,
        folder,
        name,
        language: template.language,
        content: template.body(i),
        width: 440,
        height: 320,
      },
    })
  }

  // Two nodes on the same file — edits in one appear in the other because they
  // share a Monaco model. This is the shared-buffer demo.
  const twin = files[0]
  files.push({
    id: 'node-twin',
    data: { ...twin.data, name: `${twin.data.name} (same buffer)` },
  })

  return placeByFolder(files)
}
