import { useApp } from '../store'
import type { HitTestReport } from '../canvas/hitTest'

export function Stats() {
  const show = useApp((s) => s.showStats)
  const stats = useApp((s) => s.stats)
  const zoom = useApp((s) => s.zoom)
  const settledZoom = useApp((s) => s.settledZoom)
  const mode = useApp((s) => s.mode)
  const selfTest = useApp((s) => s.selfTest)

  if (!show) return null

  const settling = Math.abs(zoom - settledZoom) > 0.001
  const fpsClass = stats.fps >= 50 ? 'good' : stats.fps >= 30 ? 'warn' : 'bad'
  const p95Class = stats.frameP95 === 0 ? undefined : stats.frameP95 <= 20 ? 'good' : stats.frameP95 <= 34 ? 'warn' : 'bad'

  return (
    <div className="stats">
      <Row label="FPS" value={String(stats.fps)} valueClass={fpsClass} />
      <Row label="Frame p95" value={`${stats.frameP95.toFixed(1)} ms`} valueClass={p95Class} />
      <Row
        label="Frame max"
        value={`${stats.frameMax.toFixed(1)} ms`}
        valueClass={stats.frameMax > 34 ? 'warn' : undefined}
      />
      <Row
        label="Slow >25ms"
        value={String(stats.slowFrames)}
        valueClass={stats.slowFrames === 0 ? 'good' : 'warn'}
      />
      <Row label="Zoom" value={zoom.toFixed(3)} />
      <Row
        label="Settled"
        value={settledZoom.toFixed(3)}
        valueClass={settling ? 'warn' : undefined}
        note={settling ? 'rasterising at stale scale' : 'crisp'}
      />
      <div className="stats__rule" />
      <Row label="Live editors" value={`${stats.liveEditors} / ${stats.poolSlots}`} />
      <Row label="Models" value={String(stats.models)} />
      <Row label="DOM nodes" value={String(stats.domNodes)} />
      <div className="stats__rule" />
      <Row label="tier: live" value={String(stats.tierCounts.live)} />
      <Row label="tier: preview" value={String(stats.tierCounts.preview)} />
      <Row label="tier: block" value={String(stats.tierCounts.block)} />
      {selfTest && (
        <>
          <div className="stats__rule" />
          <SelfTestRows report={selfTest} mode={mode} zoom={zoom} settling={settling} />
        </>
      )}
      <div className="stats__rule" />
      <div className="stats__hint">
        {mode === 'naive' && 'Text can look soft away from 100% zoom; clicks still land where you point.'}
        {mode === 'counter' && 'Text should stay crisp at any zoom once the gesture settles.'}
        {mode === 'overlay' && 'Always crisp; positioning is recomputed per frame.'}
      </div>
    </div>
  )
}

function SelfTestRows({
  report,
  mode,
  zoom,
  settling,
}: {
  report: HitTestReport
  mode: string
  zoom: number
  settling: boolean
}) {
  const stale = settling || report.mode !== mode || Math.abs(report.zoom - zoom) > 0.005

  if (report.editors === 0 || report.tested === 0) {
    return (
      <>
        <Row label="Hit-test" value="n/a" />
        <div className="stats__hint">
          {report.editors === 0
            ? 'No live editors — zoom in past Live @ and run Test clicks again.'
            : 'No live editor has text visible on screen — pan a node into view and re-run.'}
        </div>
      </>
    )
  }

  const allPass = report.failed === 0 && report.settled
  const valueClass = allPass ? 'good' : report.failed > 0 ? 'bad' : 'warn'
  const worst = [...report.samples.filter((s) => !s.skipped)].sort((a, b) => b.errorPx - a.errorPx)[0]

  return (
    <>
      <Row
        label={`Hit-test ${report.mode} @ ${report.zoom.toFixed(2)}×`}
        value={`${report.passed}/${report.tested} pass`}
        valueClass={valueClass}
        note={stale ? 'stale' : undefined}
      />
      <div className="stats__hint">
        {!report.settled && 'Ran mid-gesture — wait for zoom to settle, then re-run. '}
        {allPass
          ? `Caret lands on target; max drift ${report.maxErrorPx.toFixed(1)} px.`
          : report.failed > 0
            ? `${report.failed} drift ≥ ${worst.errorPx.toFixed(1)} px:` +
              (worst.gotLine !== undefined
                ? ` clicked line ${worst.line} col ${worst.expectedColumn} → got line ${worst.gotLine} col ${worst.gotColumn}`
                : ` ${worst.reason}`)
            : ''}
        {report.skipped > 0 && ` ${report.skipped} live editor(s) had no on-screen text to click.`}
        {stale && report.settled && report.failed === 0 && ' Zoom/mode changed since — re-run to re-check.'}
      </div>
    </>
  )
}

function Row({
  label,
  value,
  valueClass,
  note,
}: {
  label: string
  value: string
  valueClass?: string
  note?: string
}) {
  return (
    <div className="stats__row">
      <span className="stats__label">{label}</span>
      <span className={`stats__value${valueClass ? ` is-${valueClass}` : ''}`}>{value}</span>
      {note && <span className="stats__note">{note}</span>}
    </div>
  )
}
