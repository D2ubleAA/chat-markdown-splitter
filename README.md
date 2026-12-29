# chat-markdown-splitter

[![version](https://img.shields.io/npm/v/chat-markdown-splitter.svg?style=flat&label=version&color=2563eb)](https://www.npmjs.com/package/chat-markdown-splitter)
[![downloads](https://img.shields.io/npm/dm/chat-markdown-splitter.svg?style=flat&label=downloads&color=0f766e)](https://www.npmjs.com/package/chat-markdown-splitter)
[![tests](https://img.shields.io/github/actions/workflow/status/D2ubleAA/chat-markdown-splitter/test.yml?branch=main&style=flat&label=tests)](https://github.com/D2ubleAA/chat-markdown-splitter/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-ISC-6554c0.svg?style=flat)](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/LICENSE)

Split long Markdown and streaming AI replies into **Telegram, Discord and Slack messages**. Keep the hotel name next to its price, reopen a code block with its language, and keep a family emoji together at the character limit.

Zero dependencies, including development and peer dependencies. Typed JavaScript, an 8 KiB gzip budget for the runtime, and no network calls. Bring your own bot client.

[Download the offline playground](https://github.com/D2ubleAA/chat-markdown-splitter/raw/refs/heads/main/docs/index.html) · [Bot integration examples](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/examples/delivery.mjs) · [Performance measurements](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/PERFORMANCE.md)

## Quick start

```sh
npm install chat-markdown-splitter
```

```js
import { splitMessage } from 'chat-markdown-splitter'

const answer = [
  '| Hotel | Price | Walk |',
  '| --- | ---: | --- |',
  '| Palm | **€124** | 7 min |',
  '| Grove | **€112** | 12 min |'
].join('\n')

// Use a small budget to see a split. Omit limit for Telegram's default.
const parts = splitMessage(answer, { target: 'telegram', limit: 50 })
for (const part of parts) console.log(part.text.trimEnd())
// Hotel: Palm · Price: €124 · Walk: 7 min
// Hotel: Grove · Price: €112 · Walk: 12 min
```

Both messages make sense on their own. Telegram receives the price as a bold entity. `part.payload` holds the fields for the API, and `answer.slice(part.start, part.end)` recovers the exact original input assigned to that part.

Requires Node.js 20.19.x or later in the 20.x line, Node.js 22.12+ or a modern browser with `Intl.Segmenter`. The package ships native ES modules and TypeScript declarations. Supported Node versions can also load the same files with `require('chat-markdown-splitter')`.

## Choose a destination

| `target` | Default | `part.payload` |
| --- | ---: | --- |
| `'telegram'` | 4,096 | `{ text, entities }` for [sendMessage](https://core.telegram.org/bots/api#sendmessage). Pass entities directly and omit `parse_mode`. |
| `'discord'` | 2,000 | `{ content, allowed_mentions }` for [Create Message](https://docs.discord.com/developers/resources/message#create-message). Mentions and reply pings are disabled. |
| `'slack'` | 4,000 | `{ text, mrkdwn, parse, unfurl_links, unfurl_media }` for [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/). Uses Slack's recommended message size. |
| `'slack-stream'` | 12,000 | `{ markdown_text }` with one cumulative budget per [native Slack stream](https://docs.slack.dev/reference/methods/chat.appendStream/). |
| `'plain'` (default) | 4,096 | `{ text }`. Preserves every original character, including line endings and Markdown syntax. |

A positive integer `limit` can reduce a platform budget. Plain text accepts 1–65,536. All counts use JavaScript UTF-16 units on the outgoing text, after rendering and escaping. This is conservative for platforms that count Unicode code points. Telegram entity [offsets and lengths](https://core.telegram.org/api/entities) are relative to each rendered message. Telegram rich messages, media captions, Discord embeds and Slack blocks have separate limits.

```js
import { splitMessage } from 'chat-markdown-splitter'

const reply = '**Reserved** for 👩🏽‍💻 — [view](https://example.org)'

const telegram = splitMessage(reply, { target: 'telegram' })[0]
console.log(telegram.payload.entities)

const discord = splitMessage('@everyone ' + reply, { target: 'discord' })[0]
console.log(discord.payload.allowed_mentions) // { parse: [], replied_user: false }

const slack = splitMessage(reply, { target: 'slack' })[0]
console.log(slack.text) // *Reserved* for 👩🏽‍💻 — <https://example.org|view>
```

The payload leaves out chat IDs, routing, authentication and retries. The [delivery examples](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/examples/delivery.mjs) show grammY, discord.js (camelCase options) and Slack Web API client calls.

## Stream an answer

Use `createMessageStream(options)` with callbacks or a token loop. Every `push(delta)` returns `{ ready, pending }`. Send each ready part once, in order. The pending string is the uncommitted **original Markdown** for a local preview. It may end mid-token or mid-surrogate.

```js
import { createMessageStream } from 'chat-markdown-splitter'

const stream = createMessageStream({ target: 'discord', limit: 24 })
for (const delta of ['First line.\n', 'Second line.\n', 'Final ', 'line.']) {
  const { ready, pending } = stream.push(delta)
  for (const part of ready) console.log('Committed', part.payload.content)
  console.log('Preview', pending)
}
for (const part of stream.finish()) console.log('Final', part.text)
```

A committed part never changes. With identical options the final parts match `splitMessage` regardless of how the input was divided. Call `finish()` once at EOF. Repeating it yields `[]` and a later push throws. A failed push closes the stream. If input is bytes, use a streaming `TextDecoder` first.

For pull-based delivery choose `streamMessages(source, options)`. It accepts a string, synchronous iterable or async iterable of strings. Await each send in the loop to apply backpressure. For an existing large string, `iterateMessages(string, options)` avoids collecting the output array.

```js
import { streamMessages, iterateMessages } from 'chat-markdown-splitter'

async function* deltas() {
  yield 'The first reply.\n'
  yield 'The second reply.\n'
}
for await (const part of streamMessages(deltas(), { target: 'telegram' })) {
  if (part.text.trim()) console.log(part.payload)
}

const input = 'Hello 👩‍👩‍👧‍👧, welcome!'
const pieces = [...iterateMessages(input, { limit: 12 })]
console.log(pieces.map(p => p.text).join('') === input) // true
```

### Native Slack streams

`slackFrames(parts, { frameSize, used })` turns committed `'slack-stream'` parts into an ordered async sequence of `{ method, payload, used }`. It stops the current stream before the next part would exceed its cumulative budget. `frameSize` limits the size of one call, defaulting to 12,000. Set `used` when resuming an existing stream. It defaults to zero. A nonzero value assumes you already have the active timestamp.

```js
import { streamMessages, slackFrames } from 'chat-markdown-splitter'

const parts = streamMessages(['One long ', 'answer. '.repeat(12)], {
  target: 'slack-stream',
  limit: 64
})

for await (const frame of slackFrames(parts, { frameSize: 24 })) {
  console.log(frame.method, frame.used, frame.payload)
}
```

Only committed text enters the frame plan. A short answer can stay pending until EOF. Each `chat.startStream` needs routing fields and returns a `ts`. Pass that timestamp to the following `chat.appendStream` and `chat.stopStream` calls. The last active stream is closed on normal completion. Handle timeouts, cancellation, failures and cleanup in your transport. Slack's [stream lifetime and cumulative limits](https://docs.slack.dev/reference/methods/chat.appendStream/) still apply.

## Formatting and limits

- Lines and complete table rows get priority. GFM-style pipe tables with a delimiter row become labeled records. Escaped pipes stay in their cell. Set `tables: 'preserve'` to skip table conversion. Plain mode always preserves the source.
- Backtick and tilde fences keep code separate from Markdown parsing. Continuations restore the language where supported. Telegram uses `pre` entities. Classic Slack uses unlabelled backtick fences.
- The inline dialect covers single-line emphasis, strikethrough, code spans, spoilers on supported targets, and inline HTTP, HTTPS and mailto links. Telegram also maps simple headings, quotes and bullets. Classic Slack uses mrkdwn links and escapes control characters. Discord and native Slack retain Markdown syntax where possible.
- A soft cut favors whitespace near the end. Hard cuts use [grapheme boundaries](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter). Available Unicode rules depend on the host's ICU version. An indivisible grapheme or required escape larger than the entire budget throws `RangeError`. Invalid UTF-16 at a complete line or EOF throws `TypeError`.
- This is a bounded chat dialect. Multiline inline styles, reference links, raw HTML, arbitrary nesting, math and complex CommonMark constructs may stay literal or lose styling. Client rendering varies. Treat untrusted URLs and markup according to your application's policy. The splitter is not a sanitizer.

### Message parts and diagnostics

Every part exposes `index` (zero based), `target`, `limit`, `text`, `payload`, `start`, `end` and `diagnostics`. The half-open source intervals are consecutive and cover the original exactly once. Synthetic labels and reopened Markdown exist only in the outgoing text. Use the source intervals for reconstruction in formatted modes.

| Diagnostic | Meaning |
| --- | --- |
| `row-continued` | A row needs multiple parts. The splitter repeats a short key where possible and can fall back to raw fields. |
| `table-columns` | The number of cells differs from the header. Check the original row. |
| `table-empty` | A table header and delimiter had no rows. |
| `empty-fence` | An empty code block kept its original markers. |
| `unclosed-fence` | EOF arrived inside a code block with content. |
| `format-dropped` | Repeating a wrapper would break the budget or a safe boundary. Check the literal fallback. |
| `line-window` | An exceptionally long line used literal segmentation for markup outside the lookahead window. |
| `whitespace-only` | No visible text. Skip delivery if the destination rejects blank messages. |

Check diagnostics before delivery. A content error can occur after earlier messages have been delivered.

## Memory and performance

The engine retains a working message, a partial line, and limited structural context such as a table header or the active fence. The Markdown lookahead window is `max(512, 2 × limit + 64)` UTF-16 units. Long prose can leave earlier. A single `push` returns all parts made ready by that delta, so feed bounded deltas or use an iterator for large inputs. Holding the original string, collecting output, or keeping every preview costs additional memory.

[Measurements and reproduction instructions](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/PERFORMANCE.md) include plain prose, mixed Markdown and a 64 MiB input stream.

## Develop locally

```sh
npm ci --offline --ignore-scripts
npm test
npm run demo
npm run playground
npm run benchmark
npm run release:check
```

Open `docs/index.html` directly after regenerating the playground. Try 160 hotel rows, inspect each payload and replay a response in small deltas. The page makes no requests.

The release check installs the packed tarball in a fresh offline consumer, checks ESM and CommonJS imports, runs these JavaScript examples and performs an npm publication dry run. It does not publish. See [the release checklist](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/RELEASING.md).

## License

[ISC](https://github.com/D2ubleAA/chat-markdown-splitter/blob/main/LICENSE) © AlexGF
