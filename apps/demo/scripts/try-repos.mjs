// Opens GitHub repos in the demo (localhost:3000/<owner>/<repo>: clone, install, dev) and reports which ones run.
// `node scripts/try-repos.mjs owner/repo …` (or none for the repos in lib/tested-repos.json, which the home page
// lists); `--webkit`, `--timeout <s>`, `--base <demo URL>`, `--out <folder>`.
// REPOS.md tracks every repo we try: `--tracked` runs all of its repos, `--untested` those with no result yet in this
// browser, and `--record` writes each result into its Chrome or Safari column as it comes.
// Writes report.md, report.json and a screenshot per repo to test-results/try-repos/ (or --out). Needs `bun run demo` running.
import { chromium, webkit } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import tested from '../lib/tested-repos.json' with { type: 'json' }

const args = process.argv.slice(2)
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const timeout = Number(flag('--timeout') ?? 240) * 1000
const engine = args.includes('--webkit') ? webkit : chromium
const base = flag('--base') ?? 'http://localhost:3000'
const outFlag = flag('--out')
const out = outFlag ? new URL(`${outFlag.replace(/\/?$/, '/')}`, `file://${process.cwd()}/`) : new URL('../test-results/try-repos/', import.meta.url)
const repos = args.filter((a) => !a.startsWith('--'))
const tracking = new URL('../REPOS.md', import.meta.url)
const column = engine === webkit ? 'Safari' : 'Chrome'
if (args.includes('--tracked') || args.includes('--untested')) {
  repos.push(...trackedRows().filter((row) => args.includes('--tracked') || row[column] === 'untested').map((row) => row.Repo))
}
if (!repos.length) repos.push(...tested.repos.map((entry) => entry.repo))
mkdirSync(out, { recursive: true })

const ok = /first page in|Bundled in/
const broken = /exited with|didn't start|unavailable|No supported entry/i

async function attempt(browser, repo) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  const started = Date.now()
  let status = '', preview = '', result = 'timeout'
  try {
    await page.goto(`${base}/${repo}`)
    while (Date.now() - started < timeout) {
      await page.waitForTimeout(2000)
      status = (await page.locator('[role=status], [role=alert]').allInnerTexts().catch(() => [])).join(' · ')
      const frame = page.frames().find((f) => f !== page.mainFrame() && !/__repogo\/node\/runtime|loader/.test(f.url()) && f.parentFrame() === page.mainFrame())
      preview = frame ? await frame.evaluate(() => document.body?.innerText ?? '').catch(() => '') : ''
      if (broken.test(status)) { result = 'broke'; break }
      if (ok.test(status) && preview.trim()) { result = 'worked'; break }
      // A first page that answered 500 leaves the preview blank: that's a break, not a wait.
      if (ok.test(status) && /GET \S+ 5\d\d in/.test(await page.locator('[aria-label=Console] [role=log]').innerText().catch(() => ''))) { result = 'broke'; break }
    }
  } catch (error) { result = 'broke'; status ||= error.message }
  const seconds = Math.round((Date.now() - started) / 1000)
  const errors = await page.locator('[aria-label=Console] [data-level=error]').allInnerTexts().catch(() => [])
  const tail = await page.locator('[aria-label=Console] [role=log]').innerText().catch(() => '')
  // A custom 404 can contain a complete layout. Check the root document separately
  // from optional assets (e.g. a missing favicon) and keep the actual build error.
  const failedRoot = tail.match(/\bGET \/ [45]\d\d(?= in\b)/)
  if (result === 'worked' && failedRoot) {
    result = 'broke'
    errors.push(failedRoot[0])
  }
  const shot = `${repo.replace('/', '__')}.png`
  await page.screenshot({ path: new URL(shot, out).pathname }).catch(() => {})
  await context.close()
  // A page whose preview rendered Next's or Vite's error overlay still "answered", so say so.
  if (result === 'worked' && /Unhandled Runtime Error|Build Error|Internal Server Error|Failed to compile/i.test(preview)) result = 'broke'
  return { repo, result, seconds, status, preview: preview.slice(0, 300), errors: [...errors, ...pageErrors].slice(-10), console: tail.split('\n').slice(-25).join('\n'), shot }
}

const browser = await engine.launch()
const results = []
for (const repo of repos) {
  process.stdout.write(`${repo} … `)
  const r = await attempt(browser, repo)
  console.log(`${r.result} (${r.seconds} s) ${r.status.slice(0, 100)}`)
  results.push(r)
  if (args.includes('--record')) record(r)
}
await browser.close()

const md = [`# Repos in the runtime (${engine.name()} ${new Date().toISOString()})`, '',
  '| Repo | Result | Time | Status |', '|---|---|---|---|',
  ...results.map((r) => `| ${r.repo} | ${r.result} | ${r.seconds} s | ${r.status.replace(/\|/g, '/').slice(0, 140)} |`), '',
  ...results.filter((r) => r.result !== 'worked').flatMap((r) => [`## ${r.repo}: ${r.result}`, '', '```', ...r.errors, '---', r.console, '```', ''])]
writeFileSync(new URL('report.md', out), md.join('\n'))
writeFileSync(new URL('report.json', out), JSON.stringify(results, null, 2))
console.log(`\n${new URL('report.md', out).pathname}`)

// REPOS.md's table, as rows by column name.
function trackedRows() {
  const lines = readFileSync(tracking, 'utf8').split('\n').filter((line) => line.startsWith('| '))
  const names = lines[0].split('|').slice(1, -1).map((cell) => cell.trim())
  return lines.slice(1).map((line) => Object.fromEntries(line.split('|').slice(1, -1).map((cell, at) => [names[at], cell.trim()])))
}

// The first error that says why: not a warning, nor the demo's own "didn't start" or "exited with" that follows it.
function firstError(r) {
  const generic = /DeprecationWarning|didn't start|exited with|The server didn't|^\s*at /
  for (const error of r.errors) {
    const lines = error.replace(/^\d\d:\d\d:\d\d\n/, '').split('\n').filter((line) => line.trim() && !generic.test(line))
    const line = lines.find((text) => /error|Error|failed|Cannot|not /.test(text)) ?? lines[0]
    if (line) return line.trim()
  }
  return r.status.trim()
}

// A result in REPOS.md's column for this browser, with its date and the runtime's commit (`+wt` when the runtime's
// files have uncommitted changes); a repo not listed yet gets a row.
function record(r) {
  const root = new URL('../../../', import.meta.url).pathname
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  const commit = git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', 'packages/node', 'Sources/WebRuntime/Runtime') ? '+wt' : '')
  const why = r.result === 'worked' ? '' : `: ${firstError(r).replace(/\|/g, '/').slice(0, 120)}`
  const cell = `${r.result === 'worked' ? 'works' : r.result} (${r.seconds} s, ${new Date().toISOString().slice(0, 10)} @ ${commit})${why}`
  const text = readFileSync(tracking, 'utf8')
  const lines = text.split('\n')
  const header = lines.find((line) => line.startsWith('| Repo'))
  const names = header.split('|').slice(1, -1).map((name) => name.trim())
  const at = lines.findIndex((line) => line.startsWith(`| ${r.repo} |`))
  const cells = at < 0 ? names.map((name) => (name === 'Repo' ? r.repo : name === 'Chrome' || name === 'Safari' ? 'untested' : ''))
    : lines[at].split('|').slice(1, -1).map((value) => value.trim())
  cells[names.indexOf(column)] = cell
  const row = `| ${cells.join(' | ')} |`
  if (at < 0) lines.splice(lines.findLastIndex((line) => line.startsWith('| ')) + 1, 0, row)
  else lines[at] = row
  writeFileSync(tracking, lines.join('\n'))
}
