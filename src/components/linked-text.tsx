import { splitLinks } from '@/lib/links'

/** Typed text in which web addresses can be tapped. Each is shown in full and by itself, so that everyone sees where it leads. */
export const LinkedText = ({ text }: { text: string }) =>
  splitLinks(text).map(({ text: part, href }, i) => href
    ? <a key={i} href={href} target="_blank" rel="noopener noreferrer" dir="ltr" className="wrap-anywhere text-blue underline underline-offset-4">{part}</a>
    : part)
