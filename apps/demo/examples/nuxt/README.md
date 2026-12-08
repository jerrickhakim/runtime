# Nuxt

The Nuxt minimal starter, with two pages, a counter and a Nitro API route (`server/api/hello.ts`), styled with
Tailwind CSS 4 (`@tailwindcss/vite`) in light and dark, as the system is set.

It pins Nuxt 4.4.8, the last Nuxt on Vite 7: Nuxt 4.5 moved to Vite 8, whose Rolldown needs shared memory, which
the runtime's sessions don't have yet. `nuxt dev --no-fork` runs the dev server in Nuxt's own process rather than a
child. Devtools are off.

```sh
npm install
npm run dev
```
