import { expect, test } from '@playwright/test'

// The app's own WebSocket (ws on Express): the preview's page has no server on its origin, so the socket goes through
// the session page to the worker's server (sw.js's pageSockets, session.js). JSON both ways, a 64 KB binary echo (a
// frame with a 64-bit length), and a second socket from the same page hearing the first one's change.
test('websocket answers the app\'s own socket: messages, a binary echo and a broadcast to another socket', async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto('/bench/runtime/websocket')
  const frame = page.frameLocator('iframe[title="websocket"]')
  await expect(frame.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 120_000 })
  await expect(frame.locator('#state')).toHaveText('open', { timeout: 30_000 })
  await expect(frame.locator('#presence')).toHaveText('1 page')
  // The page pings by itself every 5 s, and lists each round trip.
  await expect(frame.getByRole('list', { name: 'Pings' }).getByRole('listitem').first()).toContainText(/\d+(\.\d)? ms at /, { timeout: 8_000 })
  await frame.getByRole('button', { name: 'Ping' }).click()
  await expect(frame.locator('#timing')).toContainText('Pong in')
  await frame.getByRole('button', { name: 'Echo 64 KB' }).click()
  await expect(frame.locator('#timing')).toContainText('Echoed 64 KB')

  const app = page.frames().find((one) => new URL(one.url() || 'about:blank').hostname === 'websocket.localhost' && !one.url().includes('/__repogo/'))!
  const heard = app.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const other = new WebSocket(new URL('/ws', location.href.replace(/^http/, 'ws')))
    const texts: string[] = []
    other.onerror = () => reject(new Error('the second socket failed'))
    other.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.type !== 'todos') return
      texts.push(...message.todos.map((todo: { text: string }) => todo.text))
      if (texts.includes('from the other socket')) resolve(texts)
      else if (texts.length) (window as unknown as { other: WebSocket }).other = other
    }
  }))
  await expect(frame.locator('#presence')).toHaveText('2 pages')
  await frame.getByPlaceholder('Something to do').fill('from the other socket')
  await frame.getByRole('button', { name: 'Add' }).click()
  expect(await heard).toContain('from the other socket')
  await expect(frame.getByRole('list', { name: 'Todos' }).getByRole('listitem').filter({ hasText: 'from the other socket' })).toHaveCount(1)

  await frame.getByRole('textbox', { name: 'Message' }).fill('hello over the socket')
  await frame.getByRole('button', { name: 'Send' }).click()
  await expect(frame.getByRole('list', { name: 'Messages' })).toContainText('You hello over the socket')
})
