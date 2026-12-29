// Budgets and offsets are UTF-16 code units. Only invoke ICU near a non-ASCII cut.
let graphemes
const special = /[&<>]/
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
export const escape = s => special.test(s) ? s.replace(/[&<>]/g, c => escapes[c]) : s

function snap(s, at) {
  if (at <= 0 || at >= s.length) return at
  if (s.charCodeAt(at - 1) < 128 && s.charCodeAt(at) < 128) {
    return s[at - 1] === '\r' && s[at] === '\n' ? at - 1 : at
  }
  graphemes ??= new Intl.Segmenter('en', { granularity: 'grapheme' })
  return graphemes.segment(s).containing(at).index
}

// A combining mark can attach to markup itself (e.g. the * keycap).
// Check both sides if an overflowing line would be split between tokens.
export function safeAtoms(s, atoms) {
  if (!atoms || !/[^\x00-\x7f]/.test(s)) return true
  let at = 0, segments
  for (const atom of atoms) {
    at += atom.raw.length
    if (at === s.length || (s.charCodeAt(at - 1) < 128 && s.charCodeAt(at) < 128)) continue
    graphemes ??= new Intl.Segmenter('en', { granularity: 'grapheme' })
    segments ??= graphemes.segment(s)
    if (segments.containing(at).index !== at) return false
  }
  return true
}

// Return a source offset, never an offset into an encoded entity.
export function fit(s, space, encode = false, soft = true) {
  let n = Math.min(space, s.length)
  if (encode && special.test(s.slice(0, n))) {
    for (let i = 0; i < n; i++) {
      const c = s.charCodeAt(i)
      if (c === 38 || c === 60 || c === 62) {
        space -= c === 38 ? 4 : 3
        if (space <= i) { n = i; break }
        n = Math.min(n, space)
      }
    }
  }
  if (n === s.length) return n
  n = snap(s, n)
  if (soft) {
    const floor = n - (n >> 2)
    for (let i = n - 1; i >= floor; i--) {
      const c = s.charCodeAt(i)
      if (c === 32 || c === 9 || c === 10) {
        const word = snap(s, i + 1)
        if (word) return word
      }
    }
  }
  return n
}

export function checked(value, max, name) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new RangeError(name + ' must be an integer from 1 to ' + max)
  }
  return value
}

export function oversized(pos) {
  throw new RangeError('A single grapheme or escape exceeds the limit at UTF-16 offset ' + pos)
}
