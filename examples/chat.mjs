import { createMessageStream, splitMessage, streamMessages, slackFrames } from 'chat-markdown-splitter'

const markdown = [
  '| Hotel | Price | Walk |',
  '| --- | ---: | --- |',
  '| Palm | **€124** | 7 min |',
  '| Ocean | **€135** | 3 min |',
  '| Grove | **€112** | 12 min |'
].join('\n')

// No network calls. Add your own channel ID and credentials at the point of delivery.
for (const part of splitMessage(markdown, { target: 'telegram', limit: 62 })) {
  console.log('Telegram', part.index, part.payload)
}

const live = createMessageStream({ target: 'discord', limit: 64 })
for (const delta of ['```js\n', 'console.log("hi")\n'.repeat(6), '```']) {
  for (const part of live.push(delta).ready) console.log('Discord', part.payload)
}
for (const part of live.finish()) console.log('Discord', part.payload)

const classic = splitMessage('**Read** [this](https://example.org) & reply.', { target: 'slack' })
console.log('Slack', classic[0].payload)

const parts = streamMessages([markdown], { target: 'slack-stream', limit: 78 })
for await (const frame of slackFrames(parts, { frameSize: 44 })) {
  console.log(frame.method, frame.used, frame.payload)
}
