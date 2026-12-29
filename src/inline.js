import { escape } from './width.js'

// A deliberately line-local dialect. The alternatives for link destinations are
// disjoint: nested parentheses are allowed one level deep, without backtracking
// through arbitrary combinations of delimiters.
const syntax = /\\([\\`*_[\]()|~>])|\[([^\]\[\n]+)\]\(((?:https?:\/\/|mailto:)(?:[^\s()<>|\\]|\([^\s()<>|\\]*\))+)\)|((?<!`)``|`)([^`\n]+?)\4|(\*\*\*|\*\*|(?<!\w)__(?!_)|~~|\|\||\*|(?<!\w)_)(?=\S)(.+?)(?<!\s)\6(?!(?<=_)\w)/gi
const markers = { '***': 'bold', '**': 'bold', '__': 'bold', '*': 'italic', '_': 'italic', '~~': 'strikethrough', '||': 'spoiler' }
const slack = { bold: '*', italic: '_', strikethrough: '~', code: '`' }

export function entity(type, length, url) {
  const item = { type, offset: 0, length }
  if (url) item.url = url
  return item
}

export function addEntities(to, from, offset) {
  if (from) for (const e of from) to.push({ ...e, offset: offset + e.offset })
}

function span(raw, value, start, type, mark, url, target, depth) {
  const tg = target === 'telegram'
  const classic = target === 'slack'
  let before = mark, after = mark
  let entities, body = value
  if (tg) {
    before = after = ''
    if (depth < 4 && type !== 'code' && /[*_~|[]/.test(value) && !value.includes('`')) {
      const inside = render(value, target, depth + 1)
      if (!url || !inside.entities?.some(e => e.type === 'text_link')) {
        body = inside.text
        entities = inside.entities
      }
    }
    const outer = entity(type, body.length, url)
    entities = entities?.length ? [outer, ...entities] : [outer]
    if (mark === '***') entities.push(entity('italic', body.length))
  } else {
    if (classic) before = after = slack[type] ?? mark
    if (url) {
      before = classic ? '<' + escape(url) + '|' : '['
      after = classic ? '>' : '](' + (target === 'slack-stream' ? escape(url) : url) + ')'
    }
    if (target !== 'discord') body = escape(body)
  }
  return { raw, text: before + body + after, entities, value, start, type, url, before, after }
}

export function render(s, target, depth = 0) {
  const tg = target === 'telegram'
  const classic = target === 'slack'
  const encode = classic || target === 'slack-stream'
  const plain = raw => ({ raw, text: encode ? escape(raw) : raw })
  if (!/[`*_[~|\\#>]/.test(s) && !/^ *[-+] /.test(s)) return plain(s)
  if (!depth && (tg || classic)) {
    const title = /^(#{1,6} )(.+?)(?:\r?\n)?$/.exec(s)
    const quote = /^> (.+?)(?:\r?\n)?$/.exec(s)
    const list = /^( *)[-*+] /.exec(s)
    if (title || (quote && tg && !quote[1].includes('`'))) {
      const n = title ? title[1].length : 2
      const value = title ? title[2] : quote[1]
      const raw = s.slice(0, n + value.length)
      const part = span(raw, value, n, title ? 'bold' : 'blockquote', '**', null, target, depth)
      if (s.length === raw.length) return part
      const tail = s.slice(raw.length)
      return { raw: s, text: part.text + tail, entities: part.entities, atoms: [part, plain(tail)] }
    }
    if (list || quote) {
      const raw = quote ? '> ' : list[0]
      const text = quote ? '> ' : list[1] + '• '
      const rest = render(s.slice(raw.length), target, 1)
      const entities = []
      addEntities(entities, rest.entities, text.length)
      return { raw: s, text: text + rest.text, entities, atoms: [{ raw, text }, ...(rest.atoms ?? [rest])] }
    }
  }
  let end = 0, text = ''
  const atoms = [], entities = []
  function add(atom) {
    addEntities(entities, atom.entities, text.length)
    text += atom.text
    atoms.push(atom)
  }
  // matchAll owns its cursor, including while resolving nested style runs.
  for (const m of s.matchAll(syntax)) {
    const [raw, escaped, label, url, ticks, code, marker, value] = m
    if (m.index > end) add(plain(s.slice(end, m.index)))
    if (raw.includes('*️') || raw.includes('*⃣')) add(plain(raw))
    else if (escaped) add(tg ? { raw, text: escaped } : plain(raw))
    else if (url && ((classic && label.includes('|')) || /[\u0000-\u001f]/.test(url))) add(plain(raw))
    else add(span(raw, label ?? code ?? value, url ? 1 : (ticks || marker).length,
      url ? 'text_link' : ticks ? 'code' : markers[marker], ticks || marker, url, target, depth))
    end = m.index + raw.length
  }
  if (!end) return plain(s)
  if (end < s.length) add(plain(s.slice(end)))
  if (atoms.length === 1) return atoms[0]
  return { raw: s, text, entities, atoms }
}

// Keep the original escapes for source accounting. Odd runs of backslashes
// escape a pipe, even runs leave it available as a column separator.
export function cells(line) {
  const s = line.trim()
  const fields = []
  let start = 0, slashes = 0, pipe = false
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '|' && slashes % 2 === 0) {
      if (i) fields.push(s.slice(start, i).trim())
      start = i + 1
      pipe = true
    }
    slashes = s[i] === '\\' ? slashes + 1 : 0
  }
  if (!pipe) return
  if (start < s.length) fields.push(s.slice(start).trim())
  if (fields.length) return fields
}
