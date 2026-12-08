// The technologies an example is built with, for its icons on the home page. The icons are svgl's
// (https://svgl.app), in public/stack: `dark` is the one for a dark background, where it differs.
export type Tech = { name: string; light: string; dark?: string }

export const techs = {
  next: { name: 'Next.js', light: '/stack/nextjs_icon_dark.svg' },
  sveltekit: { name: 'SvelteKit', light: '/stack/svelte.svg' },
  nuxt: { name: 'Nuxt', light: '/stack/nuxt.svg' },
  astro: { name: 'Astro', light: '/stack/astro_light.svg', dark: '/stack/astro_dark.svg' },
  reactRouter: { name: 'React Router', light: '/stack/reactrouter.svg' },
  tanstack: { name: 'TanStack Router', light: '/stack/tanstack_light.svg', dark: '/stack/tanstack_dark.svg' },
  svelte: { name: 'Svelte', light: '/stack/svelte.svg' },
  vue: { name: 'Vue', light: '/stack/vue.svg' },
  react: { name: 'React', light: '/stack/react_light.svg', dark: '/stack/react_dark.svg' },
  express: { name: 'Express', light: '/stack/expressjs.svg', dark: '/stack/expressjs_dark.svg' },
  hono: { name: 'Hono', light: '/stack/hono.svg' },
  nest: { name: 'NestJS', light: '/stack/nestjs.svg' },
  node: { name: 'Node.js', light: '/stack/nodejs.svg' },
  tailwind: { name: 'Tailwind CSS', light: '/stack/tailwindcss.svg' },
  vite: { name: 'Vite', light: '/stack/vite.svg' },
  typescript: { name: 'TypeScript', light: '/stack/typescript.svg' },
} satisfies Record<string, Tech>

export type TechId = keyof typeof techs

// The package that says a project uses each, most telling first: the first one found names the project. A
// framework hides what it's built on (SvelteKit's svelte, Nuxt's vue, React Router's react).
const packages: [TechId, string, TechId[]?][] = [
  ['next', 'next', ['react']],
  ['sveltekit', '@sveltejs/kit', ['svelte']],
  ['nuxt', 'nuxt', ['vue']],
  ['astro', 'astro'],
  ['reactRouter', 'react-router', ['react']],
  ['tanstack', '@tanstack/react-router', ['react']],
  ['svelte', 'svelte'],
  ['vue', 'vue'],
  ['react', 'react'],
  ['express', 'express'],
  ['hono', 'hono'],
  ['nest', '@nestjs/core'],
  ['tailwind', 'tailwindcss'],
  ['vite', 'vite'],
  ['typescript', 'typescript'],
]

/** Ids most telling first, as `packages` orders them: for the headline's frameworks. */
export const byRank = (a: TechId, b: TechId) => rank.indexOf(a) - rank.indexOf(b)
// Node.js, which no package names, after the servers it runs.
const rank = packages.map(([id]) => id).flatMap((id) => (id === 'nest' ? [id, 'node' as const] : [id]))

/** An example's technologies from its package.json's dependencies, the one that names it first. */
export function stackOf(dependencies: Record<string, string>): TechId[] {
  const stack: TechId[] = []
  const hidden = new Set<TechId>()
  for (const [id, name, hides = []] of packages) {
    if (!(name in dependencies) || hidden.has(id)) continue
    stack.push(id)
    hides.forEach((one) => hidden.add(one))
  }
  // A server with no framework runs on Node itself.
  if (stack[0] === 'express' || stack[0] === 'hono' || stack[0] === 'nest') stack.splice(1, 0, 'node')
  return stack
}
