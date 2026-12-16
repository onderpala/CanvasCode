/**
 * Text size on a scale from 0 to 100, with the ordinary size in the middle:
 * 0 is half of it, 100 four times as large. Equal steps look equally large.
 */
export const MIDDLE = 50
const PX = 12

export const toPx = (size: number): number => Math.round(PX * 2 ** ((size - MIDDLE) / (size < MIDDLE ? 50 : 25)) * 100) / 100

export const validSize = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value))) : null

const STORAGE = 'canvascode:font-size'

export function storedSize(): number {
  try {
    const text = localStorage.getItem(STORAGE)
    return (text === null ? null : validSize(Number(text))) ?? MIDDLE
  } catch {
    return MIDDLE
  }
}

export function storeSize(size: number): void {
  try {
    localStorage.setItem(STORAGE, String(size))
  } catch {
    // Until the app closes, then.
  }
}
