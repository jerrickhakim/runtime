import type { Metadata } from 'next'
import { demoDomain } from '@/lib/hosts'
import './globals.css'

export const metadata: Metadata = {
  title: 'Runtime demo',
  description: 'Node.js in your browser: npm install, next dev, Vite, Express and Hono, running in a Web Worker.',
  // Social previews need absolute image URLs: the deployed domain, or localhost in development.
  metadataBase: new URL(demoDomain === 'localhost' ? 'http://localhost:3000' : `https://${demoDomain}`),
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Extensions (dark-mode ones especially) write a style onto <html> before hydration.
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
