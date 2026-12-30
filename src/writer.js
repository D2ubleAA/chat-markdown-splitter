import { checked, escape, fit, oversized, safeAtoms } from './width.js'
import { addEntities, entity, render } from './inline.js'

export const limits = Object.freeze({ telegram: 4096, discord: 2000, slack: 4000, 'slack-stream': 12000, plain: 4096 })

function payload(target, text, entities) {
  switch (target) {
    case 'telegram': return { text, entities }
    case 'discord': return { content: text, allowed_mentions: { parse: [], replied_user: false } }
    case 'slack': return { text, mrkdwn: true, parse: 'none', unfurl_links: false, unfurl_media: false }
    case 'slack-stream': return { markdown_text: text }
    default: return { text }
  }
}

export class Writer {
  constructor(options = {}) {
    const { target = 'plain', tables = target === 'plain' ? 'preserve' : 'records' } = options
    if (typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Expected an options object')
    if (typeof target !== 'string' || !Object.hasOwn(limits, target)) throw new RangeError('Unknown target')
    if (!['preserve', 'records'].includes(tables) || (tables === 'records' && target === 'plain')) {
      throw new RangeError('Invalid table mode for target')
    }
    const max = limits[target]
    this.target = target
    this.limit = checked(options.limit === undefined ? max : options.limit, target === 'plain' ? 65536 : max, 'limit')
    this.window = Math.max(512, 2 * this.limit + 64)
    this.records = tables === 'records'
    this.encode = target === 'slack' || target === 'slack-stream'
    this.native = target === 'discord' || target === 'slack-stream'
    this.tg = target === 'telegram'
    this.index = 0
    this.offset = 0
    this.raw = ''
    this.text = ''
    this.entities = []
    this.notes = new Set()
    this.ready = []
    this.fence = null
  }

  emit() {
    if (!this.text) return
    const { offset: start, target, limit, text } = this
    const end = start + this.raw.length
    if (!text.trim()) this.notes.add('whitespace-only')
    if (text.length > limit || start === end) throw new Error('Invalid message boundary')
    this.ready.push({
      index: this.index++, target, start, end, limit, text,
      payload: payload(target, text, this.entities),
      diagnostics: Array.from(this.notes)
    })
    this.offset = end
    this.raw = this.text = ''
    this.entities = []
    this.notes.clear()
  }

  // Group whole lines and rows whenever possible. Also bound retained source
  // when a short visible label hides a large Markdown link destination.
  put(raw, text, entities, note) {
    if (this.text.length + text.length > this.limit ||
        this.entities.length + (entities?.length || 0) > 100 ||
        this.raw.length + raw.length > 3 * this.window) this.emit()
    if (entities?.length) addEntities(this.entities, entities, this.text.length)
    this.raw += raw
    this.text += text
    if (note) this.notes.add(note)
  }

  // An indivisible styled run can outgrow a message. Reapply display wrappers,
  // but charge the original delimiters to the first and last ranges only.
  run(raw, value = raw, start = 0, before = '', after = '', type, url, note) {
    let room = this.limit - before.length - after.length
    if (room < 1 || (url && room * 3 < this.limit)) {
      return this.run(raw, raw, 0, '', '', null, null, note || 'format-dropped')
    }
    let i = 0
    while (i < value.length) {
      const remaining = value.slice(i)
      const n = fit(remaining, room, this.encode)
      if (!n) {
        if (before || after) {
          before = after = ''
          room = this.limit
          note = note || 'format-dropped'
          continue
        }
        oversized(this.offset + this.raw.length + (i ? 0 : start))
      }
      const last = i + n === value.length
      const source = raw.slice(i ? start + i : 0, last ? raw.length : start + i + n)
      const body = remaining.slice(0, n)
      const text = before + (this.encode ? escape(body) : body) + after
      const entities = this.tg && type ? [entity(type, text.length, url)] : undefined
      this.put(source, text, entities, note)
      i += n
      if (!last) this.emit()
    }
  }

  ordinary(line, note) {
    if (this.target === 'plain') {
      if (line.length <= this.limit) this.put(line, line)
      else this.run(line)
      return
    }
    if (this.native && line.length <= this.limit) {
      const text = this.encode ? escape(line) : line
      if (text.length <= this.limit) return this.put(line, text, null, note)
    }
    const part = render(line, this.target)
    if (part.text.length <= this.limit && (part.entities?.length || 0) <= 100) {
      this.put(line, part.text, part.entities, note)
      return
    }
    if (this.text) this.emit()
    // Only repeat a quote prefix if there is a body to split.
    if (!this.tg && /^> [^\r\n]/.test(line) && !/[*_`[~|]/.test(line)) {
      this.run(line, line.slice(2), 2, '> ', '', null, null, note)
      return
    }
    if (!safeAtoms(line, part.atoms)) {
      this.run(line, line, 0, '', '', null, null, 'format-dropped')
      return
    }
    for (const a of part.atoms || [part]) {
      if (a.text.length <= this.limit && (a.entities?.length || 0) <= 100) {
        this.put(a.raw, a.text, a.entities, note)
      } else if (a.value && (a.entities?.length || 0) <= 1) {
        this.run(a.raw, a.value, a.start, a.before, a.after, a.type, a.url, note)
      } else {
        this.run(a.raw, a.raw, 0, '', '', null, null, note || (a.value ? 'format-dropped' : null))
      }
    }
  }

  begin(line, mark, lang) {
    const open = this.tg ? '' : '```' + (this.target === 'slack' ? '' : lang) + '\n'
    const close = this.tg ? '' : '\n```'
    const room = this.limit - open.length - close.length
    this.fence = { mark, lang, open, close, room, literal: room < 1, raw: line, body: '' }
  }

  // Defer just the active code fragment. A short example can share a message
  // with surrounding prose. Long examples receive independent wrappers.
  commitCode(closing) {
    const f = this.fence
    if (!f.body) return
    let text = f.body, entities
    if (!f.literal) {
      if (this.tg) {
        const pre = entity('pre', text.length)
        if (f.lang) pre.language = f.lang
        entities = [pre]
      } else {
        const lf = text.endsWith('\n')
        text = f.open + text + (lf ? f.close.slice(1) : f.close)
        if (closing?.endsWith('\n') && text.length < this.limit) text += '\n'
      }
    }
    this.put(f.raw + (closing || ''), text, entities, f.literal ? 'format-dropped' : null)
    if (closing === '') this.notes.add('unclosed-fence')
    if (closing === undefined) this.emit()
    f.raw = f.body = ''
  }

  code(line) {
    const f = this.fence
    if (!this.tg && !f.literal && line.includes('```')) {
      // Classic mrkdwn has no variable-length fence syntax.
      const longest = line.match(/`{3,}/g).reduce((n, run) => Math.max(n, run.length), 0)
      if (longest >= f.close.length - 1) {
        this.commitCode()
        const marker = '`'.repeat(longest + 1)
        f.open = marker + f.lang + '\n'
        f.close = '\n' + marker
        f.room = this.limit - f.open.length - f.close.length
        f.literal = this.target === 'slack' || f.room < 1
      }
    }
    const display = this.encode ? escape(line) : line
    let capacity = f.literal ? this.limit : f.room
    if (f.body.length + display.length > capacity) this.commitCode()
    if (display.length <= capacity) {
      f.raw += line
      f.body += display
      return
    }
    let rest = line
    while (rest) {
      const n = fit(rest, capacity, this.encode, false)
      if (!n) {
        if (capacity === this.limit) oversized(this.offset + this.raw.length + f.raw.length)
        f.literal = true
        capacity = this.limit
        continue
      }
      const chunk = rest.slice(0, n)
      f.raw += chunk
      f.body = this.encode ? escape(chunk) : chunk
      rest = rest.slice(n)
      if (rest) this.commitCode()
    }
  }

  end(line) {
    const f = this.fence
    if (f.body) this.commitCode(line)
    else this.run(f.raw + line, undefined, 0, '', '', null, null, 'empty-fence')
    this.fence = null
  }
}
