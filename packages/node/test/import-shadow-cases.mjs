export const shadowCases = [
  'function make() { for (var value = []; value.length < 2;) value.push(1); return value }',
  'function make() { for (var value of [1, 2]) {} return value }',
  'function make() { for (var value in { last: true }) {} return value }',
  'function make() { const before = typeof value; for (var value = 2; value < 3; value++) {} return [before, value] }',
  'function make() { for (let value of [1, 2]) {} return value }',
  'function make() { for (const value of [1, 2]) {} return value }',
  'function make() { for (var { value } of [{ value: 2 }]) {} return () => value }',
]
