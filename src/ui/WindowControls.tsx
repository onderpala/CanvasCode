import { useEffect, useState } from 'react'

/** Minimise, maximise and close for the frameless window on Windows and Linux. */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false)
  const bridge = window.canvas

  useEffect(() => bridge?.onMaximizedChange?.(setMaximized), [bridge])

  // A browser tab has its own buttons, and macOS draws its traffic lights.
  if (!bridge?.windowControl || bridge.platform === 'darwin') return null
  const control = bridge.windowControl

  return (
    <div className="window-controls">
      <button type="button" aria-label="Minimize" title="Minimize" onClick={() => control('minimize')}>
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M2 6.5h8" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        title={maximized ? 'Restore' : 'Maximize'}
        onClick={() => control('toggle-maximize')}
      >
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d={maximized ? 'M2 4.5h5.5v5.5H2zM4.5 4.5V2H10v5.5H7.5' : 'M2.5 2.5h7v7h-7z'} />
        </svg>
      </button>
      <button
        type="button"
        className="window-controls__close"
        aria-label="Close"
        title="Close"
        onClick={() => control('close')}
      >
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="m2.5 2.5 7 7m0-7-7 7" />
        </svg>
      </button>
    </div>
  )
}
