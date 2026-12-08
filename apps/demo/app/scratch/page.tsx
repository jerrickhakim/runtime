import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { listExamples } from '@/lib/examples'
import { Dashboard } from './dashboard'

export const metadata: Metadata = { title: 'Scratch: dashboard' }

// On a phone the preview fills the screen, under the notch and home bar, and focusing the route doesn't zoom.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, viewportFit: 'cover' }

// trees.software's faces for the Files panel: Geist, and Geist Mono for code in place of the site's licensed Berkeley Mono.
const geist = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })

// A layout sketch for the home page as a dashboard: the running app on the stage, and a router floating over it. Picking a project loads its files and starts it with @repogo/runtime.
export default async function Scratch() {
  // The bundler's examples don't run through the SDK, so they're left out for now.
  const examples = (await listExamples()).filter((example) => example.engine === 'runtime')
  return (
    <div className={`${geist.variable} ${geistMono.variable}`}>
      <Dashboard projects={examples.map(({ name, description, stack }) => ({ name, description, stack }))} />
    </div>
  )
}
