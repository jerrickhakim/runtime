import Link from 'next/link'
import tested from '@/lib/tested-repos.json'
import { list, row, Section } from './section'

type Result = 'works' | 'partial' | 'broken' | 'untested'
type TestedRepo = {
  repo: string
  framework: string
  iphoneTested?: string
  tested: string
  results: Record<'chrome' | 'safari' | 'iphone', Result>
  note: string
}

const engines = [['chrome', 'Chrome'], ['safari', 'Safari'], ['iphone', 'iPhone']] as const
const labels: Record<Result, string> = { works: 'works', partial: 'partly', broken: 'broken', untested: 'not tested' }
const tones: Record<Result, string> = {
  works: 'border-green-700/35 bg-green-700/8 text-green-700 dark:text-green-500',
  partial: 'border-amber-700/35 bg-amber-700/8 text-amber-700 dark:text-amber-500',
  broken: 'border-red-600/35 bg-red-600/8 text-red-600',
  untested: 'border-line text-muted',
}

/** Public repos we've run, how each did in each browser, and a button that opens one here (cloned first). */
export function TestedRepos() {
  const repos = tested.repos as TestedRepo[]
  return (
    <Section title="Tested repos" note="Open-source projects we've run in the runtime, and how each did.">
      <ul className={list}>
        {repos.map((entry) => (
          <li key={entry.repo} className={row}>
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <a className="self-start font-semibold text-fg no-underline hover:underline" href={`https://github.com/${entry.repo}`}
                target="_blank" rel="noreferrer">
                {entry.repo}
              </a>
              <span className="text-sm text-muted">
                {entry.framework} · Desktop tested {entry.tested}
                {entry.iphoneTested && ` · iPhone tested ${entry.iphoneTested}`}
              </span>
              <span className="flex flex-wrap gap-1.5">
                {engines.map(([key, name]) => (
                  <span key={key} className={`rounded-full border px-2 py-px text-xs ${tones[entry.results[key]]}`}
                    title={`${name}: ${labels[entry.results[key]]}`}>
                    {name} {labels[entry.results[key]]}
                  </span>
                ))}
              </span>
              {entry.note && <span className="text-[13px] text-muted">{entry.note}</span>}
            </div>
            <Link href={`/${entry.repo}`} className="button text-[13px] no-underline" aria-label={`Open ${entry.repo}`}>Open</Link>
          </li>
        ))}
      </ul>
    </Section>
  )
}
