import type { ReactNode } from 'react'

/** Line icons on a 16 px grid, drawn in the colour of the text around them. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

/** A folder holding two cards: the files, by folder. */
export const ExplorerIcon = () => (
  <Icon>
    <path d="M1.8 4.2V12a1 1 0 0 0 1 1h10.4a1 1 0 0 0 1-1V5.8a1 1 0 0 0-1-1H8L6.6 3.2H2.8a1 1 0 0 0-1 1z" />
    <path d="M5 8.2h3.2M5 10.4h5.6" />
  </Icon>
)

export const GitIcon = () => (
  <Icon>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="5.5" r="1.5" />
    <path d="M4.5 5v6M11.5 7c0 2.6-2.2 3.4-7 4" />
  </Icon>
)

/** A spark, for the agent. */
export const ClaudeIcon = () => (
  <Icon>
    <path d="M8 1.8v12.4M1.8 8h12.4M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8" />
  </Icon>
)

export const TerminalIcon = () => (
  <Icon>
    <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="1.6" />
    <path d="M4.6 6.2 6.8 8l-2.2 1.8M8.6 10.4h2.8" />
  </Icon>
)

/** A page with its address bar and a play mark: your own site, running. */
export const PreviewIcon = () => (
  <Icon>
    <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="1.6" />
    <path d="M1.8 5.4h12.4M7 7.6v3.6l3-1.8z" />
  </Icon>
)

export const BrowserIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M1.8 8h12.4M8 1.8c1.8 1.8 2.6 3.9 2.6 6.2s-.8 4.4-2.6 6.2M8 1.8C6.2 3.6 5.4 5.7 5.4 8s.8 4.4 2.6 6.2" />
  </Icon>
)

/** Blocks fitting together. */
export const PluginsIcon = () => (
  <Icon>
    <rect x="2" y="2" width="5" height="5" rx="1" />
    <rect x="9" y="9" width="5" height="5" rx="1" />
    <rect x="2" y="9" width="5" height="5" rx="1" />
    <path d="M11.5 2.2v4.6M9.2 4.5h4.6" />
  </Icon>
)

export const LockIcon = ({ open = false }: { open?: boolean }) => (
  <Icon>
    <rect x="3" y="7" width="10" height="7" rx="1.4" />
    <path d={open ? 'M5.4 7V5a2.6 2.6 0 0 1 5-1' : 'M5.4 7V5a2.6 2.6 0 0 1 5.2 0v2'} />
  </Icon>
)

/** Cards pulled together into the view. */
export const ArrangeIcon = () => (
  <Icon>
    <rect x="1.8" y="1.8" width="5.4" height="7" rx="1" />
    <rect x="8.8" y="1.8" width="5.4" height="4.2" rx="1" />
    <rect x="8.8" y="7.6" width="5.4" height="6.6" rx="1" />
    <rect x="1.8" y="10.4" width="5.4" height="3.8" rx="1" />
  </Icon>
)

export const EyeOffIcon = () => (
  <Icon>
    <path d="M2 8s2.2-4.2 6-4.2S14 8 14 8s-2.2 4.2-6 4.2S2 8 2 8z" />
    <circle cx="8" cy="8" r="1.8" />
    <path d="M2.5 13.5 13.5 2.5" />
  </Icon>
)

/** Saved views: frames stacked. */
export const ViewsIcon = () => (
  <Icon>
    <rect x="2" y="5.5" width="9.5" height="7.5" rx="1" />
    <path d="M4.5 3h8.5a1 1 0 0 1 1 1v7" />
  </Icon>
)
