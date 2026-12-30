import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hotelPages, installPager, markdownPages, pagePayload } from '../examples/telegram-pages.mjs'
import { splitMessage } from '../index.js'

const hotels = n => Array.from({ length: n }, (_, i) => ({
  name: ['Riverside', 'Juniper', 'The Finch', 'Pier 7', 'Meadow'][i % 5] + ' #' + (i + 1),
  price: 94 + i * 13 % 70, walk: 3 + i % 12
}))
const table = rows => '| Hotel | Price | Walk |\n| --- | ---: | --- |\n' +
  rows.map(h => '| ' + h.name + ' | **€' + h.price + '** | ' + h.walk + ' min |').join('\n')
const rows = hotels(160)
const fixed = hotelPages(rows)
const source = table(rows)
const heading = 'Hotel | Price | Walk\n'
const buttons = p => p.reply_markup.inline_keyboard.flat().map(b => b.callback_data)

test('ten structured records with a fresh header on each screen', () => {
  assert.equal(fixed.length, 16)
  assert.equal(Math.max(...fixed.map(p => p.text.length)), 309)
  const rendered = fixed.flatMap(p => {
    assert.ok(p.text.startsWith(heading))
    assert.deepEqual(p.entities, [])
    return p.text.slice(heading.length).split('\n')
  })
  assert.deepEqual(rendered, rows.map(h => h.name + ' | €' + h.price + ' | ' + h.walk + ' min'))
  for (const n of [0, 1, 9, 10, 11, 99, 100, 101]) {
    const pages = hotelPages(hotels(n))
    assert.equal(pages.length, Math.ceil(n / 10))
    if (n > 0) assert.equal(pages.at(-1).text.split('\n').length, 1 + (n % 10 || 10))
  }
})

test('row and character limits both apply, even to a single oversized hotel', () => {
  const long = hotels(10).map(h => ({ ...h, name: 'X'.repeat(500) + h.name }))
  const pages = hotelPages(long)
  assert.deepEqual(pages.map(p => p.text.split('\n').length - 1), [7, 3])
  const name = '👩‍👩‍👧‍👧'.repeat(500) + '**literal**\r\ntest'
  const split = hotelPages([{ name, price: 30, walk: 1 }], 10, 300)
  for (const p of split) {
    assert.ok(p.text.length <= 300 && p.text.startsWith(heading))
    assert.ok(p.text.isWellFormed())
    assert.deepEqual(p.entities, [])
  }
  assert.equal(split.map(p => p.text.slice(heading.length)).join(''), name.replace('\r\n', ' ') + ' | €30 | 1 min')
  for (const n of [-1, 0, NaN, 1.5, Infinity]) assert.throws(() => hotelPages(rows, n), RangeError)
  for (const n of [12, 4097, 30.1, NaN]) assert.throws(() => hotelPages(rows, 10, n), RangeError)
})

test('Markdown pages keep original payloads and page-relative UTF-16 offsets', () => {
  assert.deepEqual(markdownPages(source, 4096).map(p => p.entities.length), [86, 74])
  assert.deepEqual(markdownPages(source).map(p => p.entities.length), Array(10).fill(16))
  for (const prefix of ['🏨 Café ', '👩🏿‍💻 ', 'A\u0301', '墨西哥城 ']) {
    const data = table(rows.map(h => ({ ...h, name: prefix + h.name })))
    for (const limit of [500, 800, 4096]) {
      const pages = markdownPages(data, limit)
      assert.deepEqual(pages, splitMessage(data, { target: 'telegram', limit }).map(p => p.payload))
      let row = 0
      for (let index = 0; index < pages.length; index++) {
        const { text, entities, ...rest } = pagePayload(pages, 'v1', index)
        assert.ok(!('parse_mode' in rest) && text.length <= limit)
        for (const e of entities) {
          assert.equal(text.slice(e.offset, e.offset + e.length), '€' + rows[row++].price)
        }
      }
      assert.equal(row, rows.length)
    }
  }
  assert.deepEqual(markdownPages('**x** '.repeat(130)).map(p => p.entities.length), [100, 30])
  assert.deepEqual(markdownPages('  \n'), [])
  assert.throws(() => markdownPages('text', 4097), RangeError)
})

test('button destinations and UTF-8 budget hold on the first, middle and last page', () => {
  assert.deepEqual(buttons(pagePayload(fixed, 'v1')), ['pg:v1:1'])
  assert.deepEqual(buttons(pagePayload(fixed, 'v1', 9)), ['pg:v1:8', 'pg:v1:10'])
  assert.deepEqual(buttons(pagePayload(fixed, 'v1', 15)), ['pg:v1:14'])
  const key = 'x'.repeat(58)
  assert.equal(Buffer.byteLength(buttons(pagePayload(fixed, key, 14))[1]), 64)
  for (const k of [key + 'x', '🔑', 'a:1', null, '']) assert.throws(() => pagePayload(fixed, k), RangeError)
  for (const i of [-1, 0.1, 16, NaN]) assert.throws(() => pagePayload(fixed, 'v1', i), RangeError)
  assert.throws(() => pagePayload([], 'v1'), RangeError)
})

function fixture(options = {}) {
  const events = []
  let callback, nextID = 6
  const send = installPager({
    on(name, fn) { assert.equal(name, 'callback_query'); callback = fn },
    api: { async sendMessage(p) { events.push(['send', p]); return { message_id: ++nextID } } }
  }, new Map([['v1', fixed]]), options)
  const tap = (data, { user = 2, chat = 1, id = 7, date = 1, edit, ack, inline } = {}) => callback({
    callbackQuery: {
      data, from: { id: user },
      message: inline ? undefined : { chat: { id: chat }, message_id: id, date }
    },
    async answerCallbackQuery() { events.push(['ack', data]); return ack?.() },
    async editMessageText(p) { events.push(['edit', p]); return edit?.(p) }
  }, () => events.push(['next']))
  return { send, tap, events }
}

test('a public catalog needs no per-user state and passes unrelated callbacks downstream', async () => {
  const { tap, events } = fixture()
  await tap('pg:v1:2', { user: 21 })
  await tap('pg:v1:0', { user: 38 })
  assert.deepEqual(events.map(e => e[0]), ['ack', 'edit', 'ack', 'edit'])
  assert.equal(events[1][1].text, fixed[2].text)
  assert.equal(events[3][1].text, fixed[0].text)
  await tap('other:1')
  await tap(undefined)
  assert.deepEqual(events.slice(-2), [['next'], ['next']])
})

test('a full private result takes one send and 15 acknowledged edits, then supports going back', async () => {
  const { send, tap, events } = fixture()
  await send(1, 2, fixed)
  for (let i = 1; i < fixed.length; i++) {
    await tap(buttons(events.at(-1)[1]).at(-1))
    assert.equal(events.at(-2)[0], 'ack')
    assert.equal(events.at(-1)[0], 'edit')
    assert.equal(events.at(-1)[1].text, fixed[i].text)
  }
  assert.equal(events.length, 31)
  await tap(buttons(events.at(-1)[1])[0])
  assert.equal(events.at(-1)[1].text, fixed[14].text)
})

test('no send for empty answers, no keyboard for a single page', async () => {
  const { send, events } = fixture()
  await send(1, 2, [])
  await send(1, 2, markdownPages('🏨 **One**'))
  assert.deepEqual(events, [['send', { chat_id: 1, text: '🏨 One', entities: [{ type: 'bold', offset: 3, length: 3 }] }]])
  await assert.rejects(send(1, null, fixed), TypeError)
  for (const opts of [{ ttl: 0 }, { capacity: 0 }, { ttl: NaN }]) assert.throws(() => fixture(opts), RangeError)
})

test('wrong message, user, chat, invalid page or stale view never edits a result', async () => {
  const { send, tap, events } = fixture({ capacity: 1 })
  await send(1, 2, fixed)
  const button = buttons(events[0][1])[0]
  for (const wrong of [{ chat: 2 }, { user: 3 }, { id: 8 }, { date: 0 }, { inline: true }]) await tap(button, wrong)
  for (const invalid of ['01', '-1', '1.2', '', '16', '1:2', '1e1', '9007199254740993', '9'.repeat(70)]) {
    await tap('pg:v1:' + invalid)
  }
  await tap('pg:absent:0')
  await send(1, 2, fixed)
  await tap(button)
  assert.equal(events.filter(e => e[0] === 'ack').length, 16)
  assert.ok(!events.some(e => e[0] === 'edit'))
})

test('expired searches cannot be reused', async t => {
  let now = 100
  t.mock.method(Date, 'now', () => now)
  const { send, tap, events } = fixture({ ttl: 100 })
  await send(1, 2, fixed)
  now = 200
  await tap(buttons(events[0][1])[0])
  assert.deepEqual(events.map(e => e[0]), ['send', 'ack'])
})

test('double taps tolerate only identical edits, real errors reach the caller', async () => {
  const { tap } = fixture()
  const fail = (errorCode, description) => ({ edit() { throw Object.assign(new Error(description), { errorCode, description }) } })
  await tap('pg:v1:1', fail(400, 'Bad Request: message is not modified'))
  await assert.rejects(tap('pg:v1:1', fail(400, 'message not found')), /not found/)
  await assert.rejects(tap('pg:v1:1', fail(500, 'message is not modified')), /not modified/)
  await tap('pg:v1:2')
})

test('concurrent taps acknowledge immediately and edit in order per message', async () => {
  const { tap, events } = fixture()
  let release
  const waiting = new Promise(resolve => { release = resolve })
  const a = tap('pg:v1:1', { ack: () => waiting })
  const b = tap('pg:v1:2')
  await tap('pg:v1:3', { id: 8 })
  assert.deepEqual(events.map(e => e[0]), ['ack', 'ack', 'ack', 'edit'])
  assert.equal(events.at(-1)[1].text, fixed[3].text)
  release()
  await Promise.all([a, b])
  assert.deepEqual(events.slice(-2).map(e => e[1].text), [fixed[1].text, fixed[2].text])
})

test('a failed acknowledgement skips its edit without breaking the per-message queue', async () => {
  const { tap, events } = fixture()
  let release
  const pause = new Promise(resolve => { release = resolve })
  const a = tap('pg:v1:1', { ack: () => pause })
  const failed = tap('pg:v1:2', { ack() { throw new Error('query expired') } })
  const caught = assert.rejects(failed, /query expired/)
  const c = tap('pg:v1:3')
  release()
  await Promise.all([a, caught, c])
  assert.deepEqual(events.filter(e => e[0] === 'edit').map(e => e[1].text), [fixed[1].text, fixed[3].text])
})
