import { Engine } from './src/engine.js'
import { checked, fit, oversized } from './src/width.js'
export { limits } from './src/writer.js'

export function splitMessage(markdown, options) {
  const engine = new Engine(options)
  const out = engine.feed(markdown)
  for (const part of engine.finish()) out.push(part)
  return out
}

export function createMessageStream(options) {
  let engine = new Engine(options)
  return {
    get pending() { return engine?.pending ?? '' },
    push(delta) {
      if (!engine) throw new Error('Stream is closed')
      try {
        const ready = engine.feed(delta)
        return { ready, pending: engine.pending }
      } catch (error) {
        engine = null
        throw error
      }
    },
    finish() {
      if (!engine) return []
      const current = engine
      engine = null
      return current.finish()
    }
  }
}

function* feed(engine, text) {
  if (typeof text !== 'string') throw new TypeError('Expected a string delta')
  const step = engine.window
  for (let i = 0; i < text.length; i += step) {
    yield* engine.feed(text.slice(i, i + step))
  }
}

export function* iterateMessages(markdown, options) {
  const engine = new Engine(options)
  yield* feed(engine, markdown)
  yield* engine.finish()
}

export async function* streamMessages(input, options) {
  const engine = new Engine(options)
  if (typeof input === 'string') yield* feed(engine, input)
  else for await (const delta of input) yield* feed(engine, delta)
  yield* engine.finish()
}

// Translate final Slack Markdown messages into ordered API calls. The caller
// owns credentials, routing fields and the ts returned by chat.startStream.
export async function* slackFrames(parts, options = {}) {
  const { frameSize = 12000, used = 0 } = options
  checked(frameSize, 12000, 'frameSize')
  if (used !== 0) checked(used, 12000, 'used')
  let total = used
  for await (const part of parts) {
    if (part.target !== 'slack-stream' || !part.text || part.text.length > checked(part.limit, 12000, 'limit')) {
      throw new TypeError('Expected a slack-stream part')
    }
    if (total && total + part.text.length > part.limit) {
      yield { method: 'chat.stopStream', payload: {}, used: total }
      total = 0
    }
    let rest = part.text
    while (rest) {
      const n = fit(rest, frameSize, false, false)
      if (!n) oversized(part.start + part.text.length - rest.length)
      const method = total ? 'chat.appendStream' : 'chat.startStream'
      total += n
      yield { method, payload: { markdown_text: rest.slice(0, n) }, used: total }
      rest = rest.slice(n)
    }
  }
  if (total) yield { method: 'chat.stopStream', payload: {}, used: total }
}
