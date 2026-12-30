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

const route = { channel: 'C1', thread_ts: '100.1' }

test('a failed append closes only the active Slack stream and preserves the delivery error', async () => {
  const failure = new Error('append failed')
  const stopped = []
  let starts = 0
  const web = { chat: {
    async startStream() { return { ts: String(++starts) } },
    async appendStream({ ts }) { if (ts === '2') throw failure },
    async stopStream(args) {
      stopped.push(args)
      if (args.ts === '2') throw new Error('cleanup failed too')
    }
  } }
  await assert.rejects(toSlackStream(web, route, 'a'.repeat(25001)), error => error === failure)
  assert.equal(starts, 2)
  assert.deepEqual(stopped, [{ channel: 'C1', ts: '1' }, { channel: 'C1', ts: '2' }])
})

test('a broken input stream closes the open Slack message', async () => {
  async function* interrupted() {
    yield 'a'.repeat(12001)
    throw new Error('upstream disconnected')
  }
  const stopped = []
  const web = { chat: {
    async startStream() { return { ts: '100.2' } },
    async appendStream() {},
    async stopStream(args) { stopped.push(args) }
  } }
  await assert.rejects(toSlackStream(web, route, interrupted()), /upstream disconnected/)
  assert.deepEqual(stopped, [{ channel: 'C1', ts: '100.2' }])
})

test('Slack cleanup skips failed starts and never retries a failed stop', async () => {
  let stops = 0
  const web = { chat: {
    async startStream() { throw new Error('start failed') },
    async stopStream() { stops++; throw new Error('stop failed') }
  } }
  await assert.rejects(toSlackStream(web, route, 'hello'), /start failed/)
  web.chat.startStream = async () => ({})
  await assert.rejects(toSlackStream(web, route, 'hello'), /timestamp/)
  assert.equal(stops, 0)
  web.chat.startStream = async () => ({ ts: '100.2' })
  await assert.rejects(toSlackStream(web, route, 'hello'), /stop failed/)
  assert.equal(stops, 1)
})
