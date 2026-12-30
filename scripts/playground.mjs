// Produce an offline, single-file demo using only this repository's JS.
import { Script } from 'node:vm'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const files = ['src/width.js', 'src/inline.js', 'src/writer.js', 'src/engine.js', 'index.js']
const buttons = readFileSync('examples/telegram-pages.mjs', 'utf8')
  .match(/^export (function pagePayload\([^]*?^\})/m)
if (!buttons) throw Error('Missing Telegram page renderer')
const js = files.map(f => readFileSync(f, 'utf8')
  .replace(/^(?:import .*|export \{.*\} from .*)\n/gm, '')
  .replace(/^export /gm, '')
  .trim()).concat(buttons[1]).join('\n\n')
const template = readFileSync('examples/playground.html', 'utf8')
if (/<\/script\b/i.test(js)) throw Error('Unexpected script tag in runtime')
mkdirSync('docs', { recursive: true })
const html = template.replace('// @runtime', () => js)
new Script(html.split('<script type="module">')[1].split('</script>')[0])
writeFileSync('docs/index.html', html)
console.log('Open docs/index.html in your browser. The demo works offline.')
