import { useEffect, useRef } from 'react'
import { serve, type Caller } from './host'
import type { InstalledPlugin } from './manifest'
import { dropFrame, isRunning, usePlugins } from './plugins'

/**
 * One page of a plugin, in a frame with an origin of its own. It can reach nothing
 * of the app but the port it is given, and what `serve` answers there.
 */
export function PluginFrame({ plugin, page, hidden }: { plugin: InstalledPlugin; page: 'background' | 'panel'; hidden?: boolean }) {
  const ref = useRef<HTMLIFrameElement | null>(null)
  const { id } = plugin
  const key = `${id}/${page}`
  const pluginRef = useRef(plugin)
  pluginRef.current = plugin

  useEffect(() => {
    let end: (() => void) | undefined
    const onMessage = (event: MessageEvent) => {
      const page = ref.current?.contentWindow
      if (!page || event.source !== page || event.origin !== `plugin://${id}`) return
      if (event.data !== 'canvascode:hello') return
      // Again when the page has loaded itself anew.
      end?.()
      const { port1, port2 } = new MessageChannel()
      const caller: Caller = { key, plugin: () => pluginRef.current, port: port1 }
      end = serve(caller)
      page.postMessage('canvascode:port', event.origin, [port2])
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      end?.()
      dropFrame(key)
    }
  }, [id, key])

  return (
    <iframe
      ref={ref}
      title={plugin.name}
      className={hidden ? undefined : 'plugin-frame'}
      hidden={hidden}
      sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"
      src={`plugin://${id}/${page === 'background' ? '__background' : plugin.panel}`}
    />
  )
}

/** The scripts of all plugins that are on. A changed plugin gets a fresh frame. */
export function PluginScripts() {
  const installed = usePlugins((s) => s.installed)
  const allowed = usePlugins((s) => s.allowed)
  const running = installed.filter((plugin) => isRunning(plugin, allowed))
  return (
    <div hidden>
      {running.map((plugin) =>
        plugin.main ? <PluginFrame key={`${plugin.id}@${plugin.revision}`} plugin={plugin} page="background" hidden /> : null,
      )}
    </div>
  )
}
