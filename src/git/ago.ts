const ago = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
/** How long ago a date was, such as "3 days ago". */
export function since(date: string): string {
  const days = Math.round((Date.parse(date) - Date.now()) / 86_400_000)
  if (Number.isNaN(days)) return ''
  if (days > -30) return ago.format(days, 'day')
  return days > -365 ? ago.format(Math.round(days / 30), 'month') : ago.format(Math.round(days / 365), 'year')
}
