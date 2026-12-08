import { techs, type TechId } from '@/lib/stack'

/** A technology's svgl icon, its dark-background version in dark mode. */
export function StackIcon({ id, size = 20 }: { id: TechId; size?: number }) {
  const tech = techs[id]
  return (
    <picture className="stack-icon" title={tech.name}>
      {'dark' in tech && <source media="(prefers-color-scheme: dark)" srcSet={tech.dark} />}
      {/* eslint-disable-next-line @next/next/no-img-element -- tiny local SVGs */}
      <img src={tech.light} alt={tech.name} width={size} height={size} />
    </picture>
  )
}
