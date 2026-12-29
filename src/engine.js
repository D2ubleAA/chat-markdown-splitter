import { Writer } from './writer.js'
import { cells, render } from './inline.js'
import { escape, fit, oversized } from './width.js'

const delimiter = s => /^:?-+:?$/.test(s)
const unpipe = s => s.replace(/\\\|/g, '|')
const markup = /[`|~*_\[\\#>]/
const newline = s => s.endsWith('\r\n') ? '\r\n' : s.endsWith('\n') ? '\n' : ''

export class Engine extends Writer {
  constructor(options) {
    super(options)
    this.line = this.hold = ''
    this.header = this.table = null
    this.continued = false
    this.rowKey = ''
  }

  get pending() { return this.raw + (this.fence?.raw || '') + this.hold + this.line }

  release() {
    if (this.hold) {
      this.ordinary(this.hold, this.table ? 'table-empty' : null)
      this.hold = ''
    }
    this.table = this.header = null
  }

  row(line, fields) {
    const labels = this.table
    const lead = this.hold
    this.hold = ''
    if (fields.length !== labels.length) {
      if (lead) this.ordinary(lead, 'table-columns')
      this.ordinary(line, 'table-columns')
      return
    }
    const eol = newline(line)
    const record = fields.map((cell, i) => labels[i] + ': ' + unpipe(cell)).join(' · ') + eol
    const r = this.native ? { text: this.encode ? escape(record) : record } : render(record, this.target)
    if (r.text.length <= this.limit && (r.entities?.length || 0) <= 100) {
      this.put(lead + line, r.text, r.entities)
      return
    }
    // A row too large for one message is continued field by field. Include
    // the key on subsequent fields and leave raw delimiters in source order.
    this.emit()
    let pos = 0
    const key = fields[0]
    const enc = s => this.encode ? escape(s) : s
    const repeat = key && enc(key).length <= this.limit / 3 ? enc(key) + ' · ' : '↳ '
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i]
      const at = line.indexOf(field, pos)
      const end = i === fields.length - 1 ? line.length : at + field.length
      const extra = i === 0 ? lead : ''
      const raw = extra + line.slice(pos, end)
      const prefix = (i ? repeat : '') + enc(labels[i]) + ': '
      const suffix = i === fields.length - 1 ? eol : '\n'
      if (!field || prefix.length + suffix.length >= this.limit) {
        if (raw) this.run(raw, raw, 0, '', '', null, null, 'row-continued')
      } else {
        this.run(raw, field, extra.length + at - pos, prefix, suffix, null, null, 'row-continued')
      }
      pos = end
    }
  }

  accept(line, spilling) {
    if (/[\ud800-\udfff]/u.test(line)) throw new TypeError('Invalid UTF-16 in input')
    if (this.target === 'plain') {
      this.ordinary(line)
    } else if (this.fence) {
      const f = this.fence.mark
      const mark = !this.continued && !spilling && /^ {0,3}(`{3,}|~{3,})[ \t]*\r?\n?$/.exec(line)
      if (mark && mark[1][0] === f[0] && mark[1].length >= f.length) this.end(line)
      else this.code(line)
    } else if (spilling || this.continued) {
      // Unbounded lines cannot be buffered while waiting for a closing marker.
      // Keep a small row key when a streamed cell exceeds the lookahead.
      if (this.table && !this.continued) {
        const first = cells(line)?.[0]
        if (first) {
          const key = this.encode ? escape(first) : first
          this.rowKey = key.length <= this.limit / 3 ? key + ' · ' : '↳ '
        }
      }
      if (this.rowKey) {
        const lead = this.hold
        this.hold = ''
        this.run(lead + line, line, lead.length, this.continued ? this.rowKey : '', '', null, null, 'row-continued')
        if (!spilling) this.rowKey = ''
      } else {
        this.release()
        this.run(line, line, 0, '', '', null, null, markup.test(line) ? 'line-window' : null)
      }
    } else {
      this.block(line)
    }
    if (!this.fence && (spilling || this.text.length === this.limit)) this.emit()
    this.continued = spilling
  }

  block(line) {
    const fence = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?\n?$/.exec(line)
    if (fence && (fence[1][0] !== '`' || !fence[2].includes('`'))) {
      this.release()
      const lang = /^\s*([\w.+#-]{1,32})(?:\s|$)/.exec(fence[2])?.[1] || ''
      this.begin(line, fence[1], lang)
      return
    }
    if (this.records && line.includes('|')) {
      const values = cells(line)
      if (values) {
        if (this.table) return this.row(line, values)
        if (this.header && values.length === this.header.length && values.every(delimiter)) {
          this.table = this.header.map((s, i) => unpipe(s) || 'Column ' + (i + 1))
          this.hold += line
          this.header = null
          return
        }
        this.release()
        this.header = values
        this.hold = line
        return
      }
    }
    if (this.hold || this.table) this.release()
    this.ordinary(line)
  }

  // Look one code point beyond the budget for unformatted prose. Lines with
  // markup get a larger but still fixed window, independent of packet timing.
  feed(delta) {
    if (typeof delta !== 'string') throw new TypeError('Expected a string delta')
    let i = 0
    while (i < delta.length) {
      const lf = delta.indexOf('\n', i)
      const end = lf < 0 ? delta.length : lf + 1
      while (i < end) {
        const length = this.line.length
        let capacity = this.window
        if (!this.fence && !this.table) {
          if (length <= this.limit) capacity = this.limit + 1
          else if (length === this.limit + 1 && /[\ud800-\udbff]$/.test(this.line)) capacity = this.limit + 2
        }
        const to = Math.min(end, i + capacity - length)
        this.line += delta.slice(i, to)
        i = to
        if (i === end && lf >= 0) {
          this.accept(this.line, false)
          this.line = ''
        } else if (this.line.length === capacity) {
          if (capacity !== this.window && (
            (capacity === this.limit + 1 && /[\ud800-\udbff]$/.test(this.line)) ||
            (this.target !== 'plain' && markup.test(this.line))
          )) continue
          const n = fit(this.line, this.limit, false, !this.fence)
          if (!n) oversized(this.offset + this.raw.length + this.hold.length)
          this.accept(this.line.slice(0, n), true)
          this.line = this.line.slice(n)
        }
      }
    }
    return this.take()
  }

  take() {
    const output = this.ready
    this.ready = []
    return output
  }

  finish() {
    if (this.line) this.accept(this.line, false)
    this.line = ''
    this.release()
    if (this.fence) this.end('')
    this.emit()
    return this.take()
  }
}
