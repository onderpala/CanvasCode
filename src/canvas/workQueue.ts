/**
 * Idle-time work queue for expensive canvas operations (Monaco editor creation,
 * layout and font changes).
 *
 * Doing six editor layouts in one React commit produced a ~60 ms frame at the
 * live-threshold crossing. Jobs are instead spread across idle slices so the
 * page keeps hitting vsync while editors settle.
 */

export interface WorkHandle {
  cancel: () => void
}

interface QueueItem {
  cancelled: boolean
  fn: () => void
}

const queue: QueueItem[] = []
let scheduled = false
let fallbackTimer: number | undefined

function hasIdleCallback(): boolean {
  return typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
}

function schedule(): void {
  if (scheduled) return
  scheduled = true
  if (hasIdleCallback()) {
    window.requestIdleCallback((deadline) => flush(deadline), { timeout: 50 })
  } else {
    fallbackTimer = window.setTimeout(() => flush(undefined), 0)
  }
}

function flush(deadline: IdleDeadline | undefined): void {
  scheduled = false
  fallbackTimer = undefined
  let did = false
  while (queue.length > 0) {
    // Each editor layout takes ~3–8 ms; run one job per idle slice, and only
    // take another if the browser says there is plenty of idle time left.
    if (did && (!deadline || deadline.timeRemaining() < 6 || deadline.didTimeout)) break
    const job = queue.shift()
    if (!job) break
    if (job.cancelled) continue
    job.fn()
    did = true
  }
  if (queue.length > 0) schedule()
}

export function scheduleCanvasWork(fn: () => void): WorkHandle {
  const item: QueueItem = { cancelled: false, fn }
  queue.push(item)
  schedule()
  return {
    cancel: () => {
      item.cancelled = true
    },
  }
}

export function cancelAllCanvasWork(): void {
  for (const item of queue) item.cancelled = true
  queue.length = 0
  if (fallbackTimer !== undefined) {
    window.clearTimeout(fallbackTimer)
    fallbackTimer = undefined
  }
}
