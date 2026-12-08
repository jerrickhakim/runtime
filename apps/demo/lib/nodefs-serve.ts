// One nodefs-serve per Next.js example: the Swift NodeFS routes the iPhone app answers, so the demo's Node
// runtime reads the example's installed packages through the same code as the phone, at the same speed.
import { spawn } from 'node:child_process'
import path from 'node:path'

const binary = path.join(process.cwd(), '..', '..', '.build', 'release', 'nodefs-serve')
const runtimeFolder = path.join(process.cwd(), '..', '..', 'Sources', 'WebRuntime', 'Runtime', 'node')

// Kept on globalThis so a reload of this module in `next dev` reuses the running servers.
const servers: Map<string, Promise<string>> = ((globalThis as { nodeFSServers?: Map<string, Promise<string>> })
  .nodeFSServers ??= new Map())

/** The origin of the nodefs-serve answering for the project in `root`, started on first use. */
export function nodeFSOrigin(root: string): Promise<string> {
  let server = servers.get(root)
  if (!server) {
    server = start(root)
    servers.set(root, server)
    server.catch(() => servers.delete(root))
  }
  return server
}

function start(root: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['--root', root, '--static', runtimeFolder], { stdio: ['ignore', 'pipe', 'inherit'] })
    let output = ''
    child.stdout.on('data', (bytes) => {
      output += bytes
      const ready = /ready (\d+)/.exec(output)
      if (ready) resolve(`http://127.0.0.1:${ready[1]}`)
    })
    child.on('error', (error) => reject(new Error(`nodefs-serve didn't start (${error.message}); run \`bun run setup\``)))
    child.on('exit', (code) => {
      servers.delete(root)
      reject(new Error(`nodefs-serve exited with ${code}`))
    })
    process.once('exit', () => child.kill())
  })
}
