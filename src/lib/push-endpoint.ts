/** Google, Mozilla, Apple, Microsoft */
const services = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/]

/**
 * Whether an address belongs to one of the four real push services. It comes from the browser, so without this
 * check, when saving and when sending, a user could make our server call addresses inside its own network.
 */
export function isPushEndpoint(address: string): boolean {
  if (!URL.canParse(address)) return false
  const url = new URL(address)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && services.some((s) => s.test(url.hostname))
}
