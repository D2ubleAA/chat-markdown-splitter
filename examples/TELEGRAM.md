# Show a long Telegram reply in one message

A guest comparing hotels might only look at the first page. Send that page once and edit it when they tap a button. If they need a full itinerary they can search or forward, [send all the parts](../README.md#stream-llm-output-without-sending-the-same-text-twice) instead.

[Try 160 hotels in the browser](https://d2ubleaa.github.io/chat-markdown-splitter/#telegram/large/pages) · [Copy the helper](./telegram-pages.mjs) · [Read the tests](../tests/telegram-pages.test.mjs)

## Try two commands

The example uses [node-telegram-bot-api v2](https://github.com/yagop/node-telegram-bot-api). The splitter has no SDK dependency. In a new Node.js project, run `npm install chat-markdown-splitter node-telegram-bot-api@2`. Copy `node_modules/chat-markdown-splitter/examples/telegram-pages.mjs` into the project root.

Save this as `bot.mjs` next to the helper. Set `BOT_TOKEN` in your environment and start `node bot.mjs` with a test bot. Use a private chat for personalized answers.

```js
import { Bot } from 'node-telegram-bot-api'
import { hotelPages, installPager, markdownPages, pagePayload } from './telegram-pages.mjs'

const bot = new Bot(process.env.BOT_TOKEN)
const hotels = [
  { name: 'Riverside', price: 99, walk: 3 },
  { name: 'Juniper', price: 110, walk: 8 },
  { name: 'The Finch', price: 117, walk: 5 }
]
const key = 'hotels-v1'
const catalog = hotelPages(hotels, 2)
const sendResults = installPager(bot, new Map([[key, catalog]]))

bot.command('hotels', ctx => ctx.reply(pagePayload(catalog, key)))
bot.command('notes', async ctx => {
  if (ctx.chat?.type !== 'private' || !ctx.from) return
  const answer = '🏨 **Riverside** is closest to the station.\n\n' +
    '**Juniper** has a late checkout.\n\n**The Finch** includes breakfast.'
  await sendResults(ctx.chat.id, ctx.from.id, markdownPages(answer, 50))
})

await bot.startPolling()
```

### /hotels uses a fixed list

`hotelPages(rows, size = 10, limit = 4096)` repeats a plain header and treats each value as text. It starts another page as soon as the next row would exceed either budget. A single oversized row is split at grapheme boundaries with the header repeated. A budget too small for one grapheme raises a range error. An empty list produces zero pages. Handle that case before calling `pagePayload`.

A public list needs a stable order and key across restarts. Change its key when the order or content changes. The example uses zero-based destinations in `callback_data` and one-based labels on the buttons. The [Telegram button field](https://core.telegram.org/bots/api#inlinekeyboardbutton) allows 1–64 bytes. Short ASCII keys keep the budget easy to check.

### /notes uses a finished Markdown answer

`markdownPages(answer, limit = 800)` keeps the splitter’s text and entities together. It drops whitespace-only parts. Try `4096` for fewer screens. Each [editMessageText](https://core.telegram.org/bots/api#editmessagetext) reuses the destination page's entities without `parse_mode`. Adding a heading after splitting would shift [UTF-16 offsets](https://core.telegram.org/api/entities), so the page number lives on the buttons.

`sendResults(chatId, userId, pages)` sends nothing for an empty answer. A single page has no buttons. Longer answers get a random key. The callback checks the original user, chat, message, expiration time and destination before editing. The message remains visible to everyone in the chat. Restrict sensitive results to private conversations.

## What happens on a tap

1. Acknowledge the [callback query](https://core.telegram.org/bots/api#callbackquery) promptly. Unrelated prefixes go to the next handler. The example reserves `pg:`.
2. Serialize edits to the same message so two quick taps cannot complete out of order. Unrelated messages can update concurrently.
3. Ignore an identical edit on a double tap. Let other API failures reach the bot's error handler. See the [SDK's callback example](https://github.com/yagop/node-telegram-bot-api/blob/master/examples/17-callback-tracking.ts).

The helper targets ordinary chat messages. For inline mode, account for `inline_message_id` separately. Private views expire after five minutes by default. Up to 64 are kept in process, with expired entries removed on the next multi-page send or tap. Pass `{ ttl: 60_000, capacity: 20 }` as the third argument to `installPager` to change those limits. Cap the size of each answer as well. A restart loses these views. Use application storage and a shared queue if several replicas process the same chat.

For the 160-row demo, sending both full-size parts takes two sends. Ten-row pages take one send, then fifteen acknowledgements and fifteen edits if someone visits every page. For large streams, use `streamMessages` directly unless you need to retain earlier pages.

Thanks to [yagop for the ten-row example](https://github.com/yagop/node-telegram-bot-api/discussions/1417#discussioncomment-20915935).
