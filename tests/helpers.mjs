import assert from 'node:assert/strict'
import { splitMessage, createMessageStream, limits } from '../index.js'

export const targets = Object.keys(limits)
export const family = '👩‍👩‍👧‍👧'

export function check(input, options, parts = splitMessage(input, options)) {
  const { target = 'plain', limit = limits[target] } = options
  let offset = 0
  for (const [i, p] of parts.entries()) {
    assert.equal(p.index, i)
    assert.equal(p.start, offset)
    assert.equal(p.target, target)
    assert.equal(p.limit, limit)
    assert(p.end > offset)
    assert(p.text.length > 0 && p.text.length <= limit, JSON.stringify(p))
    assert(!/[\ud800-\udfff]/u.test(p.text))
    assert(!/[\ud800-\udfff]/u.test(input.slice(p.start, p.end)))
    assert.equal(p.payload.text ?? p.payload.content ?? p.payload.markdown_text, p.text)
    if (p.payload.entities) {
      assert(p.payload.entities.length <= 100)
      for (const e of p.payload.entities) {
        assert(e.length > 0 && e.offset >= 0 && e.offset + e.length <= p.text.length)
        assert(!/[\ud800-\udfff]/u.test(p.text.slice(e.offset, e.offset + e.length)))
      }
    }
    offset = p.end
  }
  assert.equal(offset, input.length)
  if (target === 'plain') assert.equal(parts.map(p => p.text).join(''), input)
  return parts
}

export function incremental(input, options, step = 1) {
  const stream = createMessageStream(options)
  const parts = []
  let sent = 0
  for (let i = 0; i < input.length; i += step) {
    const { ready, pending } = stream.push(input.slice(i, i + step))
    for (const p of ready) {
      assert.equal(p.start, sent)
      sent = p.end
      parts.push(p)
    }
    assert.equal(pending, input.slice(sent, i + step))
    assert.equal(stream.pending, pending)
  }
  parts.push(...stream.finish())
  assert.equal(stream.pending, '')
  return check(input, options, parts)
}

export function table(n, seed = 0) {
  const data = Array.from({ length: n }, (_, i) => ['H' + (10000 + i), 'P' + (20000 + i), 'D' + (30000 + i)])
  const header = '| Hotel | Price | Distance |\n|---|---|---|\n'
  const rows = data.map(([h, p, d], i) =>
    '| Hotel ' + h + ' ' + 'x'.repeat((i * 3 + seed) % 23) + ' | EUR ' + p + ' per night | ' + d + ' km from town |')
  return { input: header + rows.join('\n'), data }
}

export function rng(seed) {
  return n => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 4294967296 * n)
  }
}
