// node:test, the parts scripts and Node's own tests use: test() (and suite/describe, it), subtests through the
// context's test(), the hooks, the skip/todo/only options, and t.assert. Tests run in order, one at a time, starting
// once the script's own code has run, as Node's do. Each is reported as Node's default TAP-like reporter writes it
// (`ok 1 - name`, `not ok 2 - name` with the error), and a failure makes the process's exit code 1. Not here: the
// test runner (`node --test`), mocks, snapshots, watch mode, and reporters other than this one.
export function createNodeTest({ process, assert }) {
  const queue = []
  let running = null
  let counter = 0
  let failed = 0
  // The suite whose body is running (describe's), where test()/it() and the hooks belong.
  let collecting = null

  const write = (text) => process.stdout.write(`${text}\n`)
  const indent = (depth) => '    '.repeat(depth)

  class TestContext {
    constructor(node) {
      this.node = node
      this.name = node.name
      this.signal = node.controller.signal
      this.assert = assert
    }
    get fullName() {
      const names = []
      for (let at = this.node; at && at.parent; at = at.parent) names.unshift(at.name)
      return names.join(' > ')
    }
    test(...args) {
      return this.node.add(normalize(args), this.node)
    }
    diagnostic(message) {
      this.node.diagnostics.push(String(message))
    }
    skip(message) {
      this.node.skip = message ?? true
    }
    todo(message) {
      this.node.todo = message ?? true
    }
    plan(count) {
      this.node.plan = count
    }
    before(fn) { this.node.hooks.before.push(fn) }
    after(fn) { this.node.hooks.after.push(fn) }
    beforeEach(fn) { this.node.hooks.beforeEach.push(fn) }
    afterEach(fn) { this.node.hooks.afterEach.push(fn) }
  }

  class Node {
    constructor({ name, options, fn }, parent, suite = false) {
      this.name = name
      this.options = options
      this.fn = fn
      this.parent = parent
      this.suite = suite
      this.children = []
      this.hooks = { before: [], after: [], beforeEach: [], afterEach: [] }
      this.diagnostics = []
      this.skip = options.skip ?? false
      this.todo = options.todo ?? false
      this.plan = options.plan ?? null
      this.controller = new AbortController()
      this.error = null
      this.done = null
    }
    add(spec, parent) {
      const child = new Node(spec, parent)
      parent.children.push(child)
      // A subtest started from a running test runs now (awaited by its parent before it ends); one declared in a
      // suite's body runs when the suite does.
      if (parent.running) return (child.done = child.run(parent.depth + 1, parent.children.length))
      return new Promise((resolve) => (child.settle = resolve))
    }
    // Hooks of the suites above, outermost first.
    inherited(kind) {
      const hooks = []
      for (let at = this.parent; at; at = at.parent) hooks.unshift(...at.hooks[kind])
      return hooks
    }
    async run(depth, number) {
      this.depth = depth
      const start = performance.now()
      if (!this.skip && !this.todo) {
        const context = new TestContext(this)
        this.running = true
        try {
          if (this.suite) {
            // The body declares the suite's tests and hooks; they run after it.
            const outer = collecting
            collecting = this
            try {
              await this.fn?.call(context, context)
            } finally {
              collecting = outer
            }
            for (const hook of this.hooks.before) await hook.call(context, context)
            for (const [at, child] of this.children.entries()) await child.run(depth + 1, at + 1)
            for (const hook of this.hooks.after) await hook.call(context, context)
          } else {
            for (const hook of this.inherited('beforeEach')) await hook.call(context, context)
            await call(this.fn, context, this.options.timeout)
            // Subtests it started, and any declared and never awaited, finish before it does.
            for (const [at, child] of this.children.entries()) await (child.done ??= child.run(depth + 1, at + 1))
            for (const hook of this.hooks.after) await hook.call(context, context)
            for (const hook of this.inherited('afterEach').reverse()) await hook.call(context, context)
          }
          const failedChild = this.children.find((child) => child.error)
          if (failedChild && !this.error) this.error = new Error(`${this.children.filter((child) => child.error).length} subtest failed`)
        } catch (error) {
          this.error = error
        } finally {
          this.running = false
          this.controller.abort()
        }
      }
      this.report(depth, number, performance.now() - start)
      this.settle?.()
      return undefined
    }
    report(depth, number, ms) {
      const pad = indent(depth)
      const directive = this.skip ? ` # SKIP${typeof this.skip === 'string' ? ` ${this.skip}` : ''}`
        : this.todo ? ` # TODO${typeof this.todo === 'string' ? ` ${this.todo}` : ''}` : ''
      if (this.children.length) write(`${pad}    1..${this.children.length}`)
      write(`${pad}${this.error && !this.todo ? 'not ok' : 'ok'} ${number} - ${this.name}${directive}`)
      write(`${pad}  ---\n${pad}  duration_ms: ${ms.toFixed(3)}`)
      if (this.error && !this.todo) {
        const text = this.error?.stack ?? String(this.error)
        write(`${pad}  error: |-\n${text.split('\n').map((line) => `${pad}    ${line}`).join('\n')}`)
        if (depth === 0) failed++
      }
      write(`${pad}  ...`)
      for (const line of this.diagnostics) write(`${pad}# ${line}`)
    }
  }

  // A test's function: with a second parameter it takes a done callback; its promise is awaited; `timeout` bounds it.
  function call(fn, context, timeout) {
    if (!fn) return undefined
    const ran = fn.length >= 2
      ? new Promise((resolve, reject) => {
        const result = fn.call(context, context, (error) => (error ? reject(error) : resolve()))
        if (result && typeof result.then === 'function') {
          reject(Object.assign(new Error('passed a callback but also returned a Promise'), { code: 'ERR_TEST_FAILURE' }))
        }
      })
      : fn.call(context, context)
    if (!(timeout > 0 && timeout < Infinity) || !ran || typeof ran.then !== 'function') return ran
    let timer
    return Promise.race([ran, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`test timed out after ${timeout}ms`), { code: 'ERR_TEST_FAILURE' })), timeout)
    })]).finally(() => clearTimeout(timer))
  }

  // test([name][, options][, fn]), as Node takes its arguments.
  function normalize(args) {
    let [name, options, fn] = args
    if (typeof name === 'function') [name, options, fn] = [name.name || '<anonymous>', {}, name]
    else if (typeof options === 'function') [options, fn] = [{}, options]
    if (typeof name === 'object' && name !== null) [name, options, fn] = [fn?.name || '<anonymous>', name, options]
    return { name: name === undefined ? fn?.name || '<anonymous>' : String(name), options: options ?? {}, fn }
  }

  const root = { children: [], hooks: { before: [], after: [], beforeEach: [], afterEach: [] }, parent: null }

  function declare(args, suite) {
    const spec = normalize(args)
    if (collecting) {
      const child = new Node(spec, collecting, suite)
      collecting.children.push(child)
      return new Promise((resolve) => (child.settle = resolve))
    }
    const node = new Node(spec, root, suite)
    root.children.push(node)
    queue.push(node)
    start()
    return new Promise((resolve) => (node.settle = resolve))
  }

  // The top-level tests run after the script's own code, one at a time; the TAP plan and summary close the output.
  function start() {
    if (running) return
    running = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      write('TAP version 13')
      for (const hook of root.hooks.before) await hook()
      while (queue.length) {
        const node = queue.shift()
        await node.run(0, ++counter)
      }
      for (const hook of root.hooks.after) await hook()
      write(`1..${counter}`)
      write(`# tests ${counter}\n# pass ${counter - failed}\n# fail ${failed}`)
      if (failed) process.exitCode = 1
    })()
  }

  const hook = (kind) => (fn) => (collecting ?? root).hooks[kind].push(fn)
  const test = (...args) => declare(args, false)
  const suite = (...args) => declare(args, true)
  for (const kind of ['skip', 'todo', 'only']) {
    test[kind] = (...args) => {
      const spec = normalize(args)
      return declare([spec.name, { ...spec.options, [kind]: true }, spec.fn], false)
    }
    suite[kind] = (...args) => {
      const spec = normalize(args)
      return declare([spec.name, { ...spec.options, [kind]: true }, spec.fn], true)
    }
  }
  return Object.assign(test, {
    test,
    it: test,
    suite,
    describe: suite,
    before: hook('before'),
    after: hook('after'),
    beforeEach: hook('beforeEach'),
    afterEach: hook('afterEach'),
    run: () => {
      throw Object.assign(new Error("node:test's run() (the test runner) isn't in the runtime"), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
    },
  })
}
