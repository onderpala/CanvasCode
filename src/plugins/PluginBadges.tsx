import { usePlugins } from './plugins'

/** What plugins have to say about a file, next to its name. */
export function PluginBadges({ path }: { path: string }) {
  const badges = usePlugins((s) => s.badges[path])
  if (!badges) return null
  return (
    <>
      {Object.entries(badges).map(([frame, { text, title, color }]) => (
        <span key={frame} className="plugin-badge" title={title || undefined} style={color ? { color, borderColor: color } : undefined}>
          {text}
        </span>
      ))}
    </>
  )
}
