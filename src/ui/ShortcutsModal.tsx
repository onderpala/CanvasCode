import { useEffect } from 'react'

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl/Cmd + O', 'Open folder'],
  ['Ctrl/Cmd + S', 'Save the file being edited or selected'],
  ['Ctrl/Cmd + Shift + S', 'Save all files'],
  ['Ctrl/Cmd + Shift + R', 'Reset board'],
  ['Ctrl/Cmd + B', 'Toggle Explorer'],
  ['Ctrl/Cmd + Shift + G', 'Show or hide Git'],
  ['Ctrl/Cmd + J', 'Show or hide Claude Code'],
  ['Ctrl/Cmd + T', 'Show or hide terminals'],
  ['Ctrl/Cmd + Shift + T', 'New terminal'],
  ['Ctrl/Cmd + Shift + B', 'Show or hide the web window'],
  ['Ctrl/Cmd + Shift + K', 'Lock or unlock the canvas'],
  ['Ctrl/Cmd + Shift + P', 'Toggle Plugins panel'],
  ['Ctrl/Cmd + Shift + L', 'Toggle light / dark theme'],
  ['1 / 2 / 3', 'Switch mode: Naive / Counter-scale / Overlay'],
  ['F', 'Fit view'],
  ['H', 'Hide the selected files (in the Explorer: the current row)'],
  ['A', 'Attach the selected file to the screen (in the Explorer: attach or return the current file)'],
  ['F2 / Delete', 'In the Explorer: rename the current row, or move it to the trash'],
  ['Shift + H', 'Show all hidden files'],
  ['Ctrl/Cmd + Shift + H', 'Hide and show folders and files, many at once'],
  ['Shift + drag', 'Draw a box around cards and windows to move them together (a plain drag while locked)'],
  ['Ctrl/Cmd + Shift + A', 'Pick everything in view'],
  ['Alt + 1 … 9', 'Go to a saved view (unlocking puts everything back)'],
  ['Right-click', 'Menu for a file, folder, editor or panel'],
  ['Space + drag, or middle button', 'Move the canvas, also over files'],
  ['Ctrl/Cmd + = / −', 'Zoom in / out'],
  ['Ctrl/Cmd + 0', 'Reset zoom to 100%'],
  ['?', 'Show this dialog'],
]

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <h2>Keyboard shortcuts</h2>
          <button type="button" className="modal__close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <table className="shortcuts">
          <tbody>
            {SHORTCUTS.map(([keys, label]) => (
              <tr key={keys}>
                <td>
                  <kbd>{keys}</kbd>
                </td>
                <td>{label}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="modal__note">
          Shortcuts are ignored while typing in a text field or a live editor. The same actions
          are available from the application menu and the native Electron menu. Select a file
          window on the canvas to reveal its resize handles.
        </p>
      </div>
    </div>
  )
}
