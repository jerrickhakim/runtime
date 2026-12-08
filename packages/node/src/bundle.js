// What dist/runtime.js exports to the worker: the runtime, and how a command line becomes what it runs, from
// @repogo/runtime's own rules so the SDK and a page agree. Only the bundle has them: plain Node, which the unit
// tests load runtime.js in, can't import the SDK's TypeScript.
export * from './runtime.js'
export { commandEnv, resolveCommand, runPlan } from '../../runtime/src/commands.ts'
