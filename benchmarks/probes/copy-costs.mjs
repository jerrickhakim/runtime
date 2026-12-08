// bun benchmarks/probes/copy-costs.mjs
// Isolated source-module probes, NOT a shipped-runtime or application benchmark.
import { mkdtempSync, cpSync, symlinkSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir, cpus, release } from 'node:os'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
const repo = resolve(import.meta.dirname, '../..')
const temp = mkdtempSync(join(tmpdir(), 'runtime-copy-probe-'))
const hash = x => createHash('sha256').update(x).digest('hex')
cpSync(join(repo, 'packages/node/src'), join(temp, 'src'), { recursive: true })
symlinkSync(join(repo, 'packages/node/node_modules'), join(temp, 'node_modules'))
const original = readFileSync(join(temp, 'src/http.js'), 'utf8')
const before = 'this.sendOut(new Uint8Array(Buffer.concat(chunks.map(({ chunk }) => Buffer.from(chunk)))))'
const after = `let length = 0
    for (const { chunk } of chunks) length += chunk.length
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const { chunk } of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    this.sendOut(bytes)`
if (original.split(before).length !== 2) throw Error('Source changed: review the candidate before running')
writeFileSync(join(temp, 'entry.js'), "export { UpgradedSocket } from './src/http.js'; export { files } from './src/files.js'; export { Buffer } from './src/buffer.js';")
const artifacts = {}
for (const side of ['base', 'change']) {
 writeFileSync(join(temp, 'src/http.js'), (side === 'base' ? original : original.replace(before, after)) + '\nexport { UpgradedSocket };\n')
 const aliases = { buffer: join(temp, 'node_modules/buffer/index.js'), events: join(temp, 'node_modules/events/events.js'), string_decoder: join(temp, 'node_modules/string_decoder/lib/string_decoder.js'), process: join(temp, 'src/process-shim.cjs') }
 const built = await Bun.build({ entrypoints: [join(temp, 'entry.js')], target: 'browser', format: 'esm', plugins: [{ name: 'runtime-aliases', setup(build) { build.onResolve({ filter: /^(buffer|events|string_decoder|process)$/ }, args => ({ path: aliases[args.path] })) } }] })
 if (!built.success) throw Error(String(built.logs))
 artifacts[side] = await built.outputs[0].text()
 writeFileSync(join(temp, side + '.js'), artifacts[side])
}
const ops = readFileSync(join(import.meta.dirname, 'copy-costs-ops.js'))
const timing = readFileSync(join(repo, 'benchmarks/micro/timing.js'))
const report = { finding: ['websocket-write-copies', 'memory-append-growth'], startedAt: new Date().toISOString(), commit: execFileSync('git', ['rev-parse','HEAD'], {cwd:repo,encoding:'utf8'}).trim(), workingTree: execFileSync('git',['status','--short'],{cwd:repo,encoding:'utf8'}).trim(), host: {cpu:cpus()[0].model,os:release()}, sourceHashes: Object.fromEntries(['http.js','memory.js','files.js','buffer.js','process-shim.cjs'].map(f=>[f,hash(readFileSync(join(repo,'packages/node/src',f)))])), builds:Object.fromEntries(Object.entries(artifacts).map(([k,v])=>[k,hash(v)])), harnessHash:hash(readFileSync(import.meta.filename)+ops+timing), snapshotFolder:temp, conditions:'Source modules bundled in isolation; sequential Chromium/WebKit; fresh pages B/C/B/C. Seven samples, 20 ms target, 100 ms warmup. Background activity uncontrolled. No runtime worker/Swift/network, OS CPU, heap or iOS measurements. Append code identical on both sides; repeated observations only.', engines:{} }
const page = `<script type="module">import {timeOps} from '/timing.js'; import {makeOps,checkSocket} from '/ops.js'; window.run=async(side)=>{const R=await import('/'+side+'.js'); await checkSocket(R); return timeOps(makeOps(R));}</script>`
const assets = {'/':page, '/ops.js':ops, '/timing.js':timing, '/base.js':artifacts.base, '/change.js':artifacts.change}
const server=createServer((req,res)=>{ const body=assets[req.url]; if(body===undefined)return res.writeHead(404).end(); res.writeHead(200,{'Content-Type':req.url==='/'?'text/html':'text/javascript'});res.end(body) })
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let errors=0
try {
 const {chromium,webkit}=createRequire(join(repo,'apps/demo/package.json'))('@playwright/test')
 for(const [name,engine] of Object.entries({chromium,webkit})) {
  const browser=await engine.launch(); const runs=[];report.engines[name]={version:browser.version(),runs}
  try { for(const side of ['base','change','base','change']) {
   const page=await browser.newPage()
   try { await page.goto(`http://127.0.0.1:${server.address().port}/`);await page.waitForFunction(()=>window.run);const results=await page.evaluate(side=>window.run(side),side);runs.push({side,results});errors+=Object.values(results).filter(x=>x.status!=='ok').length;console.log(name,side,JSON.stringify(Object.fromEntries(Object.entries(results).map(([k,v])=>[k,v.medianUS??v.error])))) }
   catch(e){runs.push({side,error:String(e)});errors++}finally{await page.close()}
  }}finally{await browser.close()}
 }
}finally{await new Promise(r=>server.close(r))}
const file=report.startedAt.replace('T','_').replaceAll(':','-').replace(/\.\d+Z$/,'')+'_copy-costs.json'
writeFileSync(join(repo,'benchmarks',file),JSON.stringify(report,null,2)+'\n');console.log(file);if(errors)process.exitCode=1
