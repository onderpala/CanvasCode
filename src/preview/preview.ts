import { create } from 'zustand'
import type { PickedElement } from './picker'

export const DEVICES = { fill: 0, tablet: 820, phone: 390 } as const
export type Device = keyof typeof DEVICES

interface PreviewState {
  /** The page shown, also while the window is closed or moved; null before the first one. */
  url: string | null
  device: Device
  /** Goes with the next message to Claude until dismissed. */
  picked: { url: string; element: PickedElement } | null
}

/** Set while the window is open, to send it to another page. */
export const previewControls: { go: ((url: string) => void) | null } = { go: null }

export function openInPreview(url: string): void {
  if (previewControls.go) previewControls.go(url)
  else usePreview.setState({ url })
}

export const usePreview = create<PreviewState>(() => ({ url: null, device: 'fill', picked: null }))
