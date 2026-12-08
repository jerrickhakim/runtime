(() => {
  // Runtime Lab's agent in the site's page (engine `chrome`), added by the app to the site's HTML: the shell page, in
  // another origin, asks it for checks, clicks and timings, and hears its errors and loads.
  if (window.__labAgent) return
  window.__labAgent = true
  const doc = Math.random().toString(36).slice(2)
  const post = (message) => parent.postMessage({ lab: true, doc, ...message }, '*')
  addEventListener('error', (e) => post({ kind: 'error', text: String(e.message || 'Resource load error').slice(0, 4000) }), true)
  addEventListener('unhandledrejection', (e) => post({ kind: 'error', text: String(e.reason?.stack ?? e.reason).slice(0, 4000) }))
  const original = console.error
  console.error = (...args) => { post({ kind: 'error', text: args.map(String).join(' ').slice(0, 4000) }); original.apply(console, args) }
  addEventListener('message', (e) => {
    const call = e.data
    if (!call?.labCall || e.source !== parent) return
    let value = null
    try {
      if (call.op === 'check') {
        const found = document.querySelector(call.selector)
        value = !!found && (call.text == null || found.textContent.includes(call.text))
      } else if (call.op === 'click') {
        const found = document.querySelector(call.selector)
        if (found) found.click()
        value = !!found
      } else if (call.op === 'metrics') {
        const navigation = performance.getEntriesByType('navigation')[0]
        value = { navigation: navigation ? navigation.toJSON() : null,
          paints: performance.getEntriesByType('paint').map((x) => ({ name: x.name, startTime: x.startTime })),
          resources: performance.getEntriesByType('resource').length }
      }
    } catch {}
    post({ kind: 'answer', call: call.labCall, value })
  })
  const loaded = () => post({ kind: 'loaded', path: location.pathname })
  if (document.readyState === 'complete') loaded()
  else addEventListener('load', loaded)
})()
