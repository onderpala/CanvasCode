import { useApp, type ZoomMode } from '../store'

const MODES: Array<{ value: ZoomMode; label: string; hint: string }> = [
  { value: 'naive', label: 'Naive', hint: 'No compensation — the baseline problem: blurry text, drifting clicks' },
  { value: 'counter', label: 'Counter-scale', hint: 'Editor laid out at fontSize x zoom, wrapper scaled by 1/zoom' },
  { value: 'overlay', label: 'Overlay', hint: 'Editors in an un-transformed layer, positioned by hand' },
]

interface ToolbarProps {
  onOpenFolder: () => void
  onReset: () => void
  onSelfTest: () => void
  loading: boolean
  fileCount: number
  /** Files found in the opened folder, when that is more than the board shows. */
  totalFiles: number
  hiddenCount: number
  onShowHidden: () => void
}

export function Toolbar({
  onOpenFolder,
  onReset,
  onSelfTest,
  loading,
  fileCount,
  totalFiles,
  hiddenCount,
  onShowHidden,
}: ToolbarProps) {
  const mode = useApp((s) => s.mode)
  const setMode = useApp((s) => s.setMode)
  const poolMax = useApp((s) => s.poolMax)
  const setPoolMax = useApp((s) => s.setPoolMax)
  const liveThreshold = useApp((s) => s.liveThreshold)
  const setLiveThreshold = useApp((s) => s.setLiveThreshold)
  const previewThreshold = useApp((s) => s.previewThreshold)
  const setPreviewThreshold = useApp((s) => s.setPreviewThreshold)
  const showStats = useApp((s) => s.showStats)
  const toggleStats = useApp((s) => s.toggleStats)

  return (
    <div className="toolbar">
      <div className="toolbar__group" role="radiogroup" aria-label="Zoom compensation mode">
        {MODES.map((m) => (
          <button
            key={m.value}
            role="radio"
            aria-checked={mode === m.value}
            title={m.hint}
            className={`toolbar__mode${mode === m.value ? ' is-active' : ''}`}
            onClick={() => setMode(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <label className="toolbar__field">
        Pool
        <input
          type="range"
          min={1}
          max={16}
          value={poolMax}
          onChange={(e) => setPoolMax(Number(e.target.value))}
        />
        <span className="toolbar__value">{poolMax}</span>
      </label>

      <label className="toolbar__field">
        Live @
        <input
          type="range"
          min={0.2}
          max={1.5}
          step={0.05}
          value={liveThreshold}
          onChange={(e) => setLiveThreshold(Number(e.target.value))}
        />
        <span className="toolbar__value">{liveThreshold.toFixed(2)}</span>
      </label>

      <label className="toolbar__field">
        Preview @
        <input
          type="range"
          min={0.05}
          max={0.8}
          step={0.05}
          value={previewThreshold}
          onChange={(e) => setPreviewThreshold(Number(e.target.value))}
        />
        <span className="toolbar__value">{previewThreshold.toFixed(2)}</span>
      </label>

      <div className="toolbar__spacer" />

      <span className="toolbar__count">
        {totalFiles > fileCount
          ? `${fileCount.toLocaleString('en')} of ${totalFiles.toLocaleString('en')} files`
          : `${fileCount.toLocaleString('en')} files`}
      </span>
      {hiddenCount > 0 && (
        <button className="toolbar__hidden" onClick={onShowHidden} title="Show all hidden files (Shift+H)">
          {hiddenCount.toLocaleString('en')} hidden <span>Show all</span>
        </button>
      )}
      <button
        className="toolbar__button"
        onClick={onSelfTest}
        title="Click a known glyph in every live editor and measure where Monaco places the caret"
      >
        Test clicks
      </button>
      <button className="toolbar__button" onClick={onOpenFolder} disabled={loading}>
        {loading ? 'Loading…' : 'Open folder…'}
      </button>
      <button className="toolbar__button" onClick={onReset} disabled={loading}>
        Reset
      </button>
      <button className="toolbar__button" onClick={toggleStats}>
        {showStats ? 'Hide stats' : 'Show stats'}
      </button>
    </div>
  )
}
