import { replaceCode } from './edit'
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

// A server's request to another site goes out through the example origin's /__repogo/node/fetch (lib/outbound.ts),
// not the browser's fetch: example.com sends no CORS headers, so the browser would refuse it. In development the
// demo reaches any public site; one inside the network is refused there, and reaches the app as "fetch failed".
test('a server in the runtime fetches another site through its origin, and not one inside the network', async ({ page, context }) => {
  test.setTimeout(150_000)
  const requested: string[] = []
  context.on('request', (request) => requested.push(request.url()))
  await page.goto('/examples/hono?file=src/index.ts')
  const frame = page.locator('.preview iframe[title="hono"]')
  await expect(page.frameLocator('.preview iframe[title="hono"]').getByRole('heading', { level: 1 })).toBeVisible({ timeout: 90_000 })

  const editor = page.getByRole('textbox', { name: 'src/index.ts', exact: true })
  const original = readFileSync(new URL('../examples/hono/src/index.ts', import.meta.url), 'utf8')
  await replaceCode(editor, original.replace("app.get('/', ", `app.get('/outbound', async (c) => {
  const ask = async (url: string) => {
    try {
      const response = await fetch(url)
      return \`\${response.status} \${(await response.text()).includes('Example Domain')}\`
    } catch (error) {
      return \`\${(error as Error).message}: \${((error as Error).cause as Error)?.message ?? ''}\`
    }
  }
  return c.json({ site: await ask('https://example.com/'), inside: await ask('http://169.254.169.254/latest/meta-data') })
})

app.get('/', `))
  const before = await frame.elementHandle()
  await editor.press('ControlOrMeta+s')
  await expect.poll(() => before!.evaluate((element) => element.isConnected)).toBe(false)
  await expect(page.getByRole('status')).toContainText('started in')
  await expect(page.frameLocator('.preview iframe[title="hono"]').getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 })

  const app = (await (await frame.elementHandle())!.contentFrame())!
  const answer = await app.evaluate(() => fetch('/outbound').then((response) => response.json()))
  expect(answer.site).toBe('200 true')
  expect(answer.inside).toMatch(/^fetch failed: 169\.254\.169\.254 is inside this server's network/)
  // The browser never asked example.com itself.
  expect(requested.some((url) => url.startsWith('https://example.com'))).toBe(false)
  expect(requested.filter((url) => url.endsWith('/__repogo/node/fetch')).length).toBeGreaterThanOrEqual(1)
})
