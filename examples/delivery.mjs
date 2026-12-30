// Pass in your existing clients. These functions do not load an SDK or call
// the network until the application invokes them. Errors propagate to the caller.
import { streamMessages, slackFrames } from 'chat-markdown-splitter'

export async function toTelegram(bot, chatId, deltas) {
  for await (const { payload, text } of streamMessages(deltas, { target: 'telegram' })) {
    if (text.trim()) await bot.api.sendMessage(chatId, text, { entities: payload.entities })
  }
}

// discord.js accepts camelCase options. For the raw Discord REST API
// the library's payload already uses allowed_mentions.
export async function toDiscord(channel, deltas) {
  for await (const { text } of streamMessages(deltas, { target: 'discord' })) {
    if (text.trim()) await channel.send({ content: text, allowedMentions: { parse: [], repliedUser: false } })
  }
}

export async function toSlack(web, channel, deltas) {
  for await (const { payload, text } of streamMessages(deltas, { target: 'slack' })) {
    if (text.trim()) await web.chat.postMessage({ channel, ...payload })
  }
}

// startFields contains channel, thread_ts and any recipient fields the thread needs.
// Keep ts from each start. Append and stop use that ts, not the thread timestamp.
export async function toSlackStream(web, startFields, deltas) {
  const parts = streamMessages(deltas, { target: 'slack-stream' })
  const { channel } = startFields
  let ts
  async function stop() {
    const active = ts
    ts = undefined
    await web.chat.stopStream({ channel, ts: active })
  }
  try {
    for await (const { method, payload } of slackFrames(parts, { frameSize: 2000 })) {
      if (method === 'chat.startStream') {
        const result = await web.chat.startStream({ ...startFields, ...payload })
        ts = result.ts
        if (!ts) throw new Error('Slack did not return a stream timestamp')
      } else if (method === 'chat.appendStream') {
        await web.chat.appendStream({ channel, ts, ...payload })
      } else {
        await stop()
      }
    }
  } catch (error) {
    if (ts) {
      // The original failure is the one the caller needs to handle.
      try { await stop() } catch {}
    }
    throw error
  }
}
