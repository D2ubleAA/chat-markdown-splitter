/** Default UTF-16 budgets, measured on the final wire text. */
export declare const limits: Readonly<{
  telegram: 4096
  discord: 2000
  slack: 4000
  'slack-stream': 12000
  plain: 4096
}>

export type Target = keyof typeof limits

export type Diagnostic =
  | 'row-continued'
  | 'table-columns'
  | 'table-empty'
  | 'empty-fence'
  | 'unclosed-fence'
  | 'line-window'
  | 'format-dropped'
  | 'whitespace-only'

export interface TelegramEntity {
  type: 'bold' | 'italic' | 'strikethrough' | 'spoiler' | 'code' | 'pre' | 'text_link' | 'blockquote'
  /** Relative to this message, in UTF-16 code units. */
  offset: number
  length: number
  language?: string
  url?: string
}

export interface Payloads {
  telegram: { text: string; entities: TelegramEntity[] }
  discord: { content: string; allowed_mentions: { parse: []; replied_user: false } }
  slack: { text: string; mrkdwn: true; parse: 'none'; unfurl_links: false; unfurl_media: false }
  'slack-stream': { markdown_text: string }
  plain: { text: string }
}

export type Options<T extends Target = Target> = T extends Target ? {
  /** Lower the service budget, or choose 1–65536 for plain text. */
  limit?: number
  /** Convert Markdown tables to labeled rows, or keep the source layout. */
  tables?: T extends 'plain' ? 'preserve' : 'records' | 'preserve'
} & (T extends 'plain' ? { target?: T } : { target: T }) : never

export type MessagePart<T extends Target = Target> = T extends Target ? {
  readonly index: number
  readonly target: T
  /** Half-open range in the original UTF-16 string, including any consumed markup. */
  readonly start: number
  readonly end: number
  readonly limit: number
  readonly text: string
  readonly payload: Payloads[T]
  readonly diagnostics: Diagnostic[]
} : never

export interface MessageStream<T extends Target = Target> {
  /** Uncommitted original Markdown. Never send this as a final message. */
  readonly pending: string
  push(delta: string): { ready: MessagePart<T>[]; pending: string }
  /** Commit the tail. Further calls return an empty array. */
  finish(): MessagePart<T>[]
}

type Source<T> = Iterable<T> | AsyncIterable<T>
type Selected<O> = O extends { target: infer T extends Target } ? T : 'plain'

export declare function splitMessage<O extends Options | undefined = undefined>(
  markdown: string, options?: O
): MessagePart<Selected<O>>[]
export declare function createMessageStream<O extends Options | undefined = undefined>(
  options?: O
): MessageStream<Selected<O>>
export declare function iterateMessages<O extends Options | undefined = undefined>(
  markdown: string, options?: O
): Generator<MessagePart<Selected<O>>, void, unknown>
export declare function streamMessages<O extends Options | undefined = undefined>(
  input: Source<string>, options?: O
): AsyncGenerator<MessagePart<Selected<O>>, void, unknown>

export type SlackFrame = {
  /** Cumulative UTF-16 count on the current native stream. */
  used: number
} & ({
  method: 'chat.startStream' | 'chat.appendStream'
  payload: { markdown_text: string }
} | {
  method: 'chat.stopStream'
  payload: Record<string, never>
})

export declare function slackFrames(
  parts: Source<MessagePart<'slack-stream'>>,
  options?: { frameSize?: number; used?: number }
): AsyncGenerator<SlackFrame, void, unknown>
