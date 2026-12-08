import { Counter, OgPreview } from './counter'
import { card } from './styles'
import { RuntimeMark, Stream, Todos, TryTheApi } from './todos'

export default function Home() {
  return (
    <main className="mx-auto grid max-w-[38rem] grid-cols-1 gap-4 px-5 pt-12 pb-16">
      <header className="pb-2 text-center">
        <div className="inline-flex items-center gap-3.5">
          <svg viewBox="0 0 180 180" role="img" aria-label="Next.js" className="size-11">
            <circle cx="90" cy="90" r="90" />
            <path d="M149.508 157.52L69.142 54H54V125.97H66.1136V69.3836L139.999 164.845C143.333 162.614 146.509 160.165 149.508 157.52Z" fill="url(#next-a)" />
            <rect x="115" y="54" width="12" height="72" fill="url(#next-b)" />
            <defs>
              <linearGradient id="next-a" x1="109" y1="116.5" x2="144.5" y2="160.5" gradientUnits="userSpaceOnUse"><stop stopColor="white" /><stop offset="1" stopColor="white" stopOpacity="0" /></linearGradient>
              <linearGradient id="next-b" x1="121" y1="54" x2="120.799" y2="106.875" gradientUnits="userSpaceOnUse"><stop stopColor="white" /><stop offset="1" stopColor="white" stopOpacity="0" /></linearGradient>
            </defs>
          </svg>
          <span className="text-2xl font-light text-zinc-500" aria-hidden="true">+</span>
          <RuntimeMark />
        </div>
        <h1 className="mt-4 mb-1.5 text-3xl font-bold tracking-tight">Next.js in the browser</h1>
        <p className="mx-auto max-w-md text-zinc-500 dark:text-zinc-400">Rendered by next dev, running in a Web Worker on the Node runtime. Its API routes answer from this tab too.</p>
      </header>

      <section className={card} aria-labelledby="counter-title">
        <h2 id="counter-title" className="mb-3 font-semibold">Counter</h2>
        <Counter />
        <OgPreview />
      </section>

      <Todos />
      <TryTheApi />
      <Stream />

      <section className={card} aria-labelledby="about-title">
        <h2 id="about-title" className="mb-3 font-semibold">About</h2>
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-zinc-500 dark:text-zinc-400">Framework</dt><dd>Next.js 16, the App Router, Tailwind CSS and Zustand</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Runs on</dt><dd>The Node runtime, in this tab</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Server</dt><dd><code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">app/api/</code>: route handlers for the todos and an Open Graph image</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Edit</dt><dd><code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">app/page.tsx</code>: Fast Refresh updates the page as you save</dd>
        </dl>
      </section>
    </main>
  )
}
