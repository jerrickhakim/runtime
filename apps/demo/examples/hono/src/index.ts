import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { stream } from 'hono/streaming'

type Todo = { id: number; text: string; done: boolean }

// Kept in memory: they last as long as the server does, so an edit that restarts it starts them again.
let nextId = 1
const todos: Todo[] = []
const add = (text: string) => {
  const todo = { id: nextId++, text: text.trim(), done: false }
  todos.push(todo)
  return todo
}
add('Edit src/index.ts and save it')
add('Send a request from Try the API')

const app = new Hono()

app.get('/api/hello', (c) => c.json({ message: `Hello, ${c.req.query('name') ?? 'world'}!` }))

app.get('/api/todos', (c) => c.json(todos))

app.post('/api/todos', async (c) => {
  const { text } = await c.req.json<Partial<Todo>>().catch(() => ({} as Partial<Todo>))
  if (typeof text !== 'string' || !text.trim()) return c.json({ error: 'text is required' }, 400)
  return c.json(add(text), 201)
})

app.patch('/api/todos/:id', async (c) => {
  const todo = todos.find((todo) => todo.id === Number(c.req.param('id')))
  if (!todo) return c.json({ error: 'no such todo' }, 404)
  const body = await c.req.json<Partial<Todo>>().catch(() => ({} as Partial<Todo>))
  if (typeof body.done === 'boolean') todo.done = body.done
  if (typeof body.text === 'string' && body.text.trim()) todo.text = body.text.trim()
  return c.json(todo)
})

app.delete('/api/todos/:id', (c) => {
  const index = todos.findIndex((todo) => todo.id === Number(c.req.param('id')))
  if (index === -1) return c.json({ error: 'no such todo' }, 404)
  return c.json(todos.splice(index, 1)[0])
})

// Five lines, half a second apart, each with the time the server wrote it, so the page can tell whether they
// arrive one by one or all at the end.
app.get('/api/stream', (c) => {
  c.header('Content-Type', 'application/x-ndjson; charset=utf-8')
  c.header('Cache-Control', 'no-store')
  return stream(c, async (output) => {
    for (let chunk = 1; chunk <= 5; chunk++) {
      await output.sleep(500)
      if (output.aborted) break
      await output.write(`${JSON.stringify({ chunk, writtenAt: Date.now() })}\n`)
    }
  })
})

// The page: public/index.html, its script and its styles.
app.use('/*', serveStatic({ root: './public' }))

serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) }, (info) => {
  console.log(`Hono listening on port ${info.port}`)
})
