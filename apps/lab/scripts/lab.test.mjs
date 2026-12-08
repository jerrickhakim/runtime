import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { copyProject, digest, compare, excluded, dependencyFolders } from './lab.mjs'

test('staging excludes sensitive files and generated data without changing the source', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-test-'))
  try {
    const source = path.join(temp, 'source')
    fs.mkdirSync(source)
    fs.writeFileSync(path.join(source, 'app.js'), 'hello')
    // Synthetic filenames only; no real credentials are opened.
    for (const name of ['.env', '.env.local', '.npmrc', 'environment.json', 'private.pem']) fs.writeFileSync(path.join(source, name), '')
    const before = digest(source)
    const destination = path.join(temp, 'copy')
    copyProject(source, destination)
    assert.deepEqual(fs.readdirSync(destination), ['app.js'])
    assert.equal(digest(source), before)
    assert.equal(excluded('node_modules'), true)
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
})

test('staging refuses external symlinks and never writes inside the source', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-test-'))
  try {
    const source = path.join(temp, 'source')
    fs.mkdirSync(source)
    fs.writeFileSync(path.join(temp, 'outside'), 'test')
    fs.symlinkSync('../outside', path.join(source, 'escape'))
    assert.throws(() => copyProject(source, path.join(temp, 'copy')), /External symlink/)
    assert.throws(() => copyProject(source, path.join(source, 'copy')), /outside the source/)
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
})

test('comparisons require matching workloads, devices and successful checks', () => {
  const before = { status: 'passed', projectHash: 'p', workloadHash: 'w', harnessHash: 'h', deviceID: 'd', os: '26', phases: [{ phase: 'cold', checksMS: 100, thermalState: 0 }] }
  const after = { ...before, phases: [{ phase: 'cold', checksMS: 80, thermalState: 0 }] }
  assert.equal(compare(before, after)[0].changePercent.toFixed(0), '-20')
  assert.throws(() => compare(before, { ...after, status: 'failed' }), /passing/)
  assert.throws(() => compare(before, { ...after, workloadHash: 'different' }), /workloadHash/)
  assert.throws(() => compare(before, { ...after, deviceID: 'other' }), /deviceID/)
})

test('file packs preserve bytes and omit previous run reports', async () => {
  const { packCase } = await import('./lab.mjs')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-pack-'))
  try {
    fs.mkdirSync(path.join(root, 'project'))
    fs.mkdirSync(path.join(root, 'runtime'))
    fs.mkdirSync(path.join(root, 'runs'))
    fs.writeFileSync(path.join(root, 'project', 'binary'), Buffer.from([0, 255, 7]))
    fs.writeFileSync(path.join(root, 'case.json'), '{}')
    fs.writeFileSync(path.join(root, 'runs', 'old.json'), '{}')
    const output = path.join(root, 'test.labpack')
    packCase(root, output)
    const bytes = fs.readFileSync(output)
    const size = bytes.readUInt32BE(0)
    const entries = JSON.parse(bytes.subarray(4, 4 + size))
    assert.deepEqual(entries.map(x => x.path), ['project/binary', 'case.json'])
    assert.deepEqual([...bytes.subarray(4 + size, 7 + size)], [0, 255, 7])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a bun workspace keeps its links, and an app takes only the packages it needs, from where they really are', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-test-'))
  try {
    const source = path.join(temp, 'source')
    const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true }); fs.writeFileSync(path.join(source, file), text) }
    write('apps/web/package.json', JSON.stringify({ dependencies: { next: '1' } }))
    // bun: each package in node_modules/.bun/<name>@<version>/node_modules, its dependencies beside it.
    write('node_modules/.bun/next@1/node_modules/next/package.json', JSON.stringify({ dependencies: { helpers: '1' } }))
    write('node_modules/.bun/next@1/node_modules/helpers/package.json', '{}')
    write('node_modules/.bun/unused@1/node_modules/unused/package.json', '{}')
    fs.mkdirSync(path.join(source, 'apps/web/node_modules'), { recursive: true })
    fs.symlinkSync('../../../node_modules/.bun/next@1/node_modules/next', path.join(source, 'apps/web/node_modules/next'))
    fs.mkdirSync(path.join(source, 'node_modules/.bin'))
    fs.symlinkSync('/usr/bin/true', path.join(source, 'node_modules/.bin/tool'))
    const needed = dependencyFolders(fs.realpathSync(source), path.join(fs.realpathSync(source), 'apps/web'))
    assert.deepEqual([...needed].sort(), ['apps/web/node_modules/next', 'node_modules/.bun/next@1/node_modules/helpers', 'node_modules/.bun/next@1/node_modules/next'])
    const destination = path.join(temp, 'copy')
    copyProject(source, destination, true, needed)
    const link = path.join(destination, 'apps/web/node_modules/next')
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true)
    assert.equal(fs.existsSync(path.join(link, 'package.json')), true)
    assert.equal(fs.existsSync(path.join(destination, 'node_modules/.bun/next@1/node_modules/helpers/package.json')), true)
    assert.equal(fs.existsSync(path.join(destination, 'node_modules/.bun/unused@1')), false)
    assert.equal(fs.existsSync(path.join(destination, 'node_modules/.bin')), false)
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
})
