import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'
import { readFileSync, readdirSync } from 'node:fs'
import { cpus } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createMessageStream, splitMessage } from '../index.js'

const MiB = 1024 ** 2
const sources = ['index.js', ...readdirSync('src').sort().map(f => 'src/' + f)]
const code = Buffer.concat(sources.map(f => readFileSync(f)))
console.log(process.version, process.platform, process.arch, cpus()[0]?.model)
console.log('Runtime JS (concatenated):', code.length, 'bytes raw,', gzipSync(code, { level: 9 }).length, 'gzip -9')
const prose = 'A room for two, within walking distance of Central Station. Breakfast included.\n'
const mixed = '# Hotels\n\n| Name | Price | From station |\n|---|---|---|\n' +
  '| **H42** | €122 | 2 km |\n'.repeat(14) + '\n' +
  '> _Update_ for 👨🏽‍💻: [details](https://example.org/hotel).\n\n' +
  '```ts\nconst valid = guests > 1 && guests < 6\n```\n'
if (!process.argv.includes('--memory')) runTimings()
else runMemory()

function runTimings() {
  const rows = []
  for (const [label, unit, target] of [
    ['Long ASCII', 'x', 'telegram'],
    ['Prose', prose, 'telegram'],
    ['Mixed', mixed, 'telegram'],
    ['Mixed', mixed, 'discord'],
    ['Mixed', mixed, 'slack'],
    ['Mixed', mixed, 'slack-stream']
  ]) {
    const options = { target }
    for (const size of [1024, 102400, MiB]) {
      const s = unit.repeat(Math.ceil(size / unit.length)).slice(0, size).replace(/[\ud800-\udbff]$/, ' ')
      const count = Buffer.byteLength(s)
      const repeats = Math.max(1, Math.floor(102400 / size))
      const times = []
      let messages = 0
      for (let i = 0; i < 9; i++) {
        const t = performance.now()
        for (let j = 0; j < repeats; j++) messages = splitMessage(s, options).length
        if (i > 1) times.push((performance.now() - t) / repeats)
      }
      const ms = times.sort((a, b) => a - b)[3]
      rows.push({ label, target, bytes: count, messages, 'median ms': +ms.toFixed(3), 'MiB/s': +(count * 1000 / MiB / ms).toFixed(1) })
    }
}
console.table(rows)
execFileSync(process.execPath, ['--expose-gc', '--max-old-space-size=32', fileURLToPath(import.meta.url), '--memory'], { stdio: 'inherit' })
}

function runMemory() {

  // Generate 64 MiB from a single reusable string. Never collect the answers.
  // Sample retained JS heap after GC separately from process memory.
  const stream = createMessageStream({ target: 'telegram' })
  const block = prose.repeat(54).slice(0, 4096)
  assert.equal(block.length, 4096)
  const loops = 64 * MiB / block.length
  let peakPending = 0, processed = 0, sent = 0
  global.gc()
  const before = process.memoryUsage().heapUsed
  let peak = before
  const start = performance.now()
  for (let i = 0; i < loops; i++) {
    const { ready, pending } = stream.push(block)
    for (const p of ready) { processed = p.end; sent++ }
    peakPending = Math.max(peakPending, pending.length)
    if (i % 1024 === 1023) {
      global.gc()
      peak = Math.max(peak, process.memoryUsage().heapUsed)
    }
}
for (const part of stream.finish()) { processed = part.end; sent++ }
assert.equal(processed, loops * block.length)
console.log({
  bytes: processed, messages: sent, msWithSampling: Math.round(performance.now() - start),
  peakPendingUTF16: peakPending, maxSampledHeapIncreaseKiB: Math.round((peak - before) / 1024),
  processHighWaterRSSMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1)
})
}
