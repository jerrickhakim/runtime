// Writes src/xterm-css.ts: xterm.js's stylesheet as a string, which attachXterm adds to the page (xterm.ts), so a
// page needs no CSS import of its own. Run by `bun run build`, so it follows the xterm version installed. With
// --check, fails when the file differs from what's written.
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const out = path.join(root, 'src/xterm-css.ts')
const css = fs.readFileSync(path.join(root, 'node_modules/@xterm/xterm/css/xterm.css'), 'utf8')
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/@xterm/xterm/package.json'), 'utf8'))
const source = `// xterm.js ${version}'s css/xterm.css (MIT), written by scripts/xterm-css.mjs: don't edit it here.\nexport const xtermCSS = ${JSON.stringify(css)}\n`

if (process.argv.includes('--check')) {
  if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8') !== source) {
    console.error('src/xterm-css.ts is out of date; run `bun run build`')
    process.exit(1)
  }
} else {
  fs.writeFileSync(out, source)
}
