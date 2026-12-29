import test from 'node:test'
import assert from 'node:assert/strict'
import { splitMessage, createMessageStream, limits } from '../index.js'
import { check, incremental, family, targets, rng } from './helpers.mjs'
import { fit, escape } from '../src/width.js'

test('tables support optional outer pipes and escaped pipes', () => {
  const cases = [
    '| Room | Price | Location |\n| :-- | ---: | :---: |\n| A\\|B | **€51** | Köln |',
    'Room | Price | Location\r\n:---|---:|:---:\r\nA\\|B | **€51** | Köln'
  ]
  for (const input of cases) {
    const out = incremental(input, { target: 'telegram' })
    assert.equal(out[0].text, 'Room: A|B · Price: €51 · Location: Köln')
    const e = out[0].payload.entities[0]
    assert.equal(out[0].text.slice(e.offset, e.offset + e.length), '€51')
    assert.deepEqual(out[0].diagnostics, [])
  }
  assert.equal(telegram('a|b\nc|d\n'), 'a|b\nc|d\n')
  assert.equal(splitMessage('A|B\n---|---\n1|2', { target: 'discord', tables: 'preserve' })[0].text, 'A|B\n---|---\n1|2')
  assert.equal(telegram('| A |  |\n|---|---|\n|z||'), 'A: z · Column 2: ')
  function telegram(input) { return splitMessage(input, { target: 'telegram' })[0].text }
})

test('row IDs repeat on oversized rows, then ordinary rows resume', () => {
  for (const target of targets.filter(t => t !== 'plain')) {
    for (const n of [147, 1954]) {
      const input = '| Hotel | Features |\n|---|---|\n| H27 | ' + 'x'.repeat(n) + ' |\n| H28 | pool |\n'
      const parts = incremental(input, { target, limit: 48 }, 5)
      assert.equal(parts.map(p => p.text).join('').match(/x/g).length, n)
      assert(parts.filter(p => p.text.includes('x')).every(p => p.text.includes('H27') && p.diagnostics.includes('row-continued')))
      assert(parts.at(-1).text.includes('Hotel: H28 · Features: pool'))
    }
  }
})

test('mismatched columns and orphan headers produce explicit diagnostics', () => {
  const header = 'A|B\n---|---'
  for (const input of [header, header + '\n', header + '\n\n']) {
    assert(check(input, { target: 'discord' })[0].diagnostics.includes('table-empty'))
  }
  const input = header + '\nxx|yy|zz\n'
  const out = check(input, { target: 'discord' })
  assert.equal(out.map(p => p.text).join(''), input)
  assert(out[0].diagnostics.includes('table-columns'))
})

test('fences retain code literally with line endings and balanced wrappers', () => {
  const body = 'a | b\n---|---\n**not bold**\r\n' + '星'.repeat(114) + '\n\n' + family + '\n'
  const input = '~~~ts extra info\n' + body + '~~~~\r\n'
  for (const target of ['telegram', 'discord', 'slack-stream', 'slack']) {
    const parts = incremental(input, { target, limit: 45 })
    assert(parts.length > 1)
    let original = ''
    for (const p of parts) {
      const source = input.slice(p.start, p.end).replace(/^~~~ts extra info\n/, '').replace(/~~~~\r\n$/, '')
      original += source
      if (target === 'telegram') {
        assert.equal(p.text, source)
        assert.deepEqual(p.payload.entities, [{ type: 'pre', offset: 0, length: source.length, language: 'ts' }])
      } else {
        const open = target === 'slack' ? '```\n' : '```ts\n'
        assert.equal(p.text, open + source + (source.endsWith('\n') ? '' : '\n') + '```' + (p.end === input.length ? '\n' : ''))
      }
    }
    assert.equal(original, body)
  }
})

test('nested fence, incomplete, empty, whitespace and very small budgets', () => {
  const target = 'discord'
  const input = '````md\n```js\nx\n```\n````'
  const nested = check(input, { target })
  assert(nested.some(x => x.text.startsWith('````md\n```js')))
  const unfinished = check('```js\nconst a = 1', { target })
  assert(unfinished[0].text.endsWith('\n```'))
  assert.deepEqual(unfinished[0].diagnostics, ['unclosed-fence'])
  assert.deepEqual(check('```js\n```\n', { target })[0].diagnostics, ['empty-fence'])
  assert(check('```js\nabcdef\n```', { target, limit: 4 })[0].diagnostics.includes('format-dropped'))
  assert.deepEqual(check('   \n', { target })[0].diagnostics, ['whitespace-only'])
  assert(check('> text '.repeat(11), { target, limit: 16 }).every(p => p.text.startsWith('> ')))
  assert(check('**' + 'Z'.repeat(1000) + '**', { target, limit: 100 }).some(p => p.diagnostics.includes('line-window')))
})

test('ASCII fast path and escaped text match the ICU boundary oracle', () => {
  const cut = new Intl.Segmenter('en', { granularity: 'grapheme' })
  const units = ['a', '\r\n', '⭐️', '中', '&&', '👨🏽‍💻', family, '>', '<', '🚀', '🇵🇹', 'é', 'أ', '🧑🏿‍🚀']
  const r = rng(901)
  for (let i = 0; i < 500; i++) {
    const s = Array.from({ length: 10 }, () => units[r(units.length)]).join('')
    const width = r(s.length + 10) + 1
    for (const encode of [false, true]) {
      let expected = 0
      for (const { index, segment } of cut.segment(s)) {
        const end = index + segment.length
        if ((encode ? escape(s.slice(0, end)).length : end) <= width) expected = end
      }
      assert.equal(fit(s, width, encode, false), expected)
    }
  }
})

test('a full unformatted part can leave before the next newline', () => {
  for (const target of targets) {
    const stream = createMessageStream({ target })
    const a = 'x'.repeat(limits[target])
    assert.equal(stream.push(a).ready.length, 0)
    const b = stream.push('y')
    assert.equal(b.ready[0].text, a)
    assert.equal(b.pending, 'y')
    assert.equal(stream.finish()[0].text, 'y')
  }
})

test('a high surrogate after the limit may start an emoji modifier', () => {
  const input = 'aaaa👩🏿 hello'
  for (const target of targets) {
    const out = incremental(input, { target, limit: 6 })
    assert.equal(out[0].text, 'aaaa')
    assert(out.some(p => p.text.includes('👩🏿')))
  }
})

test('bounded retained source on 10 MiB without newlines or on collapsed links', () => {
  const stream = createMessageStream({ target: 'telegram' })
  let offset = 0
  const delta = 'x'.repeat(1024)
  for (let i = 0; i < 10240; i++) {
    const { pending, ready } = stream.push(delta)
    assert(pending.length <= 4096)
    for (const part of ready) {
      assert.equal(part.start, offset)
      offset = part.end
    }
  }
  assert.equal(stream.finish().at(-1).end, 1024 * 10240)
  const links = createMessageStream({ target: 'telegram' })
  for (let i = 0; i < 70; i++) {
    const { pending } = links.push('[x](https://a.org/' + 'a'.repeat(3000) + ')\n')
    assert(pending.length <= 3 * (4096 * 2 + 64))
  }
})

test('confirmed parts remain stable and an arbitrarily divided large cell is deterministic', () => {
  const opts = { target: 'slack', limit: 57 }
  const input = 'A|B\n---|---\nkey|' + ('ab > c & 😊 ').repeat(221) + '\n\nend'
  const stream = createMessageStream(opts)
  const { ready, pending } = stream.push(input.slice(0, 1520))
  const snapshot = JSON.stringify(ready)
  const suffix = stream.push(input.slice(1520))
  const all = [...ready, ...suffix.ready, ...stream.finish()]
  assert.equal(JSON.stringify(ready), snapshot)
  assert.equal(input.slice(ready.at(-1).end, 1520), pending)
  assert.deepEqual(all, check(input, opts))
})

test('markup adjacent to combining marks still has grapheme-aligned source ranges', () => {
  const seg = new Intl.Segmenter('en', { granularity: 'grapheme' })
  const r = rng(484)
  const tokens = ['z', '☂️', '👨🏽‍💻', '\na|\n-|\n', 'x'.repeat(12), '\n', '**', '\u0301', '\ufe0f', '_', '`', ' ']
  for (let i = 0; i < 500; i++) {
    const input = Array.from({ length: 50 }, () => tokens[r(tokens.length)]).join('')
    const points = new Set(Array.from(seg.segment(input), s => s.index))
    points.add(input.length)
    for (const target of targets) {
      for (const part of check(input, { target, limit: 30 })) assert(points.has(part.end))
    }
  }
  assert.equal(telegramText('*️⃣ x *️⃣'), '*️⃣ x *️⃣')
  function telegramText(s) { return splitMessage(s, { target: 'telegram' })[0].text }
})

test('short code blocks can share a part with introductory and follow-up prose', () => {
  const input = 'Example:\n```js\nlet n = 1 < 2\n```\nDone.'
  for (const target of targets) assert.equal(incremental(input, { target }).length, 1)
  const t = splitMessage(input, { target: 'telegram' })[0]
  assert.equal(t.payload.entities[0].offset, 9)
  assert.equal(t.text, 'Example:\nlet n = 1 < 2\nDone.')
  assert(splitMessage(input, { target: 'slack' })[0].text.includes('&lt;'))
})
