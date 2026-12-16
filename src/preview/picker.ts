/** An element of the page in the preview, as described by the script below. */
export interface PickedElement {
  selector: string
  width: number
  height: number
  text: string
  html: string
  styles: Record<string, string>
}

/**
 * Runs inside the previewed page: outlines the element under the pointer and
 * describes the one clicked. Self-contained, as it is sent over as text.
 */
function pick(): Promise<PickedElement | null> {
  const page = window as unknown as { __canvascodeStopPicking?: () => void }
  page.__canvascodeStopPicking?.()
  return new Promise((resolve) => {
    const box = document.createElement('div')
    box.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #4c82f0;background:rgba(76,130,240,.18);border-radius:2px;display:none'
    const label = document.createElement('div')
    label.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;padding:2px 6px;border-radius:3px;background:#1b2a4a;color:#fff;font:12px/1.4 ui-monospace,monospace;display:none'
    document.documentElement.append(box, label)

    const name = (el: Element) => {
      const classes = [...el.classList].slice(0, 3).map((c) => `.${CSS.escape(c)}`).join('')
      return el.tagName.toLowerCase() + (el.id ? `#${CSS.escape(el.id)}` : classes)
    }
    const selector = (el: Element) => {
      const parts: string[] = []
      for (let at: Element | null = el; at && at !== document.documentElement && parts.length < 5; at = at.parentElement) {
        let part = name(at)
        if (!at.id && at.parentElement) {
          const alike = [...at.parentElement.children].filter((c) => c.matches(part))
          if (alike.length > 1) part += `:nth-child(${[...at.parentElement.children].indexOf(at) + 1})`
        }
        parts.unshift(part)
        if (at.id) break
      }
      return parts.join(' > ')
    }
    const under = (e: MouseEvent) => (e.composedPath()[0] instanceof Element ? (e.composedPath()[0] as Element) : null)
    const onMove = (e: MouseEvent) => {
      const el = under(e)
      if (!el) return
      const r = el.getBoundingClientRect()
      Object.assign(box.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px`, boxSizing: 'border-box' })
      label.textContent = `${name(el)}  ${Math.round(r.width)} × ${Math.round(r.height)}`
      Object.assign(label.style, { display: 'block', left: `${Math.max(0, r.x)}px`, top: `${r.y > 24 ? r.y - 23 : Math.min(innerHeight - 24, r.bottom + 3)}px` })
    }
    const swallow = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    const finish = (result: PickedElement | null) => {
      for (const [type, listener] of listeners) window.removeEventListener(type, listener as EventListener, true)
      box.remove()
      label.remove()
      delete page.__canvascodeStopPicking
      resolve(result)
    }
    const onClick = (e: MouseEvent) => {
      swallow(e)
      const el = under(e)
      if (!el) return finish(null)
      const css = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      const styles: Record<string, string> = {}
      for (const key of ['display', 'position', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height', 'margin', 'padding', 'border', 'border-radius', 'gap']) {
        const value = css.getPropertyValue(key)
        if (value && !/^(none|normal|static|0px|0px none.*|rgba\(0, 0, 0, 0\))$/.test(value)) styles[key] = value
      }
      finish({
        selector: selector(el),
        width: Math.round(r.width),
        height: Math.round(r.height),
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
        html: el.outerHTML.slice(0, 1500),
        styles,
      })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      swallow(e)
      finish(null)
    }
    const listeners: Array<[string, unknown]> = [
      ['mousemove', onMove], ['click', onClick], ['keydown', onKey],
      ...['pointerdown', 'pointerup', 'mousedown', 'mouseup'].map((type): [string, unknown] => [type, swallow]),
    ]
    for (const [type, listener] of listeners) window.addEventListener(type, listener as EventListener, true)
    page.__canvascodeStopPicking = () => finish(null)
  })
}

export const PICK_SCRIPT = `(${pick.toString()})()`
export const STOP_SCRIPT = 'window.__canvascodeStopPicking?.()'

const clean = (text: unknown, length: number) =>
  // eslint-disable-next-line no-control-regex
  String(text ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').slice(0, length)

/** The page can answer anything, so its answer is checked like any other input. */
export function readPicked(answer: unknown): PickedElement | null {
  if (typeof answer !== 'object' || answer === null) return null
  const a = answer as Record<string, unknown>
  const styles = typeof a.styles === 'object' && a.styles !== null ? Object.entries(a.styles) : []
  return {
    selector: clean(a.selector, 400),
    width: Number(a.width) || 0,
    height: Number(a.height) || 0,
    text: clean(a.text, 300),
    html: clean(a.html, 1500),
    styles: Object.fromEntries(styles.slice(0, 20).map(([key, value]) => [clean(key, 40), clean(value, 200)])),
  }
}

/** In words, for Claude or the clipboard. */
export function describePicked(url: string, el: PickedElement): string {
  return [
    `Page: ${clean(url, 500)}`,
    `Selector: ${el.selector}`,
    `Size: ${el.width} × ${el.height}`,
    ...(el.text ? [`Text: ${el.text}`] : []),
    `Styles: ${Object.entries(el.styles).map(([key, value]) => `${key}: ${value}`).join('; ')}`,
    `HTML: ${el.html}`,
  ].join('\n')
}
