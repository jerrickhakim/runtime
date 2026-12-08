import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { demoDomain } from '@/lib/hosts'
import { techs, type TechId } from '@/lib/stack'

export const alt = 'Runtime: load Next.js, Vite, SvelteKit and Node servers in a browser tab'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// The home page's hero in its dark theme (globals.css): the grid, the warm and cool glow, the title.
const colors = { bg: '#0a0a0a', card: '#141414', border: '#262626', fg: '#f5f5f5', muted: '#9ca3af' }
// The frameworks the headline names, then what else the library runs.
const leads: TechId[] = ['next', 'vite', 'sveltekit']
const stack: TechId[] = ['next', 'sveltekit', 'reactRouter', 'tanstack', 'vue', 'react', 'express', 'hono', 'node', 'tailwind', 'vite', 'typescript']

// Next.js's icon is a black disc: a ring keeps it from disappearing into the background.
const line = '#383838'
/** A grid line's opacity: 1 at the middle of `length`, 0 at its ends. */
const fade = (at: number, length: number) => Math.max(0, 1 - Math.abs(at / length - 0.5) * 2)

const ring = { borderRadius: 999, border: '1.5px solid #3f3f46' }
/** Text with non-breaking spaces: the renderer lays out each word alone, and the gaps between come out uneven. */
const words = (text: string) => text.replaceAll(' ', '\u00a0')

const assets = join(process.cwd(), 'assets')
const publicDir = join(process.cwd(), 'public')

/** A technology's icon for a dark background, as a data URL: the image renderer can't fetch the page's files. */
async function icon(id: TechId): Promise<string> {
  const tech = techs[id]
  const svg = await readFile(join(publicDir, 'dark' in tech ? tech.dark : tech.light))
  return `data:image/svg+xml;base64,${svg.toString('base64')}`
}

export default async function OpengraphImage() {
  const [medium, bold, icons] = await Promise.all([
    readFile(join(assets, 'fonts/Geist-Medium.ttf')),
    readFile(join(assets, 'fonts/Geist-Bold.ttf')),
    Promise.all(stack.map(async (id) => [id, await icon(id)] as const)).then((pairs) => Object.fromEntries(pairs)),
  ])
  const domain = demoDomain === 'localhost' ? 'runtime.jhak.im' : demoDomain

  return new ImageResponse(
    (
      <div style={{ position: 'relative', height: '100%', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', backgroundColor: colors.bg, color: colors.fg, fontFamily: 'Geist' }}>
        {/* The grid, faded out from the middle. */}
        {/* The grid, fading out from the middle. The renderer can't draw a repeating gradient or a mask, so each
            line is its own element, fading along its length and dimmer the further it is from the center. */}
        {Array.from({ length: size.width / 48 }, (_, index) => (
          <div key={`x${index}`} style={{ position: 'absolute', left: 24 + index * 48, top: 0, width: 1, height: size.height, opacity: fade(24 + index * 48, size.width),
            backgroundImage: `linear-gradient(180deg, transparent, ${line} 40%, transparent 95%)` }} />
        ))}
        {Array.from({ length: Math.ceil(size.height / 48) }, (_, index) => (
          <div key={`y${index}`} style={{ position: 'absolute', top: 27 + index * 48, left: 0, height: 1, width: size.width, opacity: fade(27 + index * 48, size.height * 0.8),
            backgroundImage: `linear-gradient(90deg, transparent, ${line} 30%, ${line} 70%, transparent)` }} />
        ))}
        {/* The glow behind the title. */}
        <div style={{ position: 'absolute', left: 250, top: 40, width: 700, height: 360, display: 'flex',
          backgroundImage: 'radial-gradient(closest-side at 38% 50%, rgba(255, 62, 0, 0.22), transparent), radial-gradient(closest-side at 66% 58%, rgba(97, 218, 251, 0.2), transparent)' }} />

        <div style={{ display: 'flex', alignSelf: 'stretch', justifyContent: 'space-between', alignItems: 'center', padding: '44px 56px 0', fontSize: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', fontWeight: 700, letterSpacing: -0.5 }}>
            <div style={{ display: 'flex', width: 26, height: 26, marginRight: 12, borderRadius: 8, border: `1px solid ${colors.border}`,
              backgroundImage: 'linear-gradient(135deg, #ff3e00, #f7df1e 30%, #41b883 55%, #61dafb 78%, #8b5cf6)' }}>
              <div style={{ display: 'flex', margin: 6, flex: 1, borderRadius: 3, backgroundColor: colors.bg }} />
            </div>
            Runtime
          </div>
          <div style={{ display: 'flex', color: colors.muted, fontWeight: 500 }}>{domain}</div>
        </div>

        <div style={{ display: 'flex', marginTop: 26, padding: '7px 18px', borderRadius: 999, border: `1px solid ${colors.border}`, backgroundColor: colors.card, color: colors.muted, fontSize: 22, fontWeight: 500 }}>
          {words('A performance-focused runtime for the browser')}
        </div>
        <div style={{ display: 'flex', marginTop: 6, fontSize: 176, fontWeight: 700, letterSpacing: -11, lineHeight: 1.1,
          backgroundImage: `linear-gradient(180deg, ${colors.fg} 35%, rgba(245, 245, 245, 0.42))`, backgroundClip: 'text', color: 'transparent' }}>
          Runtime
        </div>
        <div style={{ display: 'flex', alignItems: 'center', marginTop: 4, fontSize: 42, fontWeight: 700, letterSpacing: -1.2 }}>
          <span style={{ marginRight: 14 }}>Load</span>
          {leads.map((id, index) => (
            <div key={id} style={{ display: 'flex', alignItems: 'center', marginRight: 14 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- rendered to a PNG */}
              <img src={icons[id]} width={38} height={38} alt="" style={{ marginRight: 10, ...(id === 'next' ? ring : {}) }} />
              {techs[id].name}{index < leads.length - 1 ? ',' : ''}
            </div>
          ))}
          <span style={{ color: colors.muted }}>{words('in a browser tab.')}</span>
        </div>

        <div style={{ display: 'flex', marginTop: 18, fontSize: 26, fontWeight: 500, color: colors.muted }}>
          {words('npm install, dev servers and Node.js APIs in a Web Worker. No VM, no container.')}
        </div>

        <div style={{ display: 'flex', marginTop: 'auto', marginBottom: 46 }}>
          {stack.map((id) => (
            <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 60, height: 60, margin: '0 6px', borderRadius: 16, border: `1px solid ${colors.border}`, backgroundColor: colors.card }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- rendered to a PNG */}
              <img src={icons[id]} width={30} height={30} alt="" style={{ ...(id === 'next' ? ring : {}) }} />
            </div>
          ))}
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: 'Geist', data: medium, weight: 500, style: 'normal' },
        { name: 'Geist', data: bold, weight: 700, style: 'normal' },
      ],
    },
  )
}
