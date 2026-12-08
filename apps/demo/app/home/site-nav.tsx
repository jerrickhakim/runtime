import Link from 'next/link'

/** The bar along the top of the home page. `#` links lead to the home page's sections. */
export function SiteNav({ page }: { page: 'home' }) {
  const home = page === 'home' ? '' : '/'
  return (
    <nav className="home-nav">
      <Link href="/" className="wordmark"><span className="wordmark-mark" aria-hidden="true" />Runtime</Link>
      <div className="home-nav-links">
        <a href={`${home}#repo`}>Try a repo</a>
        <a href={`${home}#library`}>Library</a>
        <a href="https://github.com/jerrickhakim/runtime">GitHub</a>
      </div>
    </nav>
  )
}
