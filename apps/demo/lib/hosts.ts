// Each example and project runs on a subdomain of the demo's own host, so its code can't reach the demo page:
// http://<name>.localhost:3000 in development, https://<name>.runtime.jhak.im deployed (DEMO_DOMAIN, with a
// wildcard domain pointing at the demo).
export const demoDomain = process.env.DEMO_DOMAIN || 'localhost'

/** The origin of site `name`, for the demo reached at `host` (its Host header, port included) over `protocol`. */
export function siteOrigin(name: string, host: string, protocol: string): string {
  return `${protocol.replace(/:?$/, ':')}//${name}.${host}`
}

/** The site a request's hostname is for, if it's a subdomain of the demo's. */
export function siteName(hostname: string): string | null {
  const suffix = `.${demoDomain}`
  if (!hostname.endsWith(suffix)) return null
  const name = hostname.slice(0, -suffix.length)
  return /^[a-z0-9-]+$/.test(name) ? name : null
}

/** The demo's origin, seen from one of its sites' URLs. */
export function demoOrigin(siteURL: URL): string {
  return `${siteURL.protocol}//${demoDomain}${siteURL.port ? `:${siteURL.port}` : ''}`
}

/** Whether `origin` is the demo's own, as seen from a site at `siteURL` (same scheme and port). */
export function isDemoOrigin(origin: URL, siteURL: URL): boolean {
  const hosts = demoDomain === 'localhost' ? ['localhost', '127.0.0.1'] : [demoDomain]
  return hosts.includes(origin.hostname) && origin.port === siteURL.port && origin.protocol === siteURL.protocol
}
