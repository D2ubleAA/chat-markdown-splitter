// Check the actual npm tarball in a fresh offline project without accessing credentials.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const npm = process.env.npm_execpath
assert(npm, 'Run via npm run test:pack')
const artifacts = resolve('artifacts')
mkdirSync(artifacts, { recursive: true })
const raw = execFileSync(process.execPath, [npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', artifacts], { encoding: 'utf8' })
const result = JSON.parse(raw)
const pkg = Array.isArray(result) ? result[0] : result['chat-markdown-splitter']
const runtime = ['index.js', 'src/engine.js', 'src/inline.js', 'src/width.js', 'src/writer.js']
const files = ['LICENSE', 'README.md', 'package.json', 'index.d.ts', 'examples/telegram-pages.mjs', ...runtime]
assert.deepEqual(pkg.files.map(f => f.path).sort(), files.sort())
assert.equal(pkg.name, 'chat-markdown-splitter')
const code = Buffer.concat(runtime.map(f => readFileSync(f)))
const gzip = gzipSync(code, { level: 9 }).length
assert(gzip <= 8192, 'Runtime exceeds 8 KiB compressed')
assert(pkg.size <= 24576, 'Tarball exceeds 24 KiB')
const root = mkdtempSync(join(tmpdir(), 'markdown consumer '))
const run = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
try {
  writeFileSync(join(root, 'package.json'), '{"name":"offline-consumer","private":true}')
  run(npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--offline', join(artifacts, pkg.filename))
  const installed = join(root, 'node_modules', pkg.name)
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json')))
  assert.equal(manifest.license, 'ISC')
  assert.equal(manifest.version, pkg.version)
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies', 'bundleDependencies']) {
    assert(!Object.keys(manifest[key] ?? {}).length, 'Unexpected ' + key)
  }
  for (const file of files.filter(f => f !== 'package.json')) {
    assert.deepEqual(readFileSync(join(installed, file)), readFileSync(file), 'Contents changed for ' + file)
  }
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json')))
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/' + pkg.name])
  for (const mode of ['module', 'commonjs']) {
    const load = mode === 'module' ? 'import * as api from "chat-markdown-splitter"' : 'const api = require("chat-markdown-splitter")'
    run('--input-type=' + mode, '-e', load + '\n' + [
      'const {splitMessage, createMessageStream, limits} = api',
      'if (Object.keys(limits).length !== 5) throw Error("missing target")',
      'const input = "Name|Cost\\n---|---\\nPalm|**42**"',
      'const t = splitMessage(input, {target:"telegram"})[0]',
      'if (t.text !== "Name: Palm · Cost: 42" || t.payload.entities[0].length !== 2) throw Error("telegram")',
      'const s = createMessageStream({target:"slack"})',
      's.push("a & b")',
      'if (s.finish()[0].text !== "a &amp; b") throw Error("slack")',
      'if (splitMessage("x".repeat(2001), {target:"discord"}).length !== 2) throw Error("discord")'
    ].join('\n'))
  }
  run('--input-type=module', '-e', [
    "import { hotelPages, markdownPages, pagePayload } from './node_modules/chat-markdown-splitter/examples/telegram-pages.mjs'",
    "const pages = hotelPages(Array.from({ length: 11 }, () => ({ name:'Bay', price:99, walk:3 })))",
    "if (pagePayload(pages, 'v1').reply_markup.inline_keyboard[0][0].callback_data !== 'pg:v1:1') throw Error('button')",
    "if (markdownPages('🏨 **Bay**')[0].entities[0].offset !== 3) throw Error('entity')"
  ].join('\n'))
  const doc = readFileSync(join(installed, 'README.md'), 'utf8')
  const examples = Array.from(doc.matchAll(/^```js\n([\s\S]*?)^```/gm))
  assert(examples.length >= 3)
  for (const [, snippet] of examples) run('--input-type=module', '-e', snippet)
  console.log({ file: pkg.filename, bytes: pkg.size, runtimeBytes: code.length, gzipBytes: gzip, readmeExamples: examples.length })
} finally {
  rmSync(root, { recursive: true, force: true })
}
