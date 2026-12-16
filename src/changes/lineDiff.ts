/** Above this many comparisons, the differing part counts as replaced outright. */
const MOST_WORK = 4_000_000

const toLines = (text: string | null) => (text ? text.replace(/\r?\n$/, '').split(/\r?\n/) : [])

/** How many lines were added and removed between two versions; null is no file. */
export function countChangedLines(before: string | null, after: string | null): { added: number; removed: number } {
  let a = toLines(before)
  let b = toLines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  a = a.slice(start, a.length - end)
  b = b.slice(start, b.length - end)
  if (a.length * b.length > MOST_WORK) return { added: b.length, removed: a.length }
  // Longest common subsequence, keeping one row at a time.
  let row = new Uint32Array(b.length + 1)
  for (const line of a) {
    const next = new Uint32Array(b.length + 1)
    for (let j = 0; j < b.length; j++) {
      next[j + 1] = line === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j])
    }
    row = next
  }
  return { added: b.length - row[b.length], removed: a.length - row[b.length] }
}
