import { HEADER_HEIGHT } from './languages'

export interface CardSize {
  width: number
  height: number
}

/** Measures of the editor's font and layout. */
export interface EditorMetrics {
  charWidth: number
  lineHeight: number
}

/** The size of a card that has not been fitted. */
export const DEFAULT_SIZE: CardSize = { width: 440, height: 320 }

/** Beyond these, a card scrolls: one huge file should not push the others away. */
const MOST_COLUMNS = 120
const MOST_LINES = 80
const MIN: CardSize = { width: 280, height: 160 }
/** Reading more of a long file would not tell much more about its width. */
const MOST_SCANNED = 60_000
const TAB = 4
/** Between the line numbers and the text. */
const GUTTER = 10
/** Scrollbar, and a little air after the longest line. */
const RIGHT = 24
const SCROLLBAR = 8

/** The card size at which a file can be read without scrolling, within limits. */
export function fitSize(text: string, { charWidth, lineHeight }: EditorMetrics): CardSize {
  let lines = 1
  let column = 0
  let longest = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 10) {
      lines++
      column = 0
      // Wide enough and long enough already: the rest changes nothing.
      if (lines > MOST_LINES && (longest >= MOST_COLUMNS || i > MOST_SCANNED)) break
    } else if (code !== 13) {
      column += code === 9 ? TAB - (column % TAB) : code >= 0x1100 && isWide(code) ? 2 : 1
      if (column > longest) longest = column
    }
  }
  const digits = Math.max(3, String(lines).length)
  const left = digits * charWidth + GUTTER
  const cut = longest > MOST_COLUMNS
  return {
    width: Math.ceil(Math.max(MIN.width, left + Math.min(longest, MOST_COLUMNS) * charWidth + RIGHT)),
    height: Math.ceil(
      Math.max(MIN.height, HEADER_HEIGHT + Math.min(lines, MOST_LINES) * lineHeight + (cut ? SCROLLBAR : 0) + 4),
    ),
  }
}

/** Chinese, Japanese and Korean characters take the room of two. */
const isWide = (code: number) =>
  code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) ||
  (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60)
