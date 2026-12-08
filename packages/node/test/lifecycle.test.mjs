import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lifecycle } from '../app/lifecycle.js'

test('lifecycle preserves filesystem request payloads and options', async () => {
  const payload = new Uint8Array([1, 2, 3])
  const options = { recursive: true }
  const response = { status: 200 }
  const calls = []
  const transport = lifecycle(() => {}).transport({
    send(...args) { calls.push(args); return response },
    async sendAsync(...args) { calls.push(args); return response },
  }, 'filesystem')
  assert.equal(transport.send('mkdir', '/.next/dev', options), response)
  assert.equal(await transport.sendAsync('write', '/file', payload), response)
  assert.deepEqual(calls, [['mkdir', '/.next/dev', options], ['write', '/file', payload]])
  assert.equal(calls[0][2], options)
  assert.equal(calls[1][2], payload)
})

test('lifecycle aggregates transport counts and failures without logging paths or payloads', async () => {
  let clock = 0
  const logs = []
  const timing = lifecycle(line => logs.push(JSON.parse(line.slice('lifecycle '.length))), () => clock)
  const transport = timing.transport({
    send() { clock += 3; return { status: 200, body: new Uint8Array(4) } },
    async sendAsync() { clock += 5; throw Error('private contents') },
  }, 'loopback')
  transport.send('read', '/private-path')
  await assert.rejects(transport.sendAsync('read', '/private-path'))
  timing.checkpoint('runtime-created')
  clock += 2
  timing.checkpoint('next-created')
  timing.filesystem('startup-filesystem')
  assert.equal(logs[0].stageMS, 8)
  assert.equal(logs[1].stageMS, 2)
  assert.deepEqual(logs[2].operations['loopback:read'], { calls: 2, summedMS: 8, bytes: 4, failures: 1 })
  assert.equal(logs[2].cumulative, true)
  assert.ok(!JSON.stringify(logs).includes('private'))
})
