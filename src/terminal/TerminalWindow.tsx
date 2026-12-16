import { useEffect, useRef } from 'react'
import { useServers } from '../preview/address'
import { startTerminal, terminalView, useTerminals } from './terminals'

export function TerminalWindow({ id, onCanvas }: { id: number; onCanvas: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const problem = useTerminals((s) => s.problems[id])
  useEffect(() => {
    const unmount = terminalView(id)?.mount(hostRef.current!, onCanvas)
    void startTerminal(id)
    return unmount
  }, [id, onCanvas])
  return (
    <div className="claude">
      <div className="claude__host" ref={hostRef} />
      {problem && <div className="claude__foot">{problem}</div>}
    </div>
  )
}

/** For the title bar: open the page that a server in this terminal has announced. */
export function ServerButton({ id, onOpen }: { id: number; onOpen: (url: string) => void }) {
  const url = useServers((s) => s.servers.find((server) => server.source === `terminal-${id}`)?.url)
  if (!url) return null
  return (
    <button type="button" className="screen-window__link" onClick={() => onOpen(url)} title="Open in the web preview">
      Preview {new URL(url).host}
    </button>
  )
}
