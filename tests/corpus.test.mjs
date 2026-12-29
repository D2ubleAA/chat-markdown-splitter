import { test } from 'node:test'
import assert from 'node:assert/strict'
import { check, family, incremental, table, targets, rng } from './helpers.mjs'
import { limits, splitMessage, iterateMessages } from '../index.js'

for (const target of targets) {
  if (target !== 'plain') test(target + ' · 20 variable-width hotel tables retain every association', () => {
    for (let j = 0; j < 20; j++) {
      const { input, data } = table(125 + j * 3, j)
      const out = check(input, { target })
      assert(out.every(p => p.text.includes('Price') && p.text.includes('Distance')))
      for (const row of data) assert(out.some(p => row.every(field => p.text.includes(field))))
      assert.deepEqual(out.map(p => p.text).join('').match(/[HPD]\d{5}/g), data.flat())
      assert.deepEqual(incremental(input, { target }, 59 + j), out)
    }
  })

  test(target + ' · Unicode boundary corpus', () => {
    for (const emoji of [family, 'e\u0301', '👨🏽‍💻', '🇪🇸', '🏳️‍🌈', '🧑🏽‍🚀', '1️⃣', 'क्‍ष', '\r\n']) {
      for (let i = 1; i < emoji.length; i++) {
        const input = 'x'.repeat(limits[target] - i) + emoji + 'a'.repeat(99)
        const out = check(input, { target })
        assert.equal(out.map(p => p.text).join(''), input)
        assert(out.some(p => p.text.includes(emoji)), JSON.stringify([target, emoji, i]))
      }
    }
  })

  test(target + ' · every UTF-16 delta size agrees with batch and iterator', () => {
    const input = '# Café\r\n' + table(8).input + '\n\n> Some _text_ and **love** ' + family +
      '\r\n```ts\nlet x = "<hello>";\n' + '星'.repeat(911) + '\n```\r\n[link](https://a.com/path) & end'
    const options = { target, limit: 87 }
    const parts = check(input, options)
    assert.deepEqual([...iterateMessages(input, options)], parts)
    for (const n of [1, 2, 3, 5, 11, 37, 83, 169, 512, 1024]) {
      assert.deepEqual(incremental(input, options, n), parts)
    }
  })
}

test('seeded mixed Markdown · 2,000 inputs with different chunk boundaries', () => {
  const r = rng(53619)
  const tokens = ['a', '# ', ' • ', '1. ', '`', '```js\n', '~~~', '\n```\n', '\n', '\r\n', 'A|B\n---|---\n',
    '|a\\|b|€|\n', '||', ' ', '**code**', '*', '_', '__', '!', '[x](https://example.test)', '&', '<<', '>',
    'ــ', '星', family, 'e\u0301', '🇪🇸', '🚀', '\\*', 'z'.repeat(93)]
  for (let i = 0; i < 2000; i++) {
    const input = Array.from({ length: r(65) }, () => tokens[r(tokens.length)]).join('')
    const options = { target: targets[r(targets.length)], limit: 18 + r(102) }
    try {
      const parts = check(input, options)
      assert.deepEqual(incremental(input, options, 1 + r(48)), parts)
      assert.deepEqual([...iterateMessages(input, options)], parts)
    } catch (error) {
      error.message += ' ' + JSON.stringify({ i, input, options })
      throw error
    }
  }
})

test('tiny limits either fit or report a single oversized unit', () => {
  const input = '```js\n😾\n```\n# A\n1 | 2\n--|--\n0|1\n|test|' + 'x'.repeat(1200)
  for (const target of targets) for (let limit = 1; limit < 25; limit++) {
    if (limit === 1) assert.throws(() => splitMessage(input, { target, limit }), RangeError)
    else check(input, { target, limit })
  }
})
