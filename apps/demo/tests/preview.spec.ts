import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { replaceCode } from './edit'

// The SDK's preview (session.preview) in the workspace, on next-app: an edit through session.fs updates the page in
// place by Next's HMR, keeping its client state, even when it's saved while the page is still hydrating; and the
// address bar's back and forward follow the app's router. Runs in Chrome and WebKit (playwright.config.ts).
const app = (page: Page) => page.frameLocator('.preview-app iframe:not([data-repogo-loader])')
const timeOrigin = (page: Page) => page.frames().find((frame) => frame.url().startsWith('http://next-app.localhost') && !frame.url().includes('/__repogo/'))!
  .evaluate(() => performance.timeOrigin)
// The page wasn't loaded again: its timeOrigin is the same. WebKit in a cross-origin isolated page reads it a few
// hundredths of a millisecond apart (its timers' jitter), and a load would move it by seconds.
const sameLoad = async (page: Page, loaded: number) => expect(Math.abs((await timeOrigin(page)) - loaded)).toBeLessThan(1)

// From the example as it is on disk: the editor draws only the lines in view, so its text is only the file's start.
const pageSource = readFileSync(new URL('../examples/next-app/app/page.tsx', import.meta.url), 'utf8')

async function edit(page: Page, from: string, to: string) {
  const editor = page.getByRole('textbox', { name: 'app/page.tsx', exact: true })
  await replaceCode(editor, pageSource.replace(from, to))
  await editor.press('ControlOrMeta+s')
}

test('an edit updates the page in place and keeps its state', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/next-app')
  await expect(app(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })
  await app(page).getByRole('button', { name: 'Count 0', disabled: false }).click()
  await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  const loaded = await timeOrigin(page)
  await edit(page, 'Next.js in the browser', 'Edited in place')
  await expect(app(page).getByRole('heading', { name: 'Edited in place' })).toBeVisible({ timeout: 60_000 })
  await expect(app(page).getByRole('button', { name: 'Count 1' })).toBeVisible()
  await sameLoad(page, loaded)
})

test('an edit saved while the page hydrates is applied once it connects, without a reload', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/next-app')
  await expect(app(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })
  const loaded = await timeOrigin(page)
  await edit(page, 'Next.js in the browser', 'Edited while hydrating')
  await expect(app(page).getByRole('heading', { name: 'Edited while hydrating' })).toBeVisible({ timeout: 60_000 })
  await sameLoad(page, loaded)
})

test('back and forward follow the app\'s router', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/next-app')
  await expect(app(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })
  const address = page.getByRole('textbox', { name: 'Project URL' })
  await expect(address).toHaveValue('http://next-app.localhost:3000/')
  await address.fill('/?view=2')
  await address.press('Enter')
  await expect(address).toHaveValue('http://next-app.localhost:3000/?view=2', { timeout: 60_000 })
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(address).toHaveValue('http://next-app.localhost:3000/')
  await page.getByRole('button', { name: 'Forward', exact: true }).click()
  await expect(address).toHaveValue('http://next-app.localhost:3000/?view=2')
})

// A first page that doesn't show in time turns the loader to say so, with a Reload that asks again: never a spinner
// that waits forever. `?stallAfter=1000` makes next-app's normal first compile count as stuck.
test('a first page that takes too long says so, and Reload asks again', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/examples/next-app?stallAfter=1000')
  const loader = page.frameLocator('.preview-app iframe[data-repogo-loader]')
  await expect(loader.getByText('is taking longer than it should')).toBeVisible({ timeout: 150_000 })
  await expect(page.getByText(/hasn't shown after \d+ s\. The lines above/)).toBeVisible()
  await loader.getByRole('button', { name: 'Reload' }).click()
  await expect(app(page).getByRole('heading', { name: 'Next.js in the browser' })).toBeVisible({ timeout: 150_000 })
  await expect(page.locator('.preview-app iframe[data-repogo-loader]')).toHaveCount(0)
})

// A real GitHub repo, a Nextra site, opened cold (cloned, installed, compiled) and then warm (the page loaded again,
// with the browser's clone and package cache kept). It once stalled on "Compiling /" on an iPhone. Opt in with
// TEST_GITHUB=1: it clones from GitHub.
test('a Nextra portfolio from GitHub opens cold and again warm', async ({ page }) => {
  test.skip(!process.env.TEST_GITHUB, 'clones from GitHub: set TEST_GITHUB=1')
  test.setTimeout(600_000)
  const posts = (frame: ReturnType<typeof app>) => frame.getByRole('link', { name: 'Posts' }).first()
  for (const run of ['cold', 'warm']) {
    if (run === 'cold') await page.goto('/vercel/nextjs-portfolio-starter')
    else await page.reload()
    await expect(posts(app(page)), `${run}: the home page`).toBeVisible({ timeout: 300_000 })
    await posts(app(page)).click()
    await expect(app(page).getByRole('heading').first(), `${run}: Posts`).toBeVisible({ timeout: 120_000 })
    await expect(page.locator('.preview-app iframe[data-repogo-loader]')).toHaveCount(0)
  }
})
