import { PLUGIN_LIST } from '../plugins/registry'
import { useApp } from '../store'

export function PluginsPanel() {
  const plugins = useApp((s) => s.plugins)
  const togglePlugin = useApp((s) => s.togglePlugin)
  const enabledCount = PLUGIN_LIST.filter((p) => plugins[p.id]).length

  return (
    <div className="plugins-panel">
      <div className="plugins-panel__summary">
        <span>
          {enabledCount} of {PLUGIN_LIST.length} enabled
        </span>
        <span className="plugins-panel__source">Built-in</span>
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
      <div className="plugins-panel__footer">
        Plugins are feature flags read from the store. Try asking the assistant:
        <code>disable minimap</code> or <code>enable line-metrics</code>.
      </div>
    </div>
  )
}
