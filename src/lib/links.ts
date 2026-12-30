export type Part = { text: string; href?: string }

// Not \, which browsers read as /, and nothing that cannot be seen or turns text around.
const ADDRESS = /https?:\/\/[^\s"<>\\\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]+/giu

/**
 * Finds the web addresses in a typed text. Only what surely leads where it seems to becomes a link: http and https, no name
 * before an @ (https://bank.example@evil.example), and the browser reads the same site as people do, which leaves out
 * numbers for sites and letters that only look like ours. Everything else stays text.
 */
export function splitLinks(text: string): Part[] {
  const parts: Part[] = []
  let end = 0
  for (const { 0: found, index } of text.matchAll(ADDRESS)) {
    const address = withoutEnd(found)
    const cut = /^[^\s"<>]/u.test(text.slice(index + found.length)) // by one of those: what follows looks like a part of it
    const href = cut ? null : safeAddress(address)
    if (!href) continue
    if (index > end) parts.push({ text: text.slice(end, index) })
    parts.push({ text: address, href })
    end = index + address.length
  }
  if (end < text.length) parts.push({ text: text.slice(end) })
  return parts
}

/** A full stop or bracket after an address belongs to the sentence, unless the bracket was opened inside. */
function withoutEnd(found: string): string {
  let address = found
  while (/[.,;:!?'’”»…)\]}]$/u.test(address) && !(address.endsWith(')') && address.split('(').length >= address.split(')').length)) address = address.slice(0, -1)
  return address
}

function safeAddress(address: string): string | null {
  if (!URL.canParse(address)) return null
  const { protocol, hostname, username, password, href } = new URL(address)
  const [, shown] = /^[^/]+\/\/([^/?#:]*)/.exec(address.toLowerCase()) ?? []
  return ['http:', 'https:'].includes(protocol) && !username && !password && hostname === shown ? href : null
}
