import { monaco } from './setup'
import { clearPreviewSnapshots } from '../canvas/colorize'
import type { Theme } from '../store'

let applied: Theme = 'dark'

/**
 * Switch Monaco's theme and drop cached preview bitmaps (they are rasterised
 * with the active theme's token colours, so they must be rebuilt).
 * Idempotent — PreviewTier and App can both call it without ordering worries.
 */
export function applyMonacoTheme(theme: Theme): void {
  if (theme === applied) return
  applied = theme
  monaco.editor.setTheme(theme === 'light' ? 'canvascode-light' : 'canvascode')
  clearPreviewSnapshots()
}
