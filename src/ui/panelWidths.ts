/** Widths of everything along the sides of the window, kept between runs. */
export interface PanelWidths {
  explorer: number
  plugins: number
  /** Windows docked on each side. */
  left: number
  right: number
}

const STORAGE = 'canvascode:panel-widths'
const DOCK_WIDTH = 440
export const INITIAL_WIDTHS: PanelWidths = { explorer: 240, plugins: 330, left: DOCK_WIDTH, right: DOCK_WIDTH }

export function storedWidths(): PanelWidths {
  let stored: Partial<Record<string, unknown>> = {}
  try {
    stored = (JSON.parse(localStorage.getItem(STORAGE) ?? '{}') ?? {}) as Record<string, unknown>
  } catch {
    // Not readable: the usual widths, then.
  }
  const widths = { ...INITIAL_WIDTHS }
  for (const key of Object.keys(widths) as (keyof PanelWidths)[]) {
    const value = stored[key]
    if (typeof value === 'number' && value >= 100 && value <= 4000) widths[key] = value
  }
  return widths
}

export function storeWidths(widths: PanelWidths): void {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(widths))
  } catch {
    // Lasts until the app closes, then.
  }
}
