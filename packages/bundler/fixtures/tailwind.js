// Vite + React + Tailwind v4, set up the way the Tailwind docs tell you to:
// `@tailwindcss/vite` in the config, `@import "tailwindcss"` in the entry CSS.
// Deliberately also exercises the three things the browser engine can't take
// raw — a local @import, a remote font @import, and a `@plugin` directive.
export const files = {
  '/index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Vite + React + Tailwind</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,

  '/src/main.tsx': `import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
`,

  '/src/App.tsx': `import { useState } from 'react'
import { motion } from 'motion/react'
import './App.css'

function App() {
  const [count, setCount] = useState(0)

  return (
    <div className="stack min-h-screen justify-center bg-slate-900">
      {/* Mount animation. Motion is hook-heavy, so a duplicated React would
          throw "invalid hook call" right here rather than fail quietly. */}
      <motion.h1
        className="text-4xl font-bold text-white"
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        Vite + Tailwind
      </motion.h1>
      <motion.button
        className="rounded-lg bg-red-500 px-4 py-2 text-white"
        whileTap={{ scale: 0.9 }}
        onClick={() => setCount((count) => count + 1)}
      >
        count is {count}
      </motion.button>
      {/* State-driven animation: motion writes the width every frame, so a
          non-zero width proves the runtime is actually driving styles. */}
      <div className="h-2 w-64 overflow-hidden rounded-full bg-slate-700">
        <motion.div
          data-testid="bar"
          className="h-full bg-emerald-400"
          animate={{ width: Math.min(count * 64, 256) }}
          transition={{ type: 'spring', stiffness: 200, damping: 24 }}
        />
      </div>
      {/* A class that only exists after a click — the engine has to generate it
          at runtime, since nothing scanned it at startup. */}
      <p className={count > 0 ? 'brand-note italic' : 'brand-note'}>themed via @theme</p>
    </div>
  )
}

export default App
`,

  '/src/index.css': `@import url('https://fonts.googleapis.com/css2?family=Inter&display=swap');
@import "tailwindcss";
@import "./theme.css";
@plugin "@tailwindcss/typography";

.brand-note {
  color: var(--color-brand);
}
`,

  // A stylesheet that uses @apply without importing tailwind. v4 requires the
  // @reference marker for this to resolve at all — including in a real build.
  '/src/App.css': `@reference "tailwindcss";

.stack {
  @apply flex flex-col items-center gap-4;
}
`,

  '/src/theme.css': `@theme {
  --color-brand: oklch(0.72 0.19 150);
}
`,

  '/vite.config.ts': `import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
})
`,

  '/package.json': `{
  "name": "vite-react-tailwind",
  "private": true,
  "type": "module",
  "dependencies": {
    "motion": "^12.0.0",
    "react": "^19.1.0",
    "react-dom": "^19.1.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.1.0",
    "tailwindcss": "^4.1.0",
    "vite": "^7.0.0"
  }
}
`,
};
