import { expect, test } from 'bun:test'
import { ansiColor, ansiSpans, createLogBuffer, parseLogLine } from './logs.js'

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve))

test('a line has its level, its stream and whether it is a metric', () => {
  expect(parseLogLine('warn: ⚠ careful\n', 1)).toEqual({ level: 'warn', stream: 'stderr', text: '⚠ careful', time: 1, metric: false, note: false })
  expect(parseLogLine('log: lifecycle {"phase":"x"}', 1)).toMatchObject({ level: 'log', stream: 'stdout', metric: true })
  expect(parseLogLine('crossOriginIsolated: true', 1)).toMatchObject({ level: 'log', text: 'crossOriginIsolated: true' })
})

test('the buffer keeps the newest lines and tells its listeners once a batch', async () => {
  const logs = createLogBuffer({ limit: 2 })
  let told = 0
  logs.subscribe(() => told++)
  logs.push('log: one')
  logs.push('log: two')
  logs.note('Restarting…')
  expect(logs.entries).toEqual([])
  await tick()
  expect(told).toBe(1)
  expect(logs.entries.map((entry) => [entry.id, entry.text, entry.note])).toEqual([[2, 'two', false], [3, 'Restarting…', true]])
  const before = logs.entries
  logs.clear()
  await tick()
  expect(logs.entries).toEqual([])
  expect(logs.entries).not.toBe(before)
})

test('follow takes a source’s lines until stopped', async () => {
  const listeners = new Set<(detail: { line: string }) => void>()
  const source = { on: (_: 'log', listener: (detail: { line: string }) => void) => { listeners.add(listener); return () => void listeners.delete(listener) } }
  const logs = createLogBuffer()
  const stop = logs.follow(source)
  for (const listener of listeners) listener({ line: 'error: boom' })
  stop()
  expect(listeners.size).toBe(0)
  await tick()
  expect(logs.entries.map((entry) => entry.stream)).toEqual(['stderr'])
})

test('ANSI colours become spans, and other escapes are dropped', () => {
  expect(ansiSpans('\x1b[32m✓\x1b[39m Ready in \x1b[1m1.2s\x1b[22m\x1b[2K')).toEqual([
    { text: '✓', fg: 2 },
    { text: ' Ready in ' },
    { text: '1.2s', bold: true },
  ])
  expect(ansiSpans('\x1b[38;5;196mred\x1b[0m \x1b[48;2;1;2;3mbg')).toEqual([{ text: 'red', fg: 196 }, { text: ' ' }, { text: 'bg', bg: '#010203' }])
  expect(ansiSpans('\x1b]8;;https://x.dev\x07link\x1b]8;;\x07')).toEqual([{ text: 'link' }])
  expect(ansiColor(196)).toBe('#ff0000')
  expect(ansiColor(232)).toBe('#080808')
  expect(ansiColor(1)).toBeUndefined()
})
