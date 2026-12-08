// How long a Vite example takes in the browser, from the demo running at http://localhost:3000 (`bun run dev`).
// Each run is a fresh Chrome profile. Prints each run and the medians as JSON.
//   node scripts/time-vite.mjs [example] [runs]             the bundler: the first build fetches the example's
//                                                            packages (cold), an edit rebuilds, and the page loaded
//                                                            again builds with them cached (warm); times are the
//                                                            bundler's (`bundle {json}`) and its page's load to built
//   node scripts/time-vite.mjs --runtime [example] [runs]  real Vite on the Node runtime (/bench/vite/<example>):
//                                                            the files handed over, npm install, npm run dev, the
//                                                            first page, then an edit and reload; cold, then again
//                                                            in the same profile, packages from the browser's cache
// Defaults: react-counter, 3 runs.
import { chromium } from '@playwright/test'

const runtime = process.argv.includes('--runtime')
const [example = 'react-counter', runs = '3'] = process.argv.slice(2).filter((arg) => arg !== '--runtime')
const origin = 'http://localhost:3000'

const results = []
for (let run = 0; run < Number(runs); run++) {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const result = runtime ? await timeRuntime(page) : await timeBundler(page)
  await browser.close()
  results.push(result)
  console.log(JSON.stringify({ run: run + 1, ...result }))
}

const median = (values) => (values.includes(null) ? null : values.sort((a, b) => a - b)[Math.floor(values.length / 2)])
console.log(JSON.stringify({ example, engine: runtime ? 'vite on the node runtime' : 'bundler', runs: Number(runs),
  median: Object.fromEntries(Object.keys(results[0]).map((key) => [key, median(results.map((one) => one[key]))])) }))

async function timeBundler(page) {
  const builds = []
  let bundler = null // the bundler frame's origin, from where it logs
  page.on('console', (message) => {
    if (!message.text().startsWith('bundle ')) return
    builds.push(JSON.parse(message.text().slice('bundle '.length)))
    bundler ??= new URL(message.location().url).origin
  })
  const built = (count) => until(page, () => builds[count - 1])
  await page.goto(`${origin}/examples/${example}`)
  const cold = await built(1)
  // Settled: the page may mount the example's frame again as it finishes loading, and a message to the frame
  // before then goes to one that's gone.
  await page.waitForLoadState('networkidle')
  // An edit as the editor hands one over, whatever the editor looks like: the files, posted to the bundler.
  // A page whose bundler gets its files from the editor rather than the site's files route has no files to read
  // here, and its rebuild isn't measured.
  const site = page.frames().find((frame) => frame.url().startsWith(bundler) && !frame.url().includes('/__repogo/'))
  const files = await site.evaluate(async () => {
    const response = await fetch('/__repogo/files')
    return response.ok ? response.json() : null
  })
  let edit = null
  if (files) {
    const source = Object.keys(files).filter((path) => /^\/src\/.*\.[jt]sx?$/.test(path)).sort()[0]
    files[source] += '\n'
    await page.evaluate(({ files, target }) => {
      const frame = [...document.querySelectorAll('iframe')].find((one) => one.src.startsWith(target))
      frame.contentWindow.postMessage({ type: 'repogo-files', files }, new URL(target).origin)
    }, { files, target: bundler })
    edit = await built(2)
  }
  await page.reload()
  const warm = await built(edit ? 3 : 2)
  return {
    coldBundleMS: cold.bundleMS, coldLoadToBuiltMS: cold.sinceLoadMS,
    warmBundleMS: warm.bundleMS, warmLoadToBuiltMS: warm.sinceLoadMS,
    rebuildMS: edit?.bundleMS ?? null, esbuildInitMS: cold.esbuildInitMS,
  }
}

// Times from the bench page's start: session made, packages installed, Vite listening, first page loaded.
async function timeRuntime(page) {
  const once = async () => {
    let logged = null
    const listener = (message) => {
      if (message.text().startsWith('vite-runtime ')) logged = JSON.parse(message.text().slice('vite-runtime '.length))
    }
    page.on('console', listener)
    await page.goto(`${origin}/bench/vite/${example}`)
    const timings = await until(page, () => logged, 120_000)
    page.off('console', listener)
    if (timings.error) throw new Error(timings.error)
    return timings
  }
  const breakdown = (prefix, one) => ({
    [`${prefix}InstallMS`]: one.installedMS - one.sessionMS,
    [`${prefix}ViteStartMS`]: one.viteReadyMS - one.installedMS,
    [`${prefix}LoadToFirstPageMS`]: one.firstPageMS,
  })
  const cold = await once()
  const warm = await once()
  return { ...breakdown('cold', cold), ...breakdown('warm', warm), warmPackagesFromCache: warm.packagesFromCache ?? 0,
    editToReloadMS: warm.editToReloadMS }
}

async function until(page, found, limit = 60_000) {
  for (let waited = 0; ; waited += 50) {
    const value = found()
    if (value) return value
    if (waited > limit) throw new Error(`Nothing within ${limit / 1000} s`)
    await page.waitForTimeout(50)
  }
}
