// The page's one socket: the list, the chat, presence and the round trips all go over it.
const state = document.getElementById('state')
const presence = document.getElementById('presence')
const timing = document.getElementById('timing')
const ping = document.getElementById('ping')
const pings = document.getElementById('pings')
const binary = document.getElementById('binary')
const list = document.getElementById('todos')
const remaining = document.getElementById('remaining')
const messages = document.getElementById('messages')
const name = `Page ${Math.floor(Math.random() * 900) + 100}`

let socket = null
let binarySentAt = 0
let pinged = 0
// The newest pings shown: every 5 s while the socket is open, and each press of Ping.
const PINGS_SHOWN = 20

function connect() {
  socket = new WebSocket(new URL('/ws', location.href.replace(/^http/, 'ws')))
  socket.binaryType = 'arraybuffer'
  state.textContent = 'connecting…'
  socket.onopen = () => {
    state.textContent = 'open'
    ping.disabled = binary.disabled = false
    // A first round trip at once, not 5 s later.
    sendPing()
  }
  // Closed, as when an edit restarts the server: try again in a second.
  socket.onclose = () => {
    state.textContent = 'closed, reconnecting…'
    ping.disabled = binary.disabled = true
    setTimeout(connect, 1000)
  }
  socket.onmessage = ({ data }) => {
    if (data instanceof ArrayBuffer) {
      timing.textContent = `Echoed ${data.byteLength / 1024} KB in ${Math.round(performance.now() - binarySentAt)} ms`
      return
    }
    const message = JSON.parse(data)
    if (message.type === 'todos') showTodos(message.todos)
    if (message.type === 'presence') presence.textContent = `${message.count} ${message.count === 1 ? 'page' : 'pages'}`
    if (message.type === 'pong') showPong(message)
    if (message.type === 'chat') showChat(message)
  }
}

function showPong({ sentAt, n }) {
  const ms = (performance.now() - sentAt).toFixed(1)
  timing.textContent = `Pong in ${ms} ms`
  const item = Object.assign(document.createElement('li'), { value: n, textContent: `${ms} ms at ${new Date().toLocaleTimeString()}` })
  pings.prepend(item)
  while (pings.children.length > PINGS_SHOWN) pings.lastElementChild.remove()
}

const send = (message) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))

function showTodos(todos) {
  remaining.textContent = `${todos.filter((todo) => !todo.done).length} left`
  if (!todos.length) {
    list.replaceChildren(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'Nothing to do.' }))
    return
  }
  list.replaceChildren(...todos.map((todo) => {
    const item = document.createElement('li')
    item.className = todo.done ? 'done' : ''
    const label = document.createElement('label')
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: todo.done })
    box.onchange = () => send({ type: 'toggle', id: todo.id, done: box.checked })
    label.append(box, todo.text)
    const remove = Object.assign(document.createElement('button'), { className: 'remove', textContent: '×', title: 'Delete' })
    remove.setAttribute('aria-label', `Delete ${todo.text}`)
    remove.onclick = () => send({ type: 'remove', id: todo.id })
    item.append(label, remove)
    return item
  }))
}

function showChat({ name: from, text, at }) {
  messages.querySelector('.empty')?.remove()
  const item = document.createElement('li')
  const who = Object.assign(document.createElement('strong'), { textContent: from === name ? 'You' : from })
  const when = Object.assign(document.createElement('span'), { className: 'muted', textContent: new Date(at).toLocaleTimeString() })
  item.append(who, ` ${text} `, when)
  messages.append(item)
}

document.getElementById('add').onsubmit = (event) => {
  event.preventDefault()
  const input = event.target.elements.text
  send({ type: 'add', text: input.value })
  input.value = ''
}

document.getElementById('chat').onsubmit = (event) => {
  event.preventDefault()
  const input = event.target.elements.text
  send({ type: 'chat', name, text: input.value })
  input.value = ''
}

const sendPing = () => socket?.readyState === WebSocket.OPEN && send({ type: 'ping', sentAt: performance.now(), n: ++pinged })
ping.onclick = sendPing
setInterval(sendPing, 5000)

// 64 KB of bytes, which the server sends back as they came: a binary frame, long enough to need a 64-bit length.
binary.onclick = () => {
  const bytes = new Uint8Array(64 * 1024).map((_, index) => index % 251)
  binarySentAt = performance.now()
  socket.send(bytes)
}

connect()
