import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

// A local repository served as github.com/demo/terminal, as projects.spec.ts serves its fixtures.
async function repository(page: Page, files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-terminal-'))
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), contents)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir })
  git('init', '-b', 'main')
  git('add', '.')
  git('-c', 'user.name=Terminal Test', '-c', 'user.email=terminal@example.test', 'commit', '-m', 'Terminal fixture')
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

// What a terminal shows, row by row (xterm's accessibility tree is off, so its rows are read from the DOM), shown or not.
const screen = (page: Page, name: string) => page.locator(`[role="tabpanel"][aria-label="${name}"] .xterm-rows`)
const lastRow = (page: Page, name: string) => screen(page, name).locator(':scope > div').evaluateAll((rows) =>
  rows.map((row) => row.textContent?.trim()).filter(Boolean).at(-1))

// A line typed at the prompt, once the last one is done: the last row is then the prompt alone ("~ $", "~/src $").
async function type(page: Page, name: string, line: string) {
  await expect.poll(() => lastRow(page, name)).toMatch(/^~\S* \$$/)
  await page.getByRole('tabpanel', { name }).locator('.xterm').click()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}

test("a terminal opens on the project's session: its shell on the session's files, its commands beside the dev server", async ({ page }) => {
  const remove = await repository(page, {
    'package.json': JSON.stringify({ name: 'terminal', type: 'module', scripts: { dev: 'node server.js', greet: 'node greet.js' } }),
    'server.js': "import http from 'node:http'\nhttp.createServer((_, res) => res.end('<h1>Served</h1>')).listen(3000)\n",
    'greet.js': "import fs from 'node:fs'\nconsole.log('hello from', process.version)\nfs.writeFileSync('note.txt', 'written by greet\\n')\n",
    'read.js': "import fs from 'node:fs'\nconsole.log('note says:', fs.readFileSync('note.txt', 'utf8').trim())\n",
    'wait.js': "setTimeout(() => console.log('waited ' + process.argv[2]), Number(process.argv[2]))\n",
    'src/app.js': 'export const answer = 42\n',
  })
  try {
    // A project on the runtime runs in a cross-origin isolated page, which the workspace reloads itself into.
    await page.goto('/demo/terminal')
    await page.waitForURL(/isolated=1/)
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
    await page.getByRole('button', { name: 'New terminal' }).click()
    await expect(page.getByRole('tab', { name: 'Terminal 1' })).toHaveAttribute('aria-selected', 'true')
    const terminal = screen(page, 'Terminal 1')
    await expect(terminal).toContainText("A shell on the project's files")
    // attachXterm brought xterm's stylesheet: the demo imports none.
    await expect(page.locator('style[data-repogo-xterm]')).toHaveCount(1)

    // just-bash's own commands, on the session's files.
    await type(page, 'Terminal 1', 'ls *.js | wc -l && cat package.json | jq -r .scripts.greet')
    await expect(terminal).toContainText(/4\s*node greet\.js/)
    await type(page, 'Terminal 1', 'grep -rn answer src')
    await expect(terminal).toContainText('src/app.js:1:export const answer = 42')

    // What it writes is saved to the project: the editor lists a new file, and an open one shows the change.
    await page.getByRole('button', { name: /^read\.js/ }).click()
    await expect(page.getByRole('textbox', { name: 'read.js' })).toContainText('note says:')
    await type(page, 'Terminal 1', "echo '# Made in the shell' > MADE.md && sed -i 's/note says/the note says/' read.js")
    await expect(page.getByRole('button', { name: /^MADE\.md/ })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'read.js' })).toContainText('the note says:')

    // cd carries to the next line, and the prompt says where it is.
    await type(page, 'Terminal 1', 'cd src')
    await expect.poll(() => lastRow(page, 'Terminal 1')).toBe('~/src $')
    await type(page, 'Terminal 1', 'cd ..')

    // node and npm run on the runtime, on the same files: read.js reads what greet wrote, and so does the shell.
    await type(page, 'Terminal 1', 'npm run greet')
    await expect(terminal).toContainText(/hello from v\d+/)
    await expect(page.getByRole('button', { name: /^note\.txt/ })).toBeVisible()
    await type(page, 'Terminal 1', 'node read.js && cat note.txt')
    await expect(terminal).toContainText(/the note says: written by greet\s*written by greet\s*~ \$/)

    // The session's dev server is the preview's: the terminal doesn't start another.
    await type(page, 'Terminal 1', 'npm run dev')
    await expect(terminal).toContainText('The dev server is already running')

    // Ctrl+C ends the command, and only it: the dev server runs on.
    await type(page, 'Terminal 1', 'node wait.js 60000')
    await expect(terminal).toContainText('Running node wait.js 60000')
    await page.keyboard.press('Control+C')
    await expect.poll(() => lastRow(page, 'Terminal 1')).toBe('~ $')
    await expect(page.frameLocator('.preview-app iframe').getByRole('heading', { name: 'Served' })).toBeVisible()

    // Two terminals' commands run at once: the slow one is still going when the quick one is done.
    await page.getByRole('button', { name: 'New terminal' }).click()
    await type(page, 'Terminal 2', 'node wait.js 4000')
    await page.getByRole('tab', { name: 'Terminal 1' }).click()
    await type(page, 'Terminal 1', 'node wait.js 10')
    await expect(terminal).toContainText('waited 10')
    await expect(screen(page, 'Terminal 2')).not.toContainText('waited 4000')
    await page.getByRole('tab', { name: 'Terminal 2' }).click()
    await expect(screen(page, 'Terminal 2')).toContainText('waited 4000')

    // `exit` ends a terminal with its code.
    await type(page, 'Terminal 2', 'exit 3')
    await expect(screen(page, 'Terminal 2')).toContainText('The terminal ended with 3')

    // Terminals are added and removed beside the console.
    await page.getByRole('button', { name: 'Close terminal 2' }).click()
    await expect(page.getByRole('tab', { name: 'Terminal 2' })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Terminal 1' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('button', { name: 'Close terminal 1' }).click()
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute('aria-selected', 'true')
  } finally {
    remove()
  }
})
