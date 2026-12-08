import { expect, test } from '@playwright/test'

// Real Vite on the Node runtime: the bench page hands react-counter's files to a session, installs its packages
// from bun.lock through the registry, runs `npm run dev` (Vite 7, with esbuild and Rollup as WebAssembly), shows
// the app, then saves an edit and reloads. It logs its times as `vite-runtime {json}`.
test('real Vite runs react-counter on the Node runtime, and serves an edit', async ({ page }) => {
  test.setTimeout(150_000)
  let timings: Record<string, number | string> | null = null
  page.on('console', (message) => {
    if (message.text().startsWith('vite-runtime ')) timings = JSON.parse(message.text().slice('vite-runtime '.length))
  })
  await page.goto('/bench/vite/react-counter')
  const app = page.frameLocator('iframe[title="react-counter"]')
  // Done: the page has saved its edit and reloaded the app, so a click now isn't lost to that reload.
  await expect.poll(() => timings, { timeout: 120_000 }).not.toBeNull()
  await expect(app.getByRole('heading', { name: 'React in the browser' })).toBeVisible()
  await app.getByRole('button', { name: 'Count 0' }).click()
  await expect(app.getByRole('button', { name: 'Count 1' })).toBeVisible()
  expect(timings).not.toHaveProperty('error')
  expect(timings).toHaveProperty('editToReloadMS')
  await expect(page.getByRole('log')).toContainText('VITE v7')
})

// Frameworks built on Vite, which the bundler can't run: each starter at its latest, on Vite 7, and SvelteKit 3's
// `sv create` demo as it comes and Astro 7, on Vite 8, on a cross-origin isolated page: Rolldown's WebAssembly threads
// share memory, and Astro's compiler is napi-rs WebAssembly too.
for (const [name, text, query = ''] of [['react-router', 'React Router in the browser'], ['tanstack-router', 'TanStack Router in the browser'],
  ['sveltekit', 'SvelteKit in the browser'], ['sveltekit-3', 'SvelteKit 3 in the browser', '?isolated=1'],
  ['astro', 'Astro in the browser', '?isolated=1']]) {
  test(`${name} runs on real Vite on the Node runtime`, async ({ page }) => {
    test.setTimeout(180_000)
    let timings: Record<string, number | string> | null = null
    page.on('console', (message) => {
      if (message.text().startsWith('vite-runtime ')) timings = JSON.parse(message.text().slice('vite-runtime '.length))
    })
    await page.goto(`/bench/vite/${name}${query}`)
    await expect(page.frameLocator(`iframe[title="${name}"]`).getByText(text)).toBeVisible({ timeout: 150_000 })
    await expect.poll(() => timings, { timeout: 60_000 }).not.toBeNull()
    expect(timings).not.toHaveProperty('error')
  })
}

// SvelteKit 3 as the demo opens it: its page reloads itself cross-origin isolated (Vite 8's Rolldown runs in threads
// that share memory), and the runtime gives it real threads over files a worker of their own holds.
test('sveltekit-3 opens isolated on its example page, renders, hydrates and answers its endpoints', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/sveltekit-3')
  await expect(page).toHaveURL(/isolated=1/)
  const app = page.frameLocator('.preview-app iframe:not([data-repogo-loader])')
  await expect(app.getByRole('heading', { name: 'SvelteKit 3 in the browser' })).toBeVisible({ timeout: 200_000 })
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  // Hydrated once a click counts: the client's modules come from Vite as the page asks for them.
  await expect(async () => {
    await app.getByRole('button', { name: /^Count/ }).click()
    await expect(app.getByRole('button', { name: /^Count [1-9]/ })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 90_000 })
  // The list came rendered from the server's load; a new todo goes through the +server.ts endpoints.
  const todos = app.getByRole('list', { name: 'Todos' })
  await expect(todos.getByRole('listitem').filter({ hasText: 'Send a request from Try the API' })).toBeVisible()
  await app.getByPlaceholder('Something to do').fill('from the test')
  await app.getByRole('button', { name: 'Add' }).click()
  await expect(todos.getByRole('listitem').filter({ hasText: 'from the test' })).toHaveCount(1)
})

// Astro 7 as the demo opens it: isolated, as it brings Vite 8 without naming it, with its compiler as napi-rs
// WebAssembly. The page is rendered on the server with the list; its script, bundled by Vite, runs the counter and
// sends each change to the endpoints in src/pages/api.
test('astro opens isolated on its example page, renders, runs its script and answers its endpoints', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/astro')
  await expect(page).toHaveURL(/isolated=1/)
  const app = page.frameLocator('.preview-app iframe:not([data-repogo-loader])')
  await expect(app.getByRole('heading', { name: 'Astro in the browser' })).toBeVisible({ timeout: 200_000 })
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  await expect(async () => {
    await app.getByRole('button', { name: /^Count/ }).click()
    await expect(app.getByRole('button', { name: /^Count [1-9]/ })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 90_000 })
  const todos = app.getByRole('list', { name: 'Todos' })
  await expect(todos.getByRole('listitem').filter({ hasText: 'Send a request from Try the API' })).toBeVisible()
  await app.getByPlaceholder('Something to do').fill('from the test')
  await app.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(todos.getByRole('listitem').filter({ hasText: 'from the test' })).toHaveCount(1)
  await app.getByRole('button', { name: 'GET /api/hello?name=you' }).click()
  await expect(app.getByText('"message": "Hello, you!"')).toBeVisible()
})

// Nuxt 4.4 (its last on Vite 7): Nitro's dev server runs the app in a Worker on the runtime's own thread and forwards
// each request to it, and the Worker asks the dev server for its modules over a socket (both in the runtime).
test('nuxt renders on the server, answers its API from Nitro, styles with Tailwind in light and dark, and hydrates', async ({ page }) => {
  test.setTimeout(180_000)
  let timings: Record<string, number | string> | null = null
  page.on('console', (message) => {
    if (message.text().startsWith('vite-runtime ')) timings = JSON.parse(message.text().slice('vite-runtime '.length))
  })
  // Dark, as the system can be: Tailwind's dark: variants follow it.
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/bench/vite/nuxt')
  const app = page.frameLocator('iframe[title="nuxt"]')
  const heading = app.getByRole('heading', { name: 'Nuxt in the browser' })
  await expect(heading).toBeVisible({ timeout: 150_000 })
  // Rendered with the list Nitro's API route answered.
  await expect(app.getByText('Send a request from Try the API')).toBeVisible()
  // Tailwind's styles, built by @tailwindcss/vite in the runtime: text-3xl, then dark:text-zinc-100 and the light one.
  await expect(heading).toHaveCSS('font-size', '30px')
  // WebKit writes the colors' last digits a little differently from Chrome.
  await expect(heading).toHaveCSS('color', /^oklch\(0\.967 0\.001 286\.37/)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(heading).toHaveCSS('color', /^oklch\(0\.21 0\.006 285\.88/)
  // The session's own page is on the same origin; the app's frame is the other one.
  const frame = page.frames().find((one) => one.url().includes('nuxt--node') && !one.url().includes('/__repogo/'))!
  await expect.poll(() => frame.evaluate(() => Boolean((document.querySelector('#__nuxt') as { __vue_app__?: unknown } | null)?.__vue_app__)),
    { timeout: 60_000 }).toBe(true)
  await app.getByRole('button', { name: 'Count 0' }).click()
  await expect(app.getByRole('button', { name: 'Count 1' })).toBeVisible()
  await expect.poll(() => timings, { timeout: 60_000 }).not.toBeNull()
  expect(timings).not.toHaveProperty('error')
})
