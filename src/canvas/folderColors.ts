import type { Preferences } from '../store'
import { FOLDER_HUES } from './folders'

/** The same six, with less colour in them: easier on the eyes over a long day. */
export const CALM_HUES = ['#7790c4', '#b8976a', '#6aa48e', '#ad7f9d', '#8f86c0', '#909a6c']

type Look = Pick<Preferences, 'folderColors' | 'calmColors' | 'fadeFolderColors'>

/** Colour of a folder, or null for the plain border colour. */
export function hueColor(hue: number | null, look: Look): string | null {
  if (hue === null || look.folderColors === 'off') return null
  const hues = look.calmColors ? CALM_HUES : FOLDER_HUES
  return hues[hue % hues.length]
}

/** Opacity of a folder's fill and border at full strength. */
export function regionAlpha(look: Look): { fill: number; border: number } {
  if (look.folderColors === 'full') return { fill: 0.08, border: 0.42 }
  if (look.folderColors === 'subtle') return { fill: 0.045, border: 0.28 }
  return { fill: 0, border: 0.22 }
}

/**
 * How much of that is left at a zoom: all of it from afar, where the colours help
 * to find your way, and only a faint outline close up, where the code is what counts.
 */
export function zoomFade(zoom: number, look: Look): { fill: number; border: number } {
  if (!look.fadeFolderColors || look.folderColors === 'off') return { fill: 1, border: 1 }
  const t = Math.min(1, Math.max(0, (zoom - 0.3) / 0.6))
  const eased = t * t * (3 - 2 * t)
  return { fill: 1 - eased, border: 1 - 0.6 * eased }
}
