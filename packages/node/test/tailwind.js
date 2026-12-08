// The project's Tailwind CSS (src/app/globals.css) through @tailwindcss/postcss, as Next's PostCSS step runs
// it: with `require` from the runtime (oxide's JavaScript Scanner and lightningcss as WebAssembly, natives.js)
// or from Node (their native builds). e2e.mjs compares the two.
export async function compileTailwind(require, root = '') {
  const postcss = require('postcss')
  const tailwind = require('@tailwindcss/postcss')
  const from = `${root}/src/app/globals.css`
  // Tailwind looks for sources from `base`, by default the process's folder; here, the project.
  const result = await postcss([tailwind({ base: root || '/' })]).process(require('fs').readFileSync(from, 'utf8'), { from })
  return result.css
}
