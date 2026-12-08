// The page's side of the API: the todos, the request panel and the stream.
const json = { 'content-type': 'application/json' }

// Todos: the server keeps them; the page asks for the list again after each change.
const list = document.getElementById('todos')
const remaining = document.getElementById('remaining')

async function loadTodos() {
  const todos = await (await fetch('/api/todos')).json()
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
    box.onchange = () => change(`/api/todos/${todo.id}`, 'PATCH', { done: box.checked })
    label.append(box, todo.text)
    const remove = Object.assign(document.createElement('button'), { className: 'remove', textContent: '×', title: 'Delete' })
    remove.setAttribute('aria-label', `Delete ${todo.text}`)
    remove.onclick = () => change(`/api/todos/${todo.id}`, 'DELETE')
    item.append(label, remove)
    return item
  }))
}

async function change(path, method, body) {
  await fetch(path, { method, headers: json, body: body && JSON.stringify(body) })
  await loadTodos()
}

document.getElementById('add').addEventListener('submit', async (event) => {
  event.preventDefault()
  const form = event.target
  await change('/api/todos', 'POST', { text: form.text.value })
  form.reset()
})

loadTodos()

// Try the API: any request to the server, with its status, time and body.
const request = document.getElementById('request')
const presets = [
  ['GET', '/api/hello?name=you'],
  ['GET', '/api/todos'],
  ['POST', '/api/todos', { text: 'Sent from Try the API' }],
  ['PATCH', '/api/todos/1', { done: true }],
  ['DELETE', '/api/todos/1'],
]
document.getElementById('presets').replaceChildren(...presets.map(([method, path, body]) => {
  const button = Object.assign(document.createElement('button'), { type: 'button', textContent: `${method} ${path}` })
  button.onclick = () => {
    request.method.value = method
    request.path.value = path
    request.body.value = body ? JSON.stringify(body, null, 2) : ''
    showBody()
    request.requestSubmit()
  }
  return button
}))

function showBody() {
  request.body.hidden = !['POST', 'PATCH'].includes(request.method.value)
}
request.method.addEventListener('change', showBody)

request.addEventListener('submit', async (event) => {
  event.preventDefault()
  const method = request.method.value
  const status = document.getElementById('response-status')
  const output = document.getElementById('response-body')
  document.getElementById('response').hidden = false
  const started = performance.now()
  try {
    const response = await fetch(request.path.value, { method, headers: json, body: request.body.hidden ? undefined : request.body.value })
    const text = await response.text()
    const ms = Math.round(performance.now() - started)
    status.innerHTML = ''
    status.append(Object.assign(document.createElement('strong'), { textContent: `${response.status} ${response.statusText}` }),
      ` · ${ms} ms · ${response.headers.get('content-type') ?? 'no content type'}`)
    try {
      output.textContent = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      output.textContent = text
    }
  } catch (error) {
    status.textContent = 'Failed'
    output.textContent = error.message
  }
  if (method !== 'GET') loadTodos()
})

// Reads /api/stream as it arrives and shows when each chunk got here: one by one, half a second apart, if the
// response streams; all at once after about 2.5 s if it's delivered whole.
let abort
const streamButton = document.getElementById('stream')
const stopButton = document.getElementById('cancel-stream')
stopButton.onclick = () => abort?.abort()
streamButton.addEventListener('click', async () => {
  abort = new AbortController()
  streamButton.disabled = true
  stopButton.disabled = false
  const chunks = document.getElementById('chunks')
  chunks.replaceChildren()
  const started = performance.now()
  let reader
  try {
    reader = (await fetch('/api/stream', { signal: abort.signal })).body.pipeThrough(new TextDecoderStream()).getReader()
    let pending = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      pending += value
      const lines = pending.split('\n')
      pending = lines.pop()
      for (const line of lines.filter(Boolean)) {
        const { chunk } = JSON.parse(line)
        const at = Math.round(performance.now() - started)
        chunks.append(Object.assign(document.createElement('li'), { textContent: `chunk ${chunk} arrived at ${at} ms` }))
      }
    }
  } catch (error) {
    chunks.append(Object.assign(document.createElement('li'), { textContent: error.name === 'AbortError' ? 'Stopped' : error.message }))
  } finally {
    await reader?.cancel().catch(() => {})
    streamButton.disabled = false
    stopButton.disabled = true
  }
})
