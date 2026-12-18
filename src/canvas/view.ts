import type { ReactFlowInstance } from '@xyflow/react'
import { create } from 'zustand'
import type { Rect } from './folders'
import { useApp } from '../store'

/**
 * The canvas fills the window and side panels lie over it, so opening or
 * resizing one never moves what is on it. This is the part left uncovered,
 * as the width covered on each side.
 */
export const useCovered = create<{ left: number; right: number }>(() => ({ left: 0, right: 0 }))

export const CLEAR_VIEW = 'clear-view'

/** The uncovered part right now, in screen pixels. */
export const clearView = (): DOMRect => document.querySelector(`.${CLEAR_VIEW}`)!.getBoundingClientRect()

interface Instance {
  setViewport: ReactFlowInstance['setViewport']
}

/** Bring a point of the board to the middle of the uncovered part. */
export function centreOn(inst: Instance, x: number, y: number, zoom: number, duration: number, force = false): void {
  // A locked canvas stays where the user put it, whatever asks to move it.
  if (useApp.getState().canvasLocked && !force) return
  const view = clearView()
  const canvas = document.querySelector('.canvas-wrap')!.getBoundingClientRect()
  void inst.setViewport(
    {
      x: view.x - canvas.x + view.width / 2 - x * zoom,
      y: view.y - canvas.y + view.height / 2 - y * zoom,
      zoom,
    },
    { duration },
  )
}

export const MIN_ZOOM = 0.01
export const MAX_ZOOM = 4

/** Show all of `rect`, with room around it as a part of its size. */
export function frame(inst: Instance, rect: Rect, padding: number, duration: number): void {
  const view = clearView()
  const zoom = Math.min(view.width / rect.width, view.height / rect.height) / (1 + padding)
  centreOn(inst, rect.x + rect.width / 2, rect.y + rect.height / 2, Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)), duration)
}
