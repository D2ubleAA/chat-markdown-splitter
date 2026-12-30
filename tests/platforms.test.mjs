import test from 'node:test'
import assert from 'node:assert/strict'
import { limits, splitMessage, createMessageStream, streamMessages, iterateMessages, slackFrames } from 'chat-markdown-splitter'
import { check, incremental, family, targets } from './helpers.mjs'

const telegram = (input, limit) => check(input, { target: 'telegram', limit })[0].payload
const collect = async values => {
  const all = []
  for await (const item of values) all.push(item)
  return all
}

test('published defaults and safe payload fields', () => {
  assert.deepEqual(limits, { telegram: 4096, discord: 2000, slack: 4000, 'slack-stream': 12000, plain: 4096 })
  assert(Object.isFrozen(limits))
  const discord = splitMessage('@everyone <@123> hello', { target: 'discord' })[0]
  assert.deepEqual(discord.payload, {
    content: '@everyone <@123> hello', allowed_mentions: { parse: [], replied_user: false }
  })
  const slack = splitMessage('<!channel> & <@U0123>', { target: 'slack' })[0]
  assert.deepEqual(slack.payload, {
    text: '&lt;!channel&gt; &amp; &lt;@U0123&gt;', mrkdwn: true, parse: 'none', unfurl_links: false, unfurl_media: false
  })
  assert.deepEqual(splitMessage('**a**', { target: 'slack-stream' })[0].payload, { markdown_text: '**a**' })
  assert.deepEqual(splitMessage('**a**')[0].payload, { text: '**a**' })
})

test('Telegram offsets are relative to the rendered UTF-16 message, not bytes or code points', () => {
  const input = '🪐 **Hi** _é_ ~~gone~~ ||🤖|| `x<y` [link](https://a.org/1_(a))'
  assert.deepEqual(telegram(input), {
    text: '🪐 Hi é gone 🤖 x<y link',
    entities: [
      { type: 'bold', offset: 3, length: 2 },
      { type: 'italic', offset: 6, length: 1 },
      { type: 'strikethrough', offset: 8, length: 4 },
      { type: 'spoiler', offset: 13, length: 2 },
      { type: 'code', offset: 16, length: 3 },
      { type: 'text_link', offset: 20, length: 4, url: 'https://a.org/1_(a)' }
    ]
  })
})

test('Telegram headings, quotes, nested styles, lists and escaped punctuation', () => {
  const input = '# Title\r\n> **hey** there\n- _coffee_\n+ tea\n* water\n1. still\n\\*not italic\\*'
  const { text, entities } = telegram(input)
  assert.equal(text, 'Title\r\nhey there\n• coffee\n• tea\n• water\n1. still\n*not italic*')
  assert.deepEqual(entities.map(e => [e.type, text.slice(e.offset, e.offset + e.length)]),
    [['bold', 'Title'], ['blockquote', 'hey there'], ['bold', 'hey'], ['italic', 'coffee']])
  assert.equal(telegram('my_var_name _snake_case_').text, 'my_var_name snake_case')
  assert.equal(telegram('**bold _italic_**').entities[1].offset, 5)
  assert.equal(telegram('***both***').entities.length, 2)
  assert.equal(telegram('[x](mailto:hello@example.org)').entities[0].url, 'mailto:hello@example.org')
  assert.equal(telegram('[x](javascript:alert(1))').entities.length, 0)
})

test('Telegram caps entity count and restarts offsets', () => {
  const input = '**y** '.repeat(350)
  const out = check(input, { target: 'telegram' })
  assert.deepEqual(out.map(p => p.payload.entities.length), [100, 100, 100, 50])
  assert(out.every(p => p.payload.entities[0].offset === 0))
  assert.equal(out.map(p => p.text).join(''), 'y '.repeat(350))
})

test('long styles and links are reopened within their budgets', () => {
  const body = 'a'.repeat(78)
  for (const mark of ['**', '_', '`', '~~', '||']) {
    const input = mark + body + mark
    const dc = check(input, { target: 'discord', limit: 21 })
    assert(dc.every(x => x.text.startsWith(mark) && x.text.endsWith(mark)))
    assert.equal(dc.map(x => x.text.slice(mark.length, -mark.length)).join(''), body)
    const tg = check(input, { target: 'telegram', limit: 21 })
    assert(tg.every(x => x.payload.entities[0].length === x.text.length))
    assert.equal(tg.map(x => x.text).join(''), body)
  }
  const link = '[' + body + '](https://x.io)'
  const tg = check(link, { target: 'telegram', limit: 20 })
  assert(tg.every(x => x.payload.entities[0].url === 'https://x.io'))
  const slack = check(link, { target: 'slack', limit: 45 })
  assert(slack.every(x => x.text.startsWith('<https://x.io|') && x.text.endsWith('>')))
  const small = check(link, { target: 'discord', limit: 10 })
  assert(small.every(x => x.diagnostics.includes('format-dropped')))
  assert.equal(small.map(p => p.text).join(''), link)
})

test('a bare Slack quote marker keeps its source range, even at the end of a stream', async () => {
  for (const target of ['slack', 'slack-stream']) {
    for (const ending of ['', '\n', '\r\n']) {
      const input = '> ' + ending
      const options = { target, limit: 4 }
      const parts = check(input, options)
      assert.equal(parts.map(p => p.text).join(''), '&gt; ' + ending)
      assert.deepEqual(incremental(input, options), parts)
      assert.deepEqual([...iterateMessages(input, options)], parts)
      assert.deepEqual(await collect(streamMessages(['>', ' ', ending], options)), parts)
    }

    const options = { target, limit: 3 }
    assert.throws(() => splitMessage('> ', options), RangeError)
    assert.throws(() => incremental('> ', options), RangeError)
    assert.throws(() => [...iterateMessages('> ', options)], RangeError)
    await assert.rejects(collect(streamMessages(['>', ' '], options)), RangeError)

    const parts = check('done\n> ', { target, limit: 5 })
    assert.deepEqual(parts.map(p => p.text), ['done\n', '&gt; '])
  }
})

test('Slack escapes count against final capacity and are never cut in half', () => {
  const input = '&<><a>'.repeat(80) + '\n'
  const chunks = check(input, { target: 'slack', limit: 19 })
  assert(chunks.every(p => !/&(?:a|am|amp|l|lt|g|gt)?$/.test(p.text)))
  const decoded = chunks.map(p => p.text).join('').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')
  assert.equal(decoded, input)
  assert.equal(splitMessage('**bold** *em* ~~x~~ [a](https://b/?x=1&z=2)', { target: 'slack' })[0].text,
    '*bold* _em_ ~x~ <https://b/?x=1&amp;z=2|a>')
  assert.throws(() => splitMessage('&', { target: 'slack', limit: 4 }), RangeError)
})

test('native Slack rotates by total budget across calls and handles an already active stream', async () => {
  const opts = { target: 'slack-stream', limit: 18 }
  const plan = await collect(slackFrames([
    ...splitMessage('Hello world', opts), ...splitMessage('12345', opts), ...splitMessage('abcde', opts)
  ], { frameSize: 6, used: 1 }))
  assert.deepEqual(plan.map(p => [p.method, p.used]), [
    ['chat.appendStream', 7], ['chat.appendStream', 12], ['chat.appendStream', 17], ['chat.stopStream', 17],
    ['chat.startStream', 5], ['chat.stopStream', 5]
  ])
  assert.equal(plan.map(p => p.payload.markdown_text).join(''), 'Hello world12345abcde')
  const long = 'a'.repeat(11998) + family + 'b'.repeat(19000)
  const messages = streamMessages([long.slice(0, 10001), long.slice(10001)], { target: 'slack-stream' })
  const frames = await collect(slackFrames(messages, { frameSize: 1000 }))
  assert(frames.every(p => p.used <= 12000))
  assert(frames.some(p => p.payload.markdown_text?.includes(family)))
  assert.equal(frames.map(p => p.payload.markdown_text).join(''), long)
  assert.equal(frames.filter(p => p.method === 'chat.startStream').length, 3)
  assert.equal(frames.at(-1).method, 'chat.stopStream')
  assert.deepEqual(await collect(slackFrames([])), [])
  assert.deepEqual(await collect(slackFrames([], { used: 3 })), [{ method: 'chat.stopStream', used: 3, payload: {} }])
})

test('reject invalid frame sizes, targets and oversized graphemes', async () => {
  for (const options of [{ used: 12001 }, { used: -1 }, { frameSize: 0 }, { frameSize: 0.1 }]) {
    await assert.rejects(collect(slackFrames([], options)), RangeError)
  }
  await assert.rejects(collect(slackFrames(splitMessage('x'))), TypeError)
  await assert.rejects(collect(slackFrames(splitMessage(family, { target: 'slack-stream' }), { frameSize: 2 })), RangeError)
})

test('stream lifecycle, preview, invalid input and terminal errors', () => {
  const stream = createMessageStream({ limit: 3 })
  assert.deepEqual(stream.push('abc\np'), { ready: splitMessage('abc', { limit: 3 }), pending: '\np' })
  assert.deepEqual(stream.push(''), { ready: [], pending: '\np' })
  assert.equal(stream.finish()[0].text, '\np')
  assert.deepEqual(stream.finish(), [])
  assert.throws(() => stream.push('after close'), /closed/)
  const broken = createMessageStream()
  assert.throws(() => broken.push(1), TypeError)
  assert.throws(() => broken.push('x'), /closed/)
  assert.equal(broken.pending, '')
  assert.throws(() => splitMessage('\ud800x'), /UTF-16/)
  assert.throws(() => splitMessage('\udfff'), /UTF-16/)
  const high = createMessageStream()
  high.push('\ud800')
  assert.throws(() => high.finish(), TypeError)
  assert.deepEqual(high.finish(), [])
  assert.throws(() => splitMessage(null), TypeError)
  assert.throws(() => [...iterateMessages(12)] ,TypeError)
  for (const options of [null, [], 2, 'telegram']) assert.throws(() => splitMessage('', options), TypeError)
  for (const target of ['__proto__', 'constructor', 't', null, [], 1]) assert.throws(() => createMessageStream({ target }), RangeError)
  for (const limit of [0, false, 1.5, '1', NaN, -10, Infinity, 65537, null]) assert.throws(() => createMessageStream({ limit }), RangeError)
  for (const target of targets) {
    assert.deepEqual(splitMessage('', { target }), [])
    if (target !== 'plain') assert.throws(() => createMessageStream({ target, limit: limits[target] + 1 }), RangeError)
  }
  assert.throws(() => createMessageStream({ tables: 'records' }), RangeError)
  assert.throws(() => createMessageStream({ tables: 'abc' }), RangeError)
  assert.throws(() => splitMessage('a' + '\u0301'.repeat(1000), { limit: 12 }), RangeError)
})

test('async iteration supports backpressure, errors, strings and early cancellation', async () => {
  let pulls = 0, closed = false
  async function* upstream() {
    try {
      pulls++
      yield 'x'.repeat(3000)
      pulls++
      yield 'y'
    } finally { closed = true }
  }
  const stream = streamMessages(upstream(), { limit: 30 })
  assert.equal(pulls, 0)
  assert.equal((await stream.next()).value.text.length, 30)
  assert.equal(pulls, 1)
  await stream.return()
  assert.equal(closed, true)
  assert.equal(pulls, 1)
  async function* failure() { yield 'a'; throw new Error('source failed') }
  await assert.rejects(collect(streamMessages(failure())), /source failed/)
  await assert.rejects(collect(streamMessages(['ok', 1])), TypeError)
  assert.deepEqual(await collect(streamMessages('hello')), splitMessage('hello'))
  assert.deepEqual(incremental('a' + family, { target: 'plain' }), splitMessage('a' + family))
})
