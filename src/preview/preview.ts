import { create } from 'zustand'
import { openUrl } from '../browser/browser'
import type { PickedElement } from './picker'

export const DEVICES = { fill: 0, tablet: 820, phone: 390 } as const
export type Device = keyof typeof DEVICES

interface PreviewState {
  device: Device
  /** Goes with the next message to Claude until dismissed. */
  picked: { url: string; element: PickedElement } | null
}

/** Open an address in the web window, such as the one a dev server printed. */
export const openInPreview = (url: string): void => openUrl(url)

export const usePreview = create<PreviewState>(() => ({ device: 'fill', picked: null }))
