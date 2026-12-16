import { useState, type ReactNode } from 'react'
import { describeNeed, needs, type InstalledPlugin, type PluginInfo } from '../plugins/manifest'
import { allowPlugin, newNeeds, turnOff, usePlugins } from '../plugins/plugins'
import { PLUGIN_LIST } from '../plugins/registry'
import { useApp } from '../store'

export interface PluginActions {
  create: () => void
  install: () => void
  addExample: (id: string) => void
  openPanel: (id: string) => void
  editWithClaude: (plugin: InstalledPlugin) => void
  openOnCanvas: (id: string) => void
  update: (plugin: InstalledPlugin) => Promise<void>
}

const reveal = (id: string | null) => void window.canvas?.plugins.reveal(id)

export function PluginsPanel({ actions, onClose }: { actions: PluginActions; onClose: () => void }) {
  const plugins = useApp((s) => s.plugins)
  const togglePlugin = useApp((s) => s.togglePlugin)
  const installed = usePlugins((s) => s.installed)
  const allowed = usePlugins((s) => s.allowed)
  const examples = usePlugins((s) => s.examples).filter((e) => !installed.some((p) => p.id === e.id))
  const on = PLUGIN_LIST.filter((p) => plugins[p.id]).length + installed.filter((p) => p.id in allowed).length

  return (
    <aside className="side-panel plugins-panel" aria-label="Plugins">
      <div className="panel-head">
        <span className="panel-head__title">Plugins</span>
        <span className="panel-head__count">
          {on} of {PLUGIN_LIST.length + installed.length} on
        </span>
        <button type="button" className="side-panel__close" aria-label="Close plugins" onClick={onClose}>
          ×
        </button>
      </div>
      {window.canvas && (
        <div className="plugins-panel__actions">
          <button type="button" className="button is-primary" onClick={actions.create}>Create plugin</button>
          <button type="button" className="button" onClick={actions.install}>Install…</button>
          <button type="button" className="button" title="Open the folder your plugins are in" onClick={() => reveal(null)}>Open folder</button>
        </div>
      )}
      <div className="plugins-panel__list">
        {window.canvas && (
          <>
            <h3>Yours</h3>
            {installed.length === 0 && (
              <p className="plugins-panel__none">Missing something? Describe it, and Claude makes it while you keep working.</p>
            )}
            {installed.map((plugin) => <Installed key={plugin.id} plugin={plugin} actions={actions} />)}
            {examples.length > 0 && <h3>Ready to add</h3>}
            {examples.map((example) => (
              <Card key={example.id} plugin={example} control={
                <button type="button" className="button" onClick={() => actions.addExample(example.id)}>Add</button>
              } />
            ))}
            <h3>Built in</h3>
          </>
        )}
        {PLUGIN_LIST.map((p) => {
          const isOn = !!plugins[p.id]
          return (
            <Card key={p.id} plugin={p} on={isOn} meta={p.category} control={
              <Switch name={p.name} on={isOn} onToggle={() => togglePlugin(p.id)} />
            } />
          )
        })}
      </div>
    </aside>
  )
}

const Switch = ({ name, on, disabled, onToggle }: { name: string; on: boolean; disabled?: boolean; onToggle: () => void }) => (
  <button
    type="button" role="switch" aria-checked={on} aria-label={`Toggle ${name}`} disabled={disabled}
    className={`switch${on ? ' is-on' : ''}`} onClick={onToggle}
  >
    <span className="switch__knob" />
  </button>
)

interface CardProps {
  plugin: Pick<PluginInfo, 'name' | 'version' | 'description'>
  on?: boolean
  meta?: string
  control: ReactNode
  children?: ReactNode
}

const Card = ({ plugin, on, meta, control, children }: CardProps) => (
  <article className={`plugin-card${on ? ' is-on' : ''}`}>
    <div className="plugin-card__head">
      <div>
        <div className="plugin-card__name">
          {plugin.name}
          {plugin.version && <span className="plugin-card__version">v{plugin.version}</span>}
        </div>
        {meta && <div className="plugin-card__meta">{meta}</div>}
      </div>
      {control}
    </div>
    {plugin.description && <p className="plugin-card__desc">{plugin.description}</p>}
    {children}
  </article>
)

function Installed({ plugin, actions }: { plugin: InstalledPlugin; actions: PluginActions }) {
  const allowed = usePlugins((s) => s.allowed)
  const problem = usePlugins((s) => s.problems[plugin.id]) ?? null
  const claudeOn = useApp((s) => !!s.plugins['claude-code'])
  const [updating, setUpdating] = useState(false)
  const { id } = plugin
  const on = id in allowed
  const asks = on ? newNeeds(plugin, allowed) : []
  const all = needs(plugin)
  const running = on && asks.length === 0 && !plugin.problem
  return (
    <Card
      plugin={plugin}
      on={running}
      meta={plugin.author ? `by ${plugin.author}` : undefined}
      control={
        <Switch name={plugin.name} on={on} disabled={!on && plugin.problem !== null} onToggle={() => (on ? turnOff(id) : allowPlugin(plugin))} />
      }
    >
      {plugin.problem && <p className="plugin-card__problem">{plugin.problem}</p>}
      {asks.length > 0 && !plugin.problem && (
        <div className="plugin-card__asks">
          <p>Waiting for you. It now also wants to:</p>
          <Needs list={asks} />
          <button type="button" className="button is-primary" onClick={() => allowPlugin(plugin)}>Allow</button>
        </div>
      )}
      {asks.length === 0 && all.length > 0 && (
        <details className="plugin-card__needs" open={!on}>
          <summary>May do</summary>
          <Needs list={all} />
        </details>
      )}
      {running && problem && <p className="plugin-card__problem" title={problem}>{problem}</p>}
      <div className="plugin-card__actions">
        {running && plugin.panel && <button type="button" className="button" onClick={() => actions.openPanel(id)}>Open</button>}
        {claudeOn && (
          <button type="button" className="button" title="Claude Code in the folder of this plugin" onClick={() => actions.editWithClaude(plugin)}>
            Change with Claude
          </button>
        )}
        <button type="button" className="button" title="Open its files on the canvas, in place of the open folder" onClick={() => actions.openOnCanvas(id)}>
          Edit files
        </button>
        <button type="button" className="button" onClick={() => reveal(id)}>Show folder</button>
        {plugin.git && (
          <button
            type="button" className="button" disabled={updating}
            onClick={() => {
              setUpdating(true)
              void actions.update(plugin).finally(() => setUpdating(false))
            }}
          >
            {updating ? 'Updating…' : 'Update'}
          </button>
        )}
        <button
          type="button" className="button"
          onClick={() => void window.canvas?.plugins.remove(id).then((result) => {
            if (!result.ok) useApp.getState().notify(result.message)
            else if (result.value) turnOff(id)
          })}
        >
          Remove…
        </button>
      </div>
    </Card>
  )
}

const Needs = ({ list }: { list: string[] }) => (
  <ul>{list.map((need) => <li key={need}>{describeNeed(need)}</li>)}</ul>
)
