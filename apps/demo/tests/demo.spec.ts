import { replaceCode } from './edit'
import { readFileSync } from 'node:fs'
import { expect, test, type FrameLocator, type Page } from '@playwright/test'

// The example page frames http://<name>.localhost:3000, and boot.js runs the built app in a frame inside that.
function app(page: Page): FrameLocator {
  return page.frameLocator('.preview iframe').frameLocator('iframe')
}

test('the home page lists the examples', async ({ page }) => {
  await page.goto('/')
  for (const name of ['express', 'hono', 'nest', 'next-app', 'react-counter', 'tailwind', 'vue', 'svelte', 'svelte-5', 'sveltekit', 'nuxt', 'astro', 'websocket']) {
    await expect(page.getByRole('button', { name: `Run ${name}`, exact: true })).toBeVisible()
  }
})

// Run starts the example in a panel beside the page, framed from /embed/<name>: here SvelteKit, on the Node runtime.
test('a project runs in a panel on the home page', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Run sveltekit', exact: true }).click()
  const embed = page.frameLocator('iframe[title="sveltekit running"]')
  await expect(embed.frameLocator('iframe[title="sveltekit"]').getByRole('heading', { name: 'SvelteKit in the browser' })).toBeVisible({ timeout: 120_000 })
  await page.getByRole('button', { name: 'Stop sveltekit', exact: true }).click()
  await expect(page.locator('iframe[title="sveltekit running"]')).toHaveCount(0)
})

// Svelte 5's runes in a component and in a .svelte.ts module (compiled with compileModule), a snippet with a typed
// parameter (TypeScript in the markup), $bindable props and event attributes, all through the bundler.
test('svelte-5 runs runes, snippets and a .svelte.ts module in the bundler', async ({ page }) => {
  await page.goto('/examples/svelte-5')
  await app(page).getByRole('button', { name: 'Count 0' }).click()
  await expect(app(page).getByText('doubled is 2')).toBeVisible()
  await app(page).getByPlaceholder('Something to do').fill('Ship it')
  await app(page).getByRole('button', { name: 'Add' }).click()
  await expect(app(page).getByRole('listitem')).toHaveCount(4)
  await app(page).getByRole('checkbox').first().check()
  await expect(app(page).getByRole('heading', { level: 2, name: /Todos 3 left/ })).toBeVisible()
  await app(page).getByRole('textbox', { name: 'Panel title' }).nth(1).fill('My list')
  await expect(app(page).getByRole('heading', { level: 2, name: /^My list/ })).toBeVisible()
})

test('react-counter builds, renders and counts', async ({ page }) => {
  await page.goto('/examples/react-counter')
  const button = app(page).getByRole('button', { name: 'Count 0' })
  await expect(button).toBeVisible()
  await button.click()
  await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
})

test('the demo page cannot read the example frame', async ({ page }) => {
  await page.goto('/examples/react-counter')
  await expect(app(page).getByRole('button', { name: 'Count 0' })).toBeVisible()
  const access = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('.preview iframe')!
    try {
      return frame.contentWindow!.document.body ? 'read' : 'empty'
    } catch (error) {
      return (error as Error).name
    }
  })
  expect(access).toBe('SecurityError')
  expect(await page.evaluate(() => document.querySelector<HTMLIFrameElement>('.preview iframe')!.contentDocument))
    .toBeNull()
})

test('Reload builds the example again', async ({ page }) => {
  await page.goto('/examples/react-counter')
  await app(page).getByRole('button', { name: 'Count 0' }).click()
  await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(app(page).getByRole('button', { name: 'Count 0' })).toBeVisible()
})

test('tailwind applies utility classes', async ({ page }) => {
  await page.goto('/examples/tailwind')
  const button = app(page).getByRole('button', { name: 'Count 0' })
  await expect(button).toBeVisible()
  // px-6 is 1.5rem, rounded-xl is 0.75rem: neither is a browser default.
  await expect(button).toHaveCSS('padding-left', '24px')
  await expect(button).toHaveCSS('border-top-left-radius', '12px')
})

for (const name of ['vue', 'svelte']) {
  test(`${name} builds, renders and counts`, async ({ page }) => {
    await page.goto(`/examples/${name}`)
    await app(page).getByRole('button', { name: 'Count 0' }).click()
    await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  })
}

// The demo page runs the example with @repogo/runtime: a hidden session page on the example's origin, made from
// the files the page hands over, `npm run dev`, and the app in the preview frame. The counter stays disabled until
// React hydrates.
const nextApp = (page: Page) => page.frameLocator('.preview iframe[title="next-app"]')
const sessionPage = (page: Page) => page.frames().find((frame) => frame.url().endsWith('/__repogo/node/runtime/session.html'))!

test('next-app runs next dev in the browser, renders and hydrates', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/examples/next-app')
  await expect(nextApp(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })
  // Tailwind compiled the utilities the sources use (bg-sky-600, rounded-lg) in the runtime. Before the click: the
  // pointer resting on the button after it turns it hover:bg-sky-500.
  const button = nextApp(page).getByRole('button', { name: 'Count 0', disabled: false })
  await expect(button).toHaveCSS('background-color', /^oklch\(0\.588 0\.158 241\.966/)
  await expect(button).toHaveCSS('border-radius', '8px')
  await button.click()
  await expect(nextApp(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('first page in')
  // Light and dark follow the system (Tailwind's dark: variants), the Open Graph image too.
  const heading = nextApp(page).getByRole('heading', { name: 'Next.js in the browser' })
  await expect(heading).toHaveCSS('color', /^oklch\(0\.21 0\.006 285\.88/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(heading).toHaveCSS('color', /^oklch\(0\.967 0\.001 286\.37/)
  await expect(nextApp(page).locator('section').first()).toHaveCSS('background-color', /^oklch\(0\.21 0\.006 285\.88/)
  const image = nextApp(page).getByRole('img', { name: 'Open Graph image: Count 1' })
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.currentSrc)).toContain('theme=dark')
})

// Nothing reads the sources from disk: NodeFS refuses anything outside node_modules. An edit in the page's editor,
// saved, reaches the session and shows when the app reloads; the file on disk doesn't change. The edit uses a class
// nothing else does, so Tailwind has to scan it again.
test('next-app runs on the files the page holds, and an edit saved in the editor shows', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/next-app')
  await expect(nextApp(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })

  const refused = await sessionPage(page).evaluate(async () => (await fetch('/__repogo/node/fs/read?path=/app/page.tsx')).status)
  expect(refused).toBe(403)

  const editor = page.getByRole('textbox', { name: 'app/page.tsx', exact: true })
  // From the example on disk: CodeMirror renders only the lines in view, so the editor's text can be partial.
  const source = readFileSync(new URL('../examples/next-app/app/page.tsx', import.meta.url), 'utf8')
  expect(source).toContain('Next.js in the browser')
  await replaceCode(editor, source.replace('Next.js in the browser', 'Edited in the browser').replace('text-3xl font-bold', 'text-3xl font-bold text-rose-600'))
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
  await editor.press('ControlOrMeta+s')
  await expect(page.getByRole('status')).toContainText('saved app/page.tsx')
  await expect(nextApp(page).getByRole('heading', { name: 'Edited in the browser' })).toBeVisible({ timeout: 60_000 })
  await expect(nextApp(page).getByRole('heading', { name: 'Edited in the browser' })).toHaveCSS('color', 'oklch(0.586 0.253 17.585)')
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled()
  expect(readFileSync(new URL('../examples/next-app/app/page.tsx', import.meta.url), 'utf8')).toContain('Next.js in the browser')
})

// A Vite example's bundler takes the saved files from the page and rebuilds; Reload keeps the saved edits.
test('react-counter rebuilds with an edit saved in the editor, and keeps it on reload', async ({ page }) => {
  await page.goto('/examples/react-counter?file=%2Fsrc%2FApp.tsx')
  await expect(app(page).getByRole('heading', { name: 'React in the browser' })).toBeVisible()
  const editor = page.getByRole('textbox', { name: 'src/App.tsx', exact: true })
  // From the example on disk: CodeMirror renders only the lines in view, so the editor's text can be partial.
  await replaceCode(editor, readFileSync(new URL('../examples/react-counter/src/App.tsx', import.meta.url), 'utf8').replace('<h1>React in the browser</h1>', '<h1>Edited counter</h1>'))
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(app(page).getByRole('heading', { name: 'Edited counter' })).toBeVisible()
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(app(page).getByRole('heading', { name: 'Edited counter' })).toBeVisible()
  await page.reload()
  await expect(app(page).getByRole('heading', { name: 'Edited counter' })).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'react-counter Local sample' })).toBeVisible()
})

// While the demo page runs it, the example's own address shows it in a tab of its own; without a session it says
// where to open it.
test('next-app\'s address shows the running app in another tab, and says where to run it otherwise', async ({ page, context }) => {
  test.setTimeout(180_000)
  const alone = await context.newPage()
  await alone.goto('http://next-app.localhost:3000/')
  await expect(alone.getByRole('link', { name: 'open it there' })).toBeVisible()

  await page.goto('/examples/next-app')
  await expect(nextApp(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })
  await alone.reload()
  await expect(alone.getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 60_000 })
})

// Express, Hono and NestJS install their packages in the browser (`npm install`, from bun.lock, through the registry;
// never NodeFS), then run as their `dev` scripts say (`node src/index.js`, `node src/index.ts`, `node src/main.ts`,
// whose decorators compile with the project's own TypeScript) on the Node runtime: the page posts through the
// server's own API and lists what it kept. A saved edit to the server restarts it.
for (const [name, entry] of [['express', 'src/index.js'], ['hono', 'src/index.ts'], ['nest', 'src/todos.service.ts']]) {
  test(`${name} installs and runs its server in the browser, answers its API, and restarts with an edit`, async ({ page, context }) => {
    test.setTimeout(120_000)
    const requested: string[] = []
    context.on('request', (request) => requested.push(request.url()))
    await page.goto(`/examples/${name}?file=${entry}`)
    const server = page.frameLocator(`.preview iframe[title="${name}"]`)
    // Loaded: the page's script handles the form once it has run; a submit before then reloads the page.
    const loaded = async () => {
      await expect(server.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 })
      await (await page.locator(`.preview iframe[title="${name}"]`).elementHandle())!.contentFrame().then((frame) => frame!.waitForLoadState('load'))
    }
    await loaded()
    const todos = server.getByRole('list', { name: 'Todos' })
    await server.getByPlaceholder('Something to do').fill('hello from the test')
    await server.getByRole('button', { name: 'Add' }).click()
    await expect(todos.getByRole('listitem').filter({ hasText: 'hello from the test' })).toHaveCount(1)
    expect(requested.filter((url) => url.includes('/__repogo/node/fs/'))).toEqual([])
    expect(requested.some((url) => url.startsWith('https://registry.npmjs.org/'))).toBe(true)

    const editor = page.getByRole('textbox', { name: entry, exact: true })
    // From the example on disk: CodeMirror renders only the lines in view, so the editor's text can be partial.
    const original = readFileSync(new URL(`../examples/${name}/${entry}`, import.meta.url), 'utf8')
    await replaceCode(editor, original.replace('text: text.trim()', 'text: text.trim().toUpperCase()'))
    // The status still says "started in" from the first run, so wait for the restart to take the old frame away.
    const before = await page.locator(`.preview iframe[title="${name}"]`).elementHandle()
    await editor.press('ControlOrMeta+s')
    await expect.poll(() => before!.evaluate((frame) => frame.isConnected)).toBe(false)
    await expect(page.getByRole('status')).toContainText('started in')
    await loaded()
    await server.getByPlaceholder('Something to do').fill('after the edit')
    await server.getByRole('button', { name: 'Add' }).click()
    await expect(todos.getByRole('listitem').filter({ hasText: 'AFTER THE EDIT' })).toHaveCount(1)
  })
}

test('the site routes reject unknown examples and paths outside the example', async ({ request }) => {
  expect((await request.get('http://nope.localhost:3000/')).status()).toBe(404)
  expect((await request.get('http://react-counter.localhost:3000/..%2f..%2fpackage.json')).status()).toBe(404)
  expect((await request.get('http://react-counter.localhost:3000/.gitignore')).status()).toBe(404)
  expect((await request.get('/site/react-counter')).status()).toBe(404)
})

test('the files route returns the sources the bundler reads', async ({ request }) => {
  const response = await request.get('http://react-counter.localhost:3000/__repogo/files')
  const files = await response.json()
  expect(Object.keys(files).sort()).toEqual([
    '/index.html',
    '/package.json',
    '/src/App.tsx',
    '/src/index.css',
    '/src/main.tsx',
    '/tsconfig.json',
    '/vite.config.ts',
  ])
})


test('workspace splits 50/50 with a draggable divider; a phone pages between files, a file and the preview', async ({ page }) => {
  await page.goto('/examples/react-counter')
  await app(page).getByRole('button', { name: 'Count 0' }).click()
  const editor = page.getByRole('region', { name: 'Editor' })
  const preview = page.getByRole('region', { name: 'Preview' })
  await expect(page.getByRole('textbox', { name: 'src/App.tsx', exact: true })).toBeVisible()
  const [left, right] = [(await editor.boundingBox())!, (await preview.boundingBox())!]
  expect(Math.abs(left.width - right.width)).toBeLessThanOrEqual(1)
  expect(right.x).toBeGreaterThan(left.x + left.width)
  const divider = page.getByRole('separator', { name: 'Resize editor' })
  const box = (await divider.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x - 150, box.y + box.height / 2)
  await page.mouse.up()
  expect(Number(await divider.getAttribute('aria-valuenow'))).toBeLessThan(50)
  await divider.dblclick()
  await expect(divider).toHaveAttribute('aria-valuenow', '50')

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(divider).toBeHidden()
  await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  await page.getByRole('tab', { name: 'Editor', exact: true }).click()
  const files = page.getByRole('navigation', { name: 'Files' })
  await expect(files.getByRole('button', { name: 'App.tsx' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'src/App.tsx', exact: true })).toBeHidden()
  await files.getByRole('button', { name: 'Back to react-counter' }).click()
  await files.getByRole('button', { name: /^src/ }).click()
  await files.getByRole('button', { name: 'main.tsx' }).click()
  await expect(page.getByRole('textbox', { name: 'src/main.tsx', exact: true })).toBeVisible()
  await expect(files).toBeHidden()
  await page.getByRole('button', { name: 'Back to files' }).click()
  await expect(files.getByRole('button', { name: 'main.tsx' })).toBeVisible()
  await page.getByRole('button', { name: 'Show preview' }).click()
  await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back to projects' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

// Nuxt's dev server watches its files: a save reaches it through the session, and Vite's HMR updates the page in
// place (the same document, the counter's state kept), where a plain Node server starts again.
test('nuxt takes an edit saved in the editor through HMR, without starting again', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/nuxt?file=app%2Fpages%2Findex.vue')
  const app = page.frameLocator('.preview iframe[title="nuxt"]')
  await expect(app.getByRole('heading', { name: 'Nuxt in the browser' })).toBeVisible({ timeout: 200_000 })
  // The session's own page is on the same origin; the app's frame is the other one.
  const frame = () => page.frames().find((one) => one.url().includes('nuxt--node') && !one.url().includes('/__repogo/'))!
  await expect.poll(() => frame().evaluate(() => Boolean((document.querySelector('#__nuxt') as { __vue_app__?: unknown } | null)?.__vue_app__)),
    { timeout: 60_000 }).toBe(true)
  await app.getByRole('button', { name: 'Count 0' }).click()
  await expect(app.getByRole('button', { name: 'Count 1' })).toBeVisible()
  const loaded = await frame().evaluate(() => performance.timeOrigin)

  const editor = page.getByRole('textbox', { name: 'app/pages/index.vue', exact: true })
  const original = readFileSync(new URL('../examples/nuxt/app/pages/index.vue', import.meta.url), 'utf8')
  await replaceCode(editor, original.replace('Nuxt in the browser', 'Edited Nuxt'))
  await editor.press('ControlOrMeta+s')
  await expect(app.getByRole('heading', { name: 'Edited Nuxt' })).toBeVisible({ timeout: 60_000 })
  expect(await frame().evaluate(() => performance.timeOrigin)).toBe(loaded)
  await expect(app.getByRole('button', { name: 'Count 1' })).toBeVisible()
})
