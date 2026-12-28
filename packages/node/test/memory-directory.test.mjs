import test from 'node:test'
import assert from 'node:assert/strict'
import { files } from '../src/files.js'
import { memory } from '../src/memory.js'
import { createFS } from '../src/fs.js'

const fixture = () => {
  const lower = files({ '/src/base.js': 'base', '/src/nested/old.js': 'old', '/elsewhere/keep.js': 'keep' })
  return createFS(memory(lower))
}

test('memory directory listings merge the lower layer and track writes, overwrites and unlink', () => {
  const fs = fixture()
  fs.writeFileSync('/src/new.js', 'one')
  fs.writeFileSync('/src/new.js', 'two')
  fs.writeFileSync('/src/base.js', 'replacement')
  assert.deepEqual(fs.readdirSync('/src'), ['base.js', 'nested', 'new.js'])
  assert.deepEqual(fs.readdirSync('/src', { withFileTypes: true }).map((d) => [d.name, d.isFile(), d.isDirectory()]),
    [['base.js', true, false], ['nested', false, true], ['new.js', true, false]])
  fs.unlinkSync('/src/base.js')
  fs.unlinkSync('/src/new.js')
  assert.deepEqual(fs.readdirSync('/src'), ['nested'])
  fs.writeFileSync('/src/new.js', 'again')
  assert.deepEqual(fs.readdirSync('/src'), ['nested', 'new.js'])
  assert.deepEqual(fs.readdirSync('/elsewhere'), ['keep.js'])
})

test('memory directory index follows recursive removal, opaque recreation and changed types', () => {
  const fs = fixture()
  fs.mkdirSync('/src/nested/deep', { recursive: true })
  fs.writeFileSync('/src/nested/deep/new.js', 'new')
  fs.rmSync('/src/nested', { recursive: true })
  assert.deepEqual(fs.readdirSync('/src'), ['base.js'])
  fs.mkdirSync('/src/nested')
  assert.deepEqual(fs.readdirSync('/src/nested'), [])
  fs.rmdirSync('/src/nested')
  fs.writeFileSync('/src/nested', 'now a file')
  assert.equal(fs.readdirSync('/src', { withFileTypes: true }).find((d) => d.name === 'nested').isFile(), true)
})

test('memory directory rename copies merged descendants and clears source/destination listings', () => {
  const fs = fixture()
  fs.writeFileSync('/src/nested/new.js', 'new')
  fs.mkdirSync('/target')
  fs.renameSync('/src/nested', '/target/moved')
  assert.deepEqual(fs.readdirSync('/src'), ['base.js'])
  assert.deepEqual(fs.readdirSync('/target'), ['moved'])
  assert.deepEqual(fs.readdirSync('/target/moved'), ['new.js', 'old.js'])
  assert.equal(fs.readFileSync('/target/moved/old.js', 'utf8'), 'old')
  fs.renameSync('/target/moved/new.js', '/src/base.js')
  assert.deepEqual(fs.readdirSync('/target/moved'), ['old.js'])
  assert.equal(fs.readFileSync('/src/base.js', 'utf8'), 'new')
  assert.throws(() => fs.rmdirSync('/target/moved'), { code: 'ENOTEMPTY' })
  fs.unlinkSync('/target/moved/old.js')
  fs.rmdirSync('/target/moved')
  assert.deepEqual(fs.readdirSync('/target'), [])
})

test('memory lists direct children at root and across similarly named paths', () => {
  const fs = createFS(files({
    '/root.js': 'a', '/src/file.js': 'b', '/src/pkg/nested.js': 'c', '/src2/file.js': 'd',
    '/src/pkg2/other.js': 'e', '/文/🌱.js': 'f',
  }))
  assert.deepEqual(fs.readdirSync('/'), ['root.js', 'src', 'src2', '文'])
  assert.deepEqual(fs.readdirSync('/src'), ['file.js', 'pkg', 'pkg2'])
  assert.deepEqual(fs.readdirSync('/文'), ['🌱.js'])
  fs.renameSync('/src/pkg', '/moved')
  assert.deepEqual(fs.readdirSync('/moved'), ['nested.js'])
  assert.deepEqual(fs.readdirSync('/src/pkg2'), ['other.js'])
})
