import { expect, test } from 'bun:test'
import { normalizeTree, projectPath, RuntimeError } from './index.ts'

test('project paths are absolute from the project root', () => {
  expect(projectPath('app/page.tsx')).toBe('/app/page.tsx')
  expect(projectPath('/app//./page.tsx')).toBe('/app/page.tsx')
  expect(projectPath('app\\page.tsx')).toBe('/app/page.tsx')
})

test('paths outside the project are refused with a code', () => {
  for (const path of ['../secret', 'app/../../secret', '', '/', '.']) {
    expect(() => projectPath(path)).toThrow(RuntimeError)
    try {
      projectPath(path)
    } catch (error) {
      expect((error as RuntimeError).code).toBe('path-outside-project')
    }
  }
})

test('a tree keeps bytes as bytes and refuses two names for one file', () => {
  const logo = new Uint8Array([0, 255])
  expect(normalizeTree({ 'package.json': '{}', 'public/logo.png': logo })).toEqual({ '/package.json': '{}', '/public/logo.png': logo })
  expect(() => normalizeTree({ 'app/page.tsx': 'a', '/app/page.tsx': 'b' })).toThrow(/twice/)
})
