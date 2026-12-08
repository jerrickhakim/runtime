import { replaceCode } from './edit'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// Real git transport/checkout, with a local fixture instead of a network-dependent public repository.
async function repository(page: Page, files: Record<string, string | Buffer>) {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-project-'))
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), contents)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir })
  git('init', '-b', 'main')
  git('add', '.')
  git('-c', 'user.name=Preview Test', '-c', 'user.email=preview@example.test', 'commit', '-m', 'Preview fixture')
  await page.route('**/git-proxy/github.com/demo/**', async (route) => {
    if (route.request().method() === 'GET') {
      const refs = git('upload-pack', '--stateless-rpc', '--advertise-refs', '.')
      await route.fulfill({ contentType: 'application/x-git-upload-pack-advertisement', body: Buffer.concat([Buffer.from('001e# service=git-upload-pack\n0000'), refs]) })
    } else {
      const result = execFileSync('git', ['upload-pack', '--stateless-rpc', '.'], { cwd: dir, input: route.request().postDataBuffer()!, maxBuffer: 10 * 1024 * 1024 })
      await route.fulfill({ contentType: 'application/x-git-upload-pack-result', body: result })
    }
  })
  return () => rmSync(dir, { recursive: true, force: true })
}

async function clone(page: Page) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Repository URL' }).fill('demo/preview')
  await page.getByRole('button', { name: 'Clone', exact: true }).click()
  await page.getByRole('link', { name: /^demo\/preview/ }).click()
}

const source = `import icon from './pixel.png'
document.querySelector('#root').innerHTML = '<h1>Cloned project</h1><img alt="Imported image" src="' + icon + '"><img alt="Public image" src="/logo.svg">'
`

test('cloned project builds, serves assets, saves, recovers from errors and survives reloads', async ({ page, context }) => {
  const remove = await repository(page, {
    'package.json': '{"name":"preview","type":"module","scripts":{"dev":"vite"}}',
    'index.html': '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.js"></script></body></html>',
    'src/main.js': source,
    'public/large.txt': 'x'.repeat(9 * 1024 * 1024),
    'src/pixel.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
    'public/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="red"/></svg>',
  })
  try {
    await clone(page)
    const app = () => page.frameLocator('.preview iframe').frameLocator('iframe')
    await expect(app().getByRole('heading', { name: 'Cloned project' })).toBeVisible()
    // The saved snapshot and preview asset server must accept projects larger than the former 8 MB cap.
    expect(await app().getByRole('heading').evaluate(async () =>
      (await (await fetch('/large.txt')).arrayBuffer()).byteLength)).toBe(9 * 1024 * 1024)
    for (const name of ['Imported image', 'Public image']) {
      await expect.poll(() => app().getByRole('img', { name }).evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    }
    // Open directly by query to exercise the shared loader's file selection as well.
    await page.goto('/repos/demo/preview?file=src/main.js')
    const editor = page.getByRole('textbox', { name: 'src/main.js', exact: true })
    await replaceCode(editor, 'const broken = ;')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.frameLocator('.preview iframe').getByRole('heading', { name: 'Build failed', exact: true })).toBeVisible()
    await replaceCode(editor, source.replace('Cloned project', 'Saved clone'))
    await editor.press('ControlOrMeta+s')
    await expect(app().getByRole('heading', { name: 'Saved clone' })).toBeVisible()
    await page.reload()
    await expect(app().getByRole('heading', { name: 'Saved clone' })).toBeVisible()
    const standalone = await context.newPage()
    await standalone.goto(await page.getByRole('textbox', { name: 'Project URL' }).inputValue())
    await expect(standalone.frameLocator('iframe').getByRole('heading', { name: 'Saved clone' })).toBeVisible()
    await standalone.close()
    await page.goto('/')
    await expect(page.getByRole('link', { name: /^demo\/preview/ })).toBeVisible()
    await page.getByRole('button', { name: 'Remove demo/preview' }).click()
    await expect(page.getByRole('link', { name: /^demo\/preview/ })).toHaveCount(0)
  } finally { remove() }
})

test('a non-web repository remains editable with a clear preview explanation', async ({ page }) => {
  const remove = await repository(page, { 'README.md': '# Library\nNo HTML entry point.' })
  try {
    await clone(page)
    await expect(page.getByRole('heading', { name: 'No supported entry point' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'README.md', exact: true })).toContainText('Library')
  } finally { remove() }
})

test('Commit shows the diff stats and commits the changes as the GitHub account', async ({ page }) => {
  const remove = await repository(page, { 'README.md': '# Library\nNo HTML entry point.\n' })
  await page.route('https://api.github.com/user', (route) => route.fulfill({ json: { login: 'octo', id: 7, name: 'Octo Cat' } }))
  try {
    await clone(page)
    const editor = page.getByRole('textbox', { name: 'README.md', exact: true })
    await replaceCode(editor, '# Library\nEdited in the browser.\nAnd a new line.\n')
    await editor.press('ControlOrMeta+s')
    const dialogs: string[] = []
    page.on('dialog', (dialog) => { dialogs.push(dialog.message()); void (dialog.type() === 'prompt' ? dialog.accept('Edit the README') : dialog.accept()) })
    await page.getByRole('button', { name: 'Commit', exact: true }).click()
    await expect.poll(() => dialogs.length).toBe(2)
    expect(dialogs[0]).toContain('1 file changed, 2 insertions(+), 1 deletion(−)')
    expect(dialogs[0]).toContain('M  README.md  +2 −1')
    expect(dialogs[1]).toMatch(/^Committed [0-9a-f]{7} to main: Edit the README/)
    await page.getByRole('button', { name: 'Commit', exact: true }).click()
    await expect.poll(() => dialogs.at(-1)).toBe('There are no changes to commit.')
  } finally { remove() }
})

test('a GitHub token pasted in signs in, and Copy token hands it to another browser', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('https://api.github.com/user', (route) => route.request().headers().authorization === 'Bearer gho_good'
    ? route.fulfill({ json: { login: 'octo', avatar_url: null } }) : route.fulfill({ status: 401, json: {} }))
  // Signed in, the page lists the account's repos. Unanswered here, GitHub would refuse the fake token, and a 401
  // signs the page out, as it should for a revoked token.
  await page.route('https://api.github.com/user/repos?*', (route) => route.fulfill({ json: [] }))
  await page.goto('/')
  let paste = 'gho_wrong'
  page.on('dialog', (dialog) => void dialog.accept(paste))
  await page.getByRole('button', { name: 'Paste token' }).click()
  await expect(page.getByText("GitHub didn't accept that token")).toBeVisible()
  paste = '  gho_good \n'
  await page.getByRole('button', { name: 'Paste token' }).click()
  await expect(page.getByText('Signed in to GitHub as')).toContainText('octo')
  await page.reload()
  await expect(page.getByText('Signed in to GitHub as')).toContainText('octo')
  await page.getByRole('button', { name: 'Copy token' }).click()
  await expect(page.getByText('Token copied')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('gho_good')
  await page.route('**/github-login/revoke', (route) => route.fulfill({ json: {} }))
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Paste token' })).toBeVisible()
})

test('samples are local projects and removing one allows a fresh import', async ({ page }) => {
  await page.goto('/examples/react-counter')
  const editor = page.getByRole('textbox', { name: 'src/App.tsx', exact: true })
  await replaceCode(editor, readFileSync(new URL('../examples/react-counter/src/App.tsx', import.meta.url), 'utf8').replace('React in the browser', 'My local copy'))
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.goto('/')
  await page.getByRole('link', { name: 'react-counter Local sample', exact: true }).click()
  await expect(page.frameLocator('.preview iframe').frameLocator('iframe').getByRole('heading', { name: 'My local copy' })).toBeVisible()
  await page.goto('/')
  await page.getByRole('button', { name: 'Remove react-counter' }).click()
  await expect(page.getByRole('link', { name: 'react-counter Local sample', exact: true })).toHaveCount(0)
  await page.goto('/examples/react-counter')
  await expect(page.frameLocator('.preview iframe').frameLocator('iframe').getByRole('heading', { name: 'React in the browser' })).toBeVisible()
})


test('a cloned Next.js app installs dependencies and previews without an index.html', async ({ page }) => {
  test.setTimeout(180_000)
  const read = (path: string) => readFileSync(new URL(`../examples/next-app/${path}`, import.meta.url), 'utf8')
  const remove = await repository(page, {
    'package.json': read('package.json'), 'bun.lock': read('bun.lock'),
    'app/layout.tsx': 'export default function Layout({ children }) { return <html><body>{children}</body></html> }',
    'app/page.tsx': "'use client'; import { useState, useEffect } from 'react'; export default function Page() { const [n, set] = useState(0); const [ready, setReady] = useState(false); useEffect(() => setReady(true), []); return <button disabled={!ready} onClick={() => set(n+1)}>Clone count {n}</button> }",
  })
  try {
    await clone(page)
    const preview = page.frameLocator('.preview iframe:not([data-repogo-loader])')
    await expect(preview.getByRole('button', { name: 'Clone count 0' })).toBeEnabled({ timeout: 150_000 })
    await preview.getByRole('button', { name: 'Clone count 0' }).click()
    await expect(preview.getByRole('button', { name: 'Clone count 1' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Project URL' })).toHaveValue(/--node.localhost/)
  } finally { remove() }
})
