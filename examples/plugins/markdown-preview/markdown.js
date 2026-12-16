// A small Markdown reader: enough for READMEs and notes. Everything from the file
// is escaped, so HTML in it is shown as text instead of being run.

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

function inline(source) {
  const kept = []
  // Finished pieces are set aside, so later rules do not change what is in them.
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`
  const text = escape(source.replace(/\u0000/g, ''))
    .replace(/(`+)(.+?)\1(?!`)/g, (_, _ticks, code) => keep(`<code>${code.trim()}</code>`))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, (_, c) => keep(c))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt) => keep(`<span class="image">[image: ${alt || 'no description'}]</span>`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, label, url) => `${keep(`<a href="${url}">`)}${label}${keep('</a>')}`)
    .replace(/&lt;(https?:\/\/[^\s]+?)&gt;/g, (_, url) => keep(`<a href="${url}">${url}</a>`))
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, (_, before, url) => before + keep(`<a href="${url}">${url}</a>`))
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '<strong>$2</strong>')
    .replace(/(^|[^\w*])\*(?=\S)(.+?)(?<=\S)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)(.+?)(?<=\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '<del>$1</del>')
    .replace(/( {2,}|\\)\n/g, '<br>')
  const restore = (html) => html.replace(/\u0000(\d+)\u0000/g, (_, i) => restore(kept[i]))
  return restore(text)
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())

export function toHtml(source) {
  return blocks(source.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n'))
}

function blocks(lines) {
  let html = ''
  let paragraph = []
  const flush = () => {
    if (paragraph.length > 0) html += `<p>${inline(paragraph.join('\n'))}</p>`
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fence = /^\s{0,3}(```+|~~~+)/.exec(line)
    if (fence) {
      flush()
      const code = []
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i])
      html += `<pre><code>${escape(code.join('\n'))}</code></pre>`
      continue
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    if (heading) {
      flush()
      html += `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`
      continue
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      html += '<hr>'
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      flush()
      const quoted = []
      for (; i < lines.length && /^\s{0,3}>/.test(lines[i]); i++) quoted.push(lines[i].replace(/^\s{0,3}> ?/, ''))
      i--
      html += `<blockquote>${blocks(quoted)}</blockquote>`
      continue
    }
    if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      flush()
      html += `<table><tr>${cells(line).map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr>`
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) {
        html += `<tr>${cells(lines[i]).map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`
      }
      i--
      html += '</table>'
      continue
    }
    if (ITEM.test(line)) {
      flush()
      const taken = []
      const ordered = /\d/.test(ITEM.exec(line)[2])
      const depth = ITEM.exec(line)[1].length
      for (; i < lines.length; i++) {
        const item = ITEM.exec(lines[i])
        if (item && item[1].length <= depth && /\d/.test(item[2]) !== ordered) break
        const next = lines[i + 1] ?? ''
        if (lines[i].trim() === '' && !ITEM.test(next) && !/^\s{2,}\S/.test(next)) break
        if (lines[i].trim() !== '' && !ITEM.test(lines[i]) && !/^\s{2,}/.test(lines[i]) && taken.at(-1)?.trim() === '') break
        taken.push(lines[i])
      }
      i--
      html += list(taken)
      continue
    }
    if (line.trim() === '') flush()
    else paragraph.push(line)
  }
  flush()
  return html
}

function list(lines) {
  const [, indent, mark] = ITEM.exec(lines[0])
  const ordered = /\d/.test(mark)
  const items = []
  for (const line of lines) {
    const item = ITEM.exec(line)
    if (item && item[1].length <= indent.length) items.push({ text: item[3], rest: [] })
    else items.at(-1).rest.push(line.slice(Math.min(line.length - line.trimStart().length, indent.length + 2)))
  }
  const html = items.map(({ text, rest }) => {
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text)
    const box = task ? `<input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}>` : ''
    const nested = rest.findIndex((line) => line.trim() === '' || ITEM.test(line) || /^\s*(```|~~~)/.test(line))
    const own = nested < 0 ? rest : rest.slice(0, nested)
    const inner = nested < 0 ? [] : rest.slice(nested)
    return `<li>${box}${inline([task ? task[2] : text, ...own].join('\n'))}${blocks(inner)}</li>`
  })
  const start = ordered && parseInt(mark, 10) !== 1 ? ` start="${parseInt(mark, 10)}"` : ''
  return ordered ? `<ol${start}>${html.join('')}</ol>` : `<ul>${html.join('')}</ul>`
}
