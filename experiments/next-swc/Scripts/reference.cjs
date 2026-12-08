const fs = require('node:fs');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const root = path.resolve(__dirname, '..');
const start = performance.now();
const swc = require(path.join(root, '.build/reference/node_modules/@next/swc-wasm-nodejs'));
const initializationMS = performance.now() - start;
const folder = process.argv[2] || path.join(root, 'Tests/NextSWCTests/Fixtures');
const fixtures = fs.readdirSync(folder).filter(x => x.endsWith('.json')).map(x => JSON.parse(fs.readFileSync(path.join(folder, x))));
for (const fixture of fixtures) {
  try {
    const start = performance.now();
    const result = swc.transformSync(fixture.source, fixture.options);
    const seconds = (performance.now() - start) / 1000;
    if (fixture.expectError) { console.error(`Unexpected success: ${fixture.name}`); process.exit(1); }
    const times = [];
    for (let i=0; i<30; i++) {
      const start = performance.now();
      swc.transformSync(fixture.source, fixture.options);
      times.push((performance.now()-start)/1000);
    }
    console.log(JSON.stringify({name: fixture.name, result, seconds, warmSeconds: times, initializationMS}));
  } catch (error) {
    if (!fixture.expectError || !String(error).includes(fixture.errorContains)) throw error;
    console.log(JSON.stringify({name: fixture.name, error: String(error)}));
  }
}
