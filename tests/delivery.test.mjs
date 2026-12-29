import test from 'node:test'
import assert from 'node:assert/strict'
import { toTelegram, toDiscord, toSlack, toSlackStream } from '../examples/delivery.mjs'

test('delivery examples call mock clients in order and skip whitespace-only posts', async () => {
  const calls = []
  const send = async (...args) => { calls.push(args) }
  await toTelegram({ api: { sendMessage: send } }, 123, ['**h', 'i**'])
  await toDiscord({ send }, 'hello')
  await toSlack({ chat: { postMessage: send } }, 'C1', 'A & B')
  await toSlack({ chat: { postMessage: send } }, 'C1', '   ')
  assert.deepEqual(calls, [
    [123, 'hi', { entities: [{ type: 'bold', offset: 0, length: 2 }] }],
    [{ content: 'hello', allowedMentions: { parse: [], repliedUser: false } }],
    [{ channel: 'C1', text: 'A &amp; B', mrkdwn: true, parse: 'none', unfurl_links: false, unfurl_media: false }]
  ])
})

test('native stream example starts, appends, closes and rotates mock Slack timestamps', async () => {
  let total = 0, active, streams = 0
  const fields = { channel: 'C1', thread_ts: '100.1' }
  const web = { chat: {
    async startStream({ thread_ts, markdown_text }) {
      assert.equal(thread_ts, fields.thread_ts)
      assert(!active)
      active = '100.' + (++streams + 1)
      total += markdown_text.length
      return { ts: active }
    },
    async appendStream({ channel, ts, markdown_text }) {
      assert.equal(channel, 'C1')
      assert.equal(ts, active)
      total += markdown_text.length
    },
    async stopStream({ ts }) {
      assert.equal(ts, active)
      active = null
    }
  } }
  await toSlackStream(web, fields, ['x'.repeat(25001)])
  assert.equal(streams, 3)
  assert.equal(total, 25001)
  assert(!active)
  await assert.rejects(toSlackStream({ chat: { startStream: async () => ({}) } }, fields, 'hi'), /timestamp/)
})

test('delivery stops on failure and does not send later messages', async () => {
  let calls = 0
  const channel = { async send() { calls++; throw new Error('mock delivery failed') } }
  await assert.rejects(toDiscord(channel, 'a'.repeat(9000)), /mock delivery failed/)
  assert.equal(calls, 1)
})
