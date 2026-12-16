import { canvas } from '/canvascode.js'

/** The comments in one file, with their line numbers. */
export async function findIn(path) {
  const text = await canvas.files.read(path)
  if (!/TODO|FIXME/.test(text)) return []
  return text.split('\n').flatMap((line, index) => {
    const found = /\b(TODO|FIXME)\b[:\s]*(.*)/.exec(line)
    return found ? [{ line: index + 1, kind: found[1], text: found[2].replace(/(\*\/|-->)\s*$/, '').trim() }] : []
  })
}
