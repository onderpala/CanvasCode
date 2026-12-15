import { PLUGIN_LIST } from '../plugins/registry'
import { useApp } from '../store'

export function PluginsPanel({ onClose }: { onClose: () => void }) {
  const plugins = useApp((s) => s.plugins)
  const togglePlugin = useApp((s) => s.togglePlugin)
  const enabledCount = PLUGIN_LIST.filter((p) => plugins[p.id]).length

  return (
    <aside className="side-panel plugins-panel" aria-label="Plugins">
      <div className="panel-head">
        <span className="panel-head__title">Plugins</span>
        <span className="panel-head__count">
          {enabledCount} of {PLUGIN_LIST.length} on
        </span>
        <button type="button" className="side-panel__close" aria-label="Close plugins" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="plugins-panel__list">
        {PLUGIN_LIST.map((p) => {
          const on = !!plugins[p.id]
          return (
            <article key={p.id} className={`plugin-card${on ? ' is-on' : ''}`}>
              <div className="plugin-card__head">
                <div>
                  <div className="plugin-card__name">
                    {p.name}
                    <span className="plugin-card__version">v{p.version}</span>
                  </div>
                  <div className="plugin-card__meta">{p.category}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`Toggle ${p.name}`}
                  className={`switch${on ? ' is-on' : ''}`}
                  onClick={() => togglePlugin(p.id)}
                >
                  <span className="switch__knob" />
                </button>
              </div>
              <p className="plugin-card__desc">{p.description}</p>
              <code className="plugin-card__id">{p.id}</code>
            </article>
          )
        })}
      </div>
    </aside>
  )
}
