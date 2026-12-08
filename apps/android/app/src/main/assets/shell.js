// Runtime Lab's page in Chrome (engine `chrome`): Android's WebView isn't cross-origin isolated, Chrome is. This page,
// served by the app with COOP and COEP, is the runtime's host (host.js loads after this script) and the run itself:
// it starts the server, loads the site in a credentialless iframe (the site's own port, not isolated, as RepoGo's
// preview is), runs the case's checks through the agent the app adds to the site's HTML, and posts the report.
// The app's requests for the site arrive on its control port (`poll`); their bodies go back as bytes (`chunk`).
(() => {
  const lab = window.LAB
  const control = lab.control
  const pending = []
  let flushing = null
  let errorCount = 0
  function event(value) {
    if (value.kind === 'error') errorCount++
    value.elapsedMS = Math.round(performance.now())
    pending.push(value)
    flushing ??= setTimeout(() => {
      flushing = null
      const batch = pending.splice(0)
      if (batch.length) fetch(control + '/__lab/event', { method: 'POST', body: JSON.stringify(batch) }).catch(() => {})
    }, 200)
  }
  // host.js's events (its `emit`), which a page takes through window.repogoOn.
  window.repogoOn = {
    log: (text) => event({ kind: 'runtime', text: String(text).slice(0, 8000) }),
    exit: (code) => event({ kind: 'runtime-exit', detail: code ?? null }),
    spawn: (detail) => event({ kind: 'runtime-spawn', detail: detail ?? null }),
    ready: () => event({ kind: 'runtime-ready' }),
    change() {},
    socket() {},
  }
  addEventListener('error', (e) => event({ kind: 'error', view: 'control', text: String(e.message || 'error') }))
  addEventListener('unhandledrejection', (e) => event({ kind: 'error', view: 'control', text: String(e.reason?.stack ?? e.reason) }))

  const status = document.getElementById('status')
  const show = (text) => { status.textContent = text; status.style.display = 'flex' }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  // The screen stays on for the run, as the WebView Lab's window keeps it.
  navigator.wakeLock?.request('screen').catch(() => {})

  // ----- The app's requests for the site
  const streams = new Map()
  const pageID = Math.random().toString(36).slice(2)
  async function poll() {
    for (;;) {
      let commands
      try { commands = await (await fetch(`${control}/__lab/poll?page=${pageID}`)).json() } catch { await sleep(200); continue }
      for (const command of commands) handle(command)
    }
  }
  const post = (path, body) => fetch(control + path, { method: 'POST', body })
  async function handle(command) {
    if (command.type === 'cancel') {
      const state = streams.get(command.id)
      if (state) state.cancelled = true
      window.repogoStreamCancel(command.stream).catch(() => {})
      return
    }
    if (command.type !== 'open') return
    let response
    try {
      response = await window.repogoStreamOpen(command.request)
    } catch (error) {
      return post('/__lab/answer', JSON.stringify({ id: command.id, error: String(error?.message ?? error) }))
    }
    await post('/__lab/answer', JSON.stringify({ id: command.id, status: response.status, headers: response.headers, stream: response.stream }))
    pump(command.id, response.stream)
  }
  // Reads the body as fast as the runtime gives it; one POST at a time carries whatever has come since the last.
  async function pump(id, stream) {
    const state = { cancelled: false, parts: [], done: false, error: false, wake: null }
    streams.set(id, state)
    const sender = (async () => {
      for (;;) {
        if (!state.parts.length && !state.done) await new Promise((resolve) => { state.wake = resolve })
        const parts = state.parts.splice(0)
        const done = state.done && !state.parts.length
        let length = 0
        for (const part of parts) length += part.byteLength
        const body = new Uint8Array(length)
        let offset = 0
        for (const part of parts) { body.set(part, offset); offset += part.byteLength }
        await post(`/__lab/chunk?id=${id}${done ? '&done=1' : ''}${state.error ? '&error=1' : ''}`, body).catch(() => {})
        if (done) return
      }
    })()
    try {
      for (;;) {
        if (state.cancelled) break
        const chunk = await window.repogoStreamRead(stream, { binary: true })
        if (chunk.done) break
        state.parts.push(chunk.body)
        state.wake?.(); state.wake = null
      }
    } catch { state.error = true }
    state.done = true
    state.wake?.(); state.wake = null
    await sender
    streams.delete(id)
  }

  // ----- The site, through the agent in its page
  let frame = document.getElementById('site')
  const loads = []
  const calls = new Map()
  let nextCall = 0
  addEventListener('message', (e) => {
    const message = e.data
    if (!message?.lab || e.source !== frame.contentWindow) return
    if (message.kind === 'loaded') loads.push(message)
    else if (message.kind === 'answer') calls.get(message.call)?.(message.value)
    else if (message.kind === 'error') event({ kind: 'error', view: 'browser', text: message.text })
  })
  function ask(op, extra = {}, timeout = 2000) {
    return new Promise((resolve) => {
      const call = ++nextCall
      const timer = setTimeout(() => { calls.delete(call); resolve(undefined) }, timeout)
      calls.set(call, (value) => { clearTimeout(timer); calls.delete(call); resolve(value) })
      frame.contentWindow?.postMessage({ labCall: call, op, ...extra }, '*')
    })
  }
  async function until(op, extra) {
    const deadline = performance.now() + 30000
    while (performance.now() < deadline) {
      if (await ask(op, extra, 1000) === true) return
      await sleep(50)
    }
    throw new Error('Browser assertion timed out')
  }

  const phases = []
  async function measure(phase, begin) {
    const eventStart = performance.now()
    const errorsBefore = errorCount
    event({ kind: 'phase-start', phase })
    show(`Loading ${lab.route} (${phase})`)
    // A new frame for each load, so the last document can't pass for this one.
    const seen = loads.length
    const next = document.createElement('iframe')
    next.credentialless = true
    next.setAttribute('credentialless', '')
    next.id = 'site'
    frame.replaceWith(next)
    frame = next
    frame.src = lab.site + lab.route
    const deadline = performance.now() + 180000
    while (!loads.slice(seen).some((load) => load.path === lab.route.split('?')[0])) {
      if (performance.now() > deadline) throw new Error(`Navigation timed out: ${lab.route}`)
      await sleep(20)
    }
    status.style.display = 'none'
    const loadMS = performance.now() - begin
    let error = null
    try {
      for (const check of lab.checks) {
        if (check.click) {
          await until('check', { selector: check.click, text: null })
          await ask('click', { selector: check.click })
        } else await until('check', { selector: check.selector, text: check.text ?? null })
      }
    } catch (failure) { error = String(failure.message) }
    const checksMS = performance.now() - begin
    const metrics = await ask('metrics') ?? null
    const errors = errorCount - errorsBefore
    phases.push({ phase, loadMS: Math.round(loadMS), checksMS: Math.round(checksMS), checks: lab.checks.length, error, errors,
      status: error || errors ? 'failed' : lab.checks.length ? 'passed' : 'unverified', metrics, startedMS: Math.round(eventStart) })
    if (error) throw new Error(`${phase}: ${error}`)
  }

  // `?restart`: the project opened again, in a new page on the same origin, so what the first start kept (the OPFS
  // store, the list of what it read, SWC's results) is there to use, as a reopen in RepoGo is.
  const restart = new URLSearchParams(location.search).has('restart')

  async function run() {
    poll()
    show(`Starting ${lab.command.join(' ')}`)
    while (typeof window.repogoSpawn !== 'function') await sleep(10)
    event({ kind: 'browser-capabilities', value: { userAgent: navigator.userAgent, crossOriginIsolated: self.crossOriginIsolated,
      sharedArrayBuffer: typeof SharedArrayBuffer, hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory ?? null } })
    event({ kind: 'command', command: lab.command.join(' ') })
    const spawnStart = performance.now()
    const answer = await window.repogoSpawn(lab.command[0], lab.command.slice(1), lab.env, lab.directory, lab.fetchToken)
    event({ kind: 'spawned', ms: Math.round(performance.now() - spawnStart), answer })
    // Cold (and restart) count from this page's navigation, as the WebView Lab counts from loading host.html.
    if (restart) return measure('restart', 0)
    await measure('cold', 0)
    await measure('warm', performance.now())
  }
  run().then(() => null, (error) => String(error?.message ?? error)).then(async (error) => {
    await sleep(300)
    if (error) show(`Runtime Lab\n\n${error}`)
    const last = Boolean(error) || restart || !lab.restart
    await post('/__lab/report', JSON.stringify({ error, phases, final: last })).catch(() => {})
    if (last) return
    // The runtime stopped (its OPFS store closed), then this page again from nothing.
    await window.repogoStop?.().catch(() => {})
    location.replace('/__lab/shell.html?restart')
  })
})()
