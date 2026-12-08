// pnpm-lock.yaml as the installer reads it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fromPnpmLock } from '../src/pnpm-lock.js'

const project = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      a:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  a@1.0.0:
    resolution: {integrity: sha512-AAAA}

snapshots:

  a@1.0.0: {}
`

test("a lockfile with pnpm's own environment first (pnpm 11+) installs the project's document", () => {
  const environment = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.3.4
        version: 12.3.4
`
  assert.deepEqual(fromPnpmLock(`${environment}\n---\n${project}`), fromPnpmLock(project))
})
