/** The push services of Google (Chrome, Edge on Android), Apple, Mozilla and Microsoft. */
const services = ['fcm.googleapis.com', 'push.apple.com', 'push.services.mozilla.com', 'notify.windows.com']

/**
 * True only for an address at one of the browser makers' push services. The address comes from the browser: without
 * this check a person could make our server call any address, also inside its own network. Ask before saving and
 * before sending.
 */
export function isPushEndpoint(url: string): boolean {
  if (!URL.canParse(url)) return false
  const { protocol, hostname, port, username, password } = new URL(url)
  return protocol === 'https:' && !port && !username && !password && services.some((s) => hostname === s || hostname.endsWith(`.${s}`))
}
