import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { fromHtml } from '@takumi-rs/helpers/html'
import { Renderer } from '@takumi-rs/wasm/node'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

// Kept in memory: they last as long as the server does, so an edit that restarts it starts them again.
let nextId = 1
const todos = []
const add = (text) => {
  const todo = { id: nextId++, text: text.trim(), done: false }
  todos.push(todo)
  return todo
}
add('Edit src/index.js and save it')
add('Send a request from Try the API')

const app = express()
app.use(express.json())
app.use(express.static(path.join(root, 'public')))

app.get('/api/hello', (req, res) => {
  res.json({ message: `Hello, ${req.query.name ?? 'world'}!` })
})

app.get('/api/todos', (req, res) => {
  res.json(todos)
})

app.post('/api/todos', (req, res) => {
  const { text } = req.body ?? {}
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' })
  res.status(201).json(add(text))
})

app.patch('/api/todos/:id', (req, res) => {
  const todo = todos.find((todo) => todo.id === Number(req.params.id))
  if (!todo) return res.status(404).json({ error: 'no such todo' })
  if (typeof req.body?.done === 'boolean') todo.done = req.body.done
  if (typeof req.body?.text === 'string' && req.body.text.trim()) todo.text = req.body.text.trim()
  res.json(todo)
})

app.delete('/api/todos/:id', (req, res) => {
  const index = todos.findIndex((todo) => todo.id === Number(req.params.id))
  if (index === -1) return res.status(404).json({ error: 'no such todo' })
  res.json(todos.splice(index, 1)[0])
})

// A web stream (ReadableStream) piped into the response: five lines, half a second apart, each with the time the
// server wrote it, so the page can tell whether they arrive one by one or all at the end.
app.get('/api/stream', (req, res) => {
  const encoder = new TextEncoder()
  let sent = 0
  let cancelled = false
  const stream = new ReadableStream({
    async pull(controller) {
      if (sent === 5) return controller.close()
      await new Promise((resolve) => setTimeout(resolve, 500))
      if (cancelled) return
      sent += 1
      controller.enqueue(encoder.encode(`${JSON.stringify({ chunk: sent, writtenAt: Date.now() })}\n`))
    },
    cancel() { cancelled = true },
  })
  res.type('application/x-ndjson')
  res.set('Cache-Control', 'no-store')
  res.flushHeaders()
  const source = Readable.fromWeb(stream)
  res.on('close', () => source.destroy())
  source.on('error', (error) => res.destroy(error))
  source.pipe(res)
})

// An Open Graph image (1200×630 PNG) drawn by Takumi, a Rust renderer, as WebAssembly: its native build can't load
// here. Its own font draws the text. /api/og?title=…&subtitle=…
const og = new Renderer()
const escape = (value) => String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

app.get('/api/og', async (req, res) => {
  const title = escape(req.query.title ?? 'Express in the browser')
  const subtitle = escape(req.query.subtitle ?? `${todos.filter((todo) => !todo.done).length} todos left`)
  const { node, css } = fromHtml(`
    <div style="display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:80px;background:linear-gradient(135deg,#0b0b0f,#1e293b);color:white">
      <div style="font-size:32px;color:#94a3b8">Express + Takumi, on the Node runtime</div>
      <div style="display:flex;flex-direction:column;gap:24px">
        <div style="font-size:84px;font-weight:700;line-height:1.1">${title}</div>
        <div style="font-size:40px;color:#cbd5e1">${subtitle}</div>
      </div>
    </div>`)
  const png = await og.render(node, { width: 1200, height: 630, format: 'png', css })
  res.type('png').set('Cache-Control', 'no-store').send(Buffer.from(png))
})

const port = Number(process.env.PORT ?? 3000)
app.listen(port, () => {
  console.log(`Express listening on port ${port}`)
})
