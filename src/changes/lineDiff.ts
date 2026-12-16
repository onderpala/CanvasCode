/** One place where two versions differ. */
export interface Hunk {
  /** Line in the new version where it begins, from 1. Removed lines were before this line. */
  start: number
  /** How many lines from `start` on are new. */
  added: number
  /** The lines that are gone. */
  removed: string[]
}

/** With more differences than this, the differing part counts as replaced outright. */
const MOST_EDITS = 1500

const toLines = (text: string | null) => (text ? text.replace(/\r?\n$/, '').split(/\r?\n/) : [])

/** What changed between two versions, line by line; null is no file. */
export function diffLines(before: string | null, after: string | null): Hunk[] {
  const a = toLines(before)
  const b = toLines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  if (start === endA && start === endB) return []
  const matches = commonLines(a.slice(start, endA), b.slice(start, endB))
  const hunks: Hunk[] = []
  let x = start
  let y = start
  for (const [i, j] of [...matches.map(([i, j]) => [i + start, j + start]), [endA, endB]]) {
    if (i > x || j > y) hunks.push({ start: y + 1, added: j - y, removed: a.slice(x, i) })
    x = i + 1
    y = j + 1
  }
  return hunks
}

/** Pairs of equal lines in both, in order: Myers' shortest edit script, walked back. */
function commonLines(a: string[], b: string[]): Array<[number, number]> {
  const most = Math.min(a.length + b.length, MOST_EDITS)
  // Furthest x reached on each diagonal k, stored at k + most + 1.
  const reach = new Int32Array(2 * most + 3)
  const at = (k: number) => k + most + 1
  const steps: Int32Array[] = []
  for (let d = 0; d <= most; d++) {
    // Only diagonals -d…d matter to step d.
    steps.push(reach.slice(at(-d - 1), at(d + 1) + 1))
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && reach[at(k - 1)] < reach[at(k + 1)])
      let x = down ? reach[at(k + 1)] : reach[at(k - 1)] + 1
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++
      reach[at(k)] = x
      if (x >= a.length && x - k >= b.length) return walkBack(steps, a.length, b.length)
    }
  }
  return []
}

function walkBack(steps: Int32Array[], x: number, y: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = []
  for (let d = steps.length - 1; d >= 0; d--) {
    const reach = (k: number) => steps[d][k + d + 1]
    const k = x - y
    const down = k === -d || (k !== d && reach(k - 1) < reach(k + 1))
    const fromX = d === 0 ? 0 : down ? reach(k + 1) : reach(k - 1)
    const fromY = d === 0 ? 0 : fromX - (down ? k + 1 : k - 1)
    while (x > fromX && y > fromY) pairs.push([--x, --y])
    x = fromX
    y = fromY
  }
  return pairs.reverse()
}

export function countChangedLines(hunks: Hunk[]): { added: number; removed: number } {
  return {
    added: hunks.reduce((sum, hunk) => sum + hunk.added, 0),
    removed: hunks.reduce((sum, hunk) => sum + hunk.removed.length, 0),
  }
}
