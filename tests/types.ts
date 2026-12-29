import { splitMessage, createMessageStream, streamMessages, iterateMessages, slackFrames,
  type MessagePart, type Target, type Options, type SlackFrame } from 'chat-markdown-splitter'

const p: MessagePart<'plain'>[] = splitMessage('x')
const literal: string = splitMessage('x', { limit: 1 })[0]!.payload.text
const t = splitMessage('**family**', { target: 'telegram' })
const e: number = t[0]!.payload.entities[0]!.length
const urls: (string | undefined)[] = t[0]!.payload.entities.map(e => e.url)
const d = createMessageStream({ target: 'discord', limit: 20 })
const replies: false = d.push('abc').ready[0]!.payload.allowed_mentions.replied_user
const s: string = d.finish()[0]!.payload.content
const m: true = [...iterateMessages('x', { target: 'slack' })][0]!.payload.mrkdwn
const opt: Options<'discord'> = { target: 'discord', tables: 'records' }
const narrowed: MessagePart<'discord'>[] = splitMessage('raw', opt)
declare const anyOptions: Options
for (const part of splitMessage('dynamic', anyOptions)) {
  const name: Target = part.target
  if (part.target === 'telegram') part.payload.entities.forEach(e => e.offset)
}
async function run() {
  const parts = streamMessages(['hello'], { target: 'slack-stream' })
  for await (const event of slackFrames(parts, { frameSize: 400 })) {
    const f: SlackFrame = event
    if (f.method !== 'chat.stopStream') {
      const markdown: string = f.payload.markdown_text
    }
  }
}
// @ts-expect-error Invalid platform.
splitMessage('x', { target: 'not-a-platform' })
// @ts-expect-error Plain mode is lossless.
splitMessage('x', { target: 'plain', tables: 'records' })
// @ts-expect-error A number is not a Markdown delta.
d.push(123)
// @ts-expect-error Only native Slack parts can be turned into frame plans.
slackFrames(t)
// @ts-expect-error Discord payloads have content.
d.finish()[0]!.payload.entities
// @ts-expect-error Options object keys are checked at declaration.
const bad = { target: 'telegram', typoLimit: 256 } satisfies Options
