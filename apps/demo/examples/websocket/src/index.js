import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { WebSocketServer } from 'ws'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

// Kept in memory: they last as long as the server does, so an edit that restarts it starts them again.
let nextId = 1
const todos = []
const add = (text) => {
  const todo = { id: nextId++, text: text.trim(), done: false }
  todos.push(todo)
  return todo
}
add('Open this page in a second tab')
add('Tick this one and watch the other tab')

const app = express()
app.use(express.json())
app.use(express.static(path.join(root, 'public')))

// The same list over HTTP: a change made here reaches every open page over its socket too.
app.get('/api/todos', (req, res) => res.json(todos))

app.post('/api/todos', (req, res) => {
  const { text } = req.body ?? {}
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' })
  res.status(201).json(add(text))
  broadcastTodos()
})

const port = Number(process.env.PORT ?? 3000)
const server = app.listen(port, () => {
  console.log(`Express listening on port ${port}, WebSockets on /ws`)
})

// The WebSocket: ws takes the server's upgrades on /ws. Every message is JSON, except a binary one, which comes back
// as it went (the page's 64 KB echo).
const sockets = new WebSocketServer({ server, path: '/ws' })
const everyone = (message) => {
  const text = JSON.stringify(message)
  for (const client of sockets.clients) if (client.readyState === client.OPEN) client.send(text)
}
const broadcastTodos = () => everyone({ type: 'todos', todos })
const presence = () => everyone({ type: 'presence', count: sockets.clients.size })

sockets.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'todos', todos }))
  presence()
  socket.on('close', presence)
  socket.on('message', (data, isBinary) => {
    if (isBinary) return socket.send(data, { binary: true })
    let message
    try {
      message = JSON.parse(String(data))
    } catch {
      return socket.send(JSON.stringify({ type: 'error', error: 'not JSON' }))
    }
    if (message.type === 'ping') return socket.send(JSON.stringify({ type: 'pong', sentAt: message.sentAt, n: message.n }))
    if (message.type === 'chat' && typeof message.text === 'string' && message.text.trim()) {
      return everyone({ type: 'chat', name: String(message.name || 'someone').slice(0, 24), text: message.text.trim().slice(0, 500), at: Date.now() })
    }
    if (message.type === 'add' && typeof message.text === 'string' && message.text.trim()) add(message.text)
    if (message.type === 'toggle') {
      const todo = todos.find((todo) => todo.id === message.id)
      if (todo) todo.done = Boolean(message.done)
    }
    if (message.type === 'remove') {
      const index = todos.findIndex((todo) => todo.id === message.id)
      if (index !== -1) todos.splice(index, 1)
    }
    broadcastTodos()
  })
})
