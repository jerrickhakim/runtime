import { ImageResponse } from 'next/og'

// `?theme=dark` draws it dark, for a page shown dark.
const themes = {
  light: { background: '#fafafa', label: '#0284c7', title: '#18181b', detail: '#52525b' },
  dark: { background: '#18181b', label: '#38bdf8', title: '#fafafa', detail: '#a1a1aa' },
}

export function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const title = searchParams.get('title')?.slice(0, 100) || 'Next.js in the browser'
  const theme = themes[searchParams.get('theme') === 'dark' ? 'dark' : 'light']
  return new ImageResponse(
    (
      <div
        style={{
          height: '100%',
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.background,
          padding: 80,
        }}
      >
        <div style={{ fontSize: 32, fontWeight: 600, letterSpacing: 4, color: theme.label, textTransform: 'uppercase' }}>
          Next.js · Vercel OG
        </div>
        <div style={{ marginTop: 24, fontSize: 96, fontWeight: 700, color: theme.title, textAlign: 'center' }}>{title}</div>
        <div style={{ marginTop: 32, fontSize: 32, color: theme.detail }}>Rendered by next dev on the Node runtime</div>
      </div>
    ),
    { width: 1200, height: 630 },
  )
}
