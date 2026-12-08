import { expect, test, type FrameLocator, type Page } from '@playwright/test'

// Every example with a server has a Stream card: its button reads /api/stream, five NDJSON lines half a second
// apart, and lists when each one arrived; Stop aborts the request.
async function streamAndStop(page: Page, name: string, frame: FrameLocator) {
  // A framework's page is rendered on the server first: the button does nothing until it hydrates.
  await expect(async () => {
    await frame.locator('#stream').click()
    await expect(frame.locator('#chunks li').first()).toContainText('chunk 1', { timeout: 3_000 })
  }).toPass({ timeout: 90_000 })
  // A buffered response would expose all five rows together.
  expect(await frame.locator('#chunks li').count()).toBeLessThan(5)
  await expect(frame.locator('#chunks li')).toHaveCount(5)
  const lines = await frame.locator('#chunks li').allTextContents()
  expect(lines.map(line => Number(/chunk (\d+)/.exec(line)![1]))).toEqual([1, 2, 3, 4, 5])
  const times = lines.map(line => Number(/at (\d+) ms/.exec(line)![1]))
  expect(times[4] - times[0]).toBeGreaterThan(1200)
  await expect(frame.locator('#stream')).toBeEnabled()
  await frame.locator('#stream').click()
  await expect(frame.locator('#chunks li').first()).toContainText('chunk 1')
  await frame.locator('#cancel-stream').click()
  await expect(frame.locator('#chunks')).toContainText('Stopped')
  await expect(frame.locator('#stream')).toBeEnabled()
  // Cancellation must also release the runtime's serialized HTTP queue. A Vite app the runtime runs is on
  // `<name>--node`; the session page shares the app's origin.
  const app = page.frames().find(f => new URL(f.url() || 'about:blank').hostname.replace(/--node(?=\.)/, '') === `${name}.localhost` && !f.url().includes('/__repogo/'))!
  expect(await app.evaluate(async () => (await fetch('/api/hello')).status)).toBe(200)
}

for (const name of ['express', 'hono', 'nest']) {
  test(`${name} delivers separate stream chunks and can stop a response`, async ({ page }) => {
    test.setTimeout(150_000)
    await page.goto(`/bench/runtime/${name}`)
    const frame = page.frameLocator(`iframe[title="${name}"]`)
    await expect(frame.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('log')).toContainText('Done:')
    await streamAndStop(page, name, frame)
  })
}

// The frameworks' own route handlers. /examples/<name> opens the example as the demo does, isolated for Vite 8
// (SvelteKit 3, Astro).
for (const name of ['next-app', 'nuxt', 'react-router', 'sveltekit', 'sveltekit-3', 'astro']) {
  test(`${name} streams its API route's chunks as they're written and can stop one`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.goto(`/examples/${name}`)
    const frame = page.frameLocator('.preview-app iframe:not([data-repogo-loader])')
    await expect(frame.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 200_000 })
    await streamAndStop(page, name, frame)
  })
}
