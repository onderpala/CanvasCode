/** Title bar of a file window, in canvas units. */
export const HEADER_HEIGHT = 26

export const LANGUAGE_COLORS: Record<string, string> = {
  typescript: '#3b82f6',
  javascript: '#eab308',
  css: '#a855f7',
  json: '#64748b',
  html: '#f97316',
  markdown: '#22d3ee',
  python: '#10b981',
  rust: '#f43f5e',
  go: '#06b6d4',
}

export const DEFAULT_LANGUAGE_COLOR = '#64748b'

export function languageColor(language: string): string {
  return LANGUAGE_COLORS[language] ?? DEFAULT_LANGUAGE_COLOR
}

/** Two-letter-ish marks for file lists, in the language's own colour. */
const LANGUAGE_BADGES: Record<string, string> = {
  typescript: 'TS',
  javascript: 'JS',
  css: '#',
  json: '{}',
  html: '<>',
  markdown: 'M',
  python: 'PY',
  rust: 'RS',
  go: 'GO',
}

export function languageBadge(language: string): string {
  return LANGUAGE_BADGES[language] ?? '·'
}
