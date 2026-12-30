// Copy this example into your bot. No token, network request or SDK import here.
import { iterateMessages } from 'chat-markdown-splitter'

// Finished Markdown already has page boundaries and page-relative entities.
export function markdownPages(markdown, limit = 800) {
  const pages = []
  for (const { payload } of iterateMessages(markdown, { target: 'telegram', limit })) {
    if (payload.text.trim()) pages.push(payload)
  }
  return pages
}

// For structured data, keep the heading on each screen. Hotel names are plain
// values, even if they contain Markdown. Ten is a target, never a length guarantee.
export function hotelPages(hotels, size = 10, limit = 4096) {
  const heading = 'Hotel | Price | Walk\n'
  const budget = limit - heading.length
  if (!Number.isSafeInteger(size) || size < 1 || !Number.isInteger(limit) ||
      limit > 4096 || budget < 2) throw new RangeError('Invalid page size or length')
  const pages = []
  let body = '', count = 0
  function flush() {
    if (body) pages.push({ text: heading + body, entities: [] })
    body = ''
    count = 0
  }
  const cell = value => String(value).replace(/[\r\n]+/g, ' ')
  for (const { name, price, walk } of hotels) {
    const row = cell(name) + ' | €' + cell(price) + ' | ' + cell(walk) + ' min'
    if (count === size || (count && body.length + 1 + row.length > budget)) flush()
    if (row.length > budget) {
      // Preserve the text of even one exceptionally long row, without parsing it.
      for (const { text } of iterateMessages(row, { target: 'plain', limit: budget })) {
        pages.push({ text: heading + text, entities: [] })
      }
    } else {
      body += (count ? '\n' : '') + row
      count++
    }
  }
  flush()
  return pages
}

// Keep keys ASCII so character and UTF-8 byte counts agree. The number in
// callback_data is the zero-based destination, independent of the current page.
export function pagePayload(pages, key, index = 0) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= pages.length) {
    throw new RangeError('Page out of range')
  }
  const payload = pages[index]
  if (pages.length === 1) return payload
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]+$/.test(key) ||
      ('pg:' + key + ':' + (pages.length - 1)).length > 64) {
    throw new RangeError('Use a short ASCII key for this result set')
  }
  const row = []
  const button = (text, dest) => row.push({ text, callback_data: 'pg:' + key + ':' + dest })
  if (index > 0) button('‹ ' + index + '/' + pages.length, index - 1)
  if (index + 1 < pages.length) button((index + 2) + '/' + pages.length + ' ›', index + 1)
  // Putting the destinations on buttons keeps every entity offset intact.
  return { ...payload, reply_markup: { inline_keyboard: [row] } }
}

// Register once with node-telegram-bot-api v2. Public lists have a stable key
// and order. Private searches are scoped to one user and one ordinary message.
export function installPager(bot, catalog = new Map(), { ttl = 300_000, capacity = 64 } = {}) {
  if (![ttl, capacity].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new RangeError('Use a positive lifetime and capacity')
  }
  const views = new Map()
  const pending = new Map()

  function prune() {
    const now = Date.now()
    for (const [key, view] of views) if (view.expires <= now) views.delete(key)
  }

  bot.on('callback_query', async (ctx, next) => {
    const q = ctx.callbackQuery
    if (!q.data?.startsWith('pg:')) return next()
    // Start answering immediately. Preserve tap order even if the second
    // acknowledgement reaches Telegram first.
    const ack = ctx.answerCallbackQuery()
    const match = q.data.length <= 64 && /^pg:([A-Za-z0-9_-]+):(0|[1-9]\d*)$/.exec(q.data)
    const message = q.message
    if (!match || !message?.date) return ack
    const [, key, raw] = match
    const index = Number(raw)
    const id = message.chat.id + ':' + message.message_id
    const prior = pending.get(id)
    const edit = Promise.allSettled([ack, prior]).then(async ([answered]) => {
      if (answered.status === 'rejected') throw answered.reason
      prune()
      const view = views.get(key)
      if (view && (view.user !== q.from.id || view.message !== id)) return
      const pages = view?.pages ?? catalog.get(key)
      if (!pages || !Number.isSafeInteger(index) || index >= pages.length) return
      try {
        await ctx.editMessageText(pagePayload(pages, key, index))
      } catch (error) {
        // Telegram rejects identical edits after a double tap.
        if (error?.errorCode !== 400 || !/message is not modified/i.test(error.description)) throw error
      }
    })
    pending.set(id, edit)
    try { await edit } finally {
      if (pending.get(id) === edit) pending.delete(id)
    }
  })

  // Only for personalized results. The caller decides which pages to keep.
  return async function sendResults(chat, user, pages) {
    if (!pages.length) return
    if (!Number.isSafeInteger(chat) || !Number.isSafeInteger(user)) {
      throw new TypeError('Expected numeric chat and user IDs')
    }
    let key
    do { key = globalThis.crypto.randomUUID() } while (catalog.has(key) || views.has(key))
    const result = await bot.api.sendMessage({ chat_id: chat, ...pagePayload(pages, key) })
    if (pages.length > 1) {
      prune()
      while (views.size >= capacity) views.delete(views.keys().next().value)
      views.set(key, { user, pages, message: chat + ':' + result.message_id, expires: Date.now() + ttl })
    }
    return result
  }
}
