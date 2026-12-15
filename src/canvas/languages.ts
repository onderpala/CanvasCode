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
