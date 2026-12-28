/** Carries the address of the page from src/proxy.ts to memberPage(). */
export const PATH_HEADER = 'x-path'

/**
 * Where to go after signing in, from an address anyone can write: only a page of this site, else the start page.
 * The address is read the way a browser reads it, which drops tabs and line breaks: "/\t/evil.example" is another site.
 */
export function nextPath(wanted: unknown): string {
  const here = 'http://this.site'
  if (typeof wanted !== 'string' || !URL.canParse(wanted, here)) return '/'
  const { origin, pathname, search } = new URL(wanted, here)
  return origin === here && /^\/(?!\/)/.test(pathname) ? pathname + search : '/' // "/.//evil.example" has the path "//evil.example"
}
