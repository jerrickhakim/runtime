import { Repos } from './examples/repos'
import { Library } from './home/library'
import { RotatingTech } from './home/rotating-tech'
import { SiteNav } from './home/site-nav'
import { listExamples } from '@/lib/examples'
import { byRank, techs, type TechId } from '@/lib/stack'

export default async function Home() {
  const examples = await listExamples()
  // The headline's frameworks: what names each example, once each, in the library's order.
  const leads = ([...new Set(examples.map((example) => example.stack[0]).filter(Boolean))] as TechId[]).sort(byRank)
  return (
    <div className="home">
      <SiteNav page="home" />

      <header className="hero">
        <span className="hero-eyebrow">A performance-focused runtime for the browser</span>
        <h1 className="hero-title">Runtime</h1>
        <p className="hero-line">Load <RotatingTech ids={leads} /> <span className="hero-line-rest">in a browser tab.</span></p>
        <p className="hero-lead">
          npm install, dev servers and Node.js APIs run in a Web Worker on this page, and the app runs beside them.
          No VM, no container, no server running your code.
        </p>
        <div className="hero-actions">
          <a href="#repo" className="button primary large">Try it with a repo</a>
          <a href="#library" className="button large">Run a project</a>
        </div>
      </header>

      <Library examples={examples} />

      <section id="repo" className="home-section" aria-labelledby="repo-heading">
        <div className="home-section-intro">
          <h2 id="repo-heading">Try it with a repo</h2>
          <p>Clone any repository into this browser. Its files are saved here, edited here, and run here: Next.js, Vite
            apps and Node servers, with packages installed from the lockfile.</p>
        </div>
        <div className="panel repos"><Repos /></div>
      </section>

      <footer className="home-footer">
        <span>Runtime runs the projects in RepoGo on iPhone.</span>
      </footer>
    </div>
  )
}
