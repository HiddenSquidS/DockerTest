import { mkdir } from 'node:fs/promises'
import { renderToStaticMarkup } from 'react-dom/server'
import sharp from 'sharp'
import { createElement } from 'react'
import { Mark } from '@/components/logo'

// Draws the app icons in public/icons from the logo. Run it again after changing the logo: npx tsx scripts/make-icons.ts
const CONGO_DEEP = '#1f1168'
const mark = renderToStaticMarkup(createElement(Mark)).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')

/** `share`: how much of the icon the logo fills. Android cuts maskable icons to a circle, 80% across. */
async function icon(name: string, size: number, share: number, { corner = 0, background = CONGO_DEEP, svg = mark } = {}) {
  const inner = Math.round(size * share)
  const logo = await sharp(Buffer.from(svg), { density: 72 * (inner / 32) }).resize(inner, inner).png().toBuffer()
  const sheet = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" rx="${size * corner}" fill="${background}"/></svg>`)
  await sharp(sheet).composite([{ input: logo, gravity: 'centre' }]).png({ compressionLevel: 9 }).toFile(`public/icons/${name}.png`)
}

await mkdir('public/icons', { recursive: true })
await icon('favicon-48', 48, 0.86, { corner: 0.18 })
await icon('icon-192', 192, 0.78, { corner: 0.18 })
await icon('icon-512', 512, 0.78, { corner: 0.18 })
await icon('maskable-192', 192, 0.6)
await icon('maskable-512', 512, 0.6)
await icon('apple-touch-icon', 180, 0.74)
// Android shows only the shape of this one, in the status bar.
await icon('badge-96', 96, 0.9, { background: 'none', svg: mark.replaceAll(/fill="#\w+"/g, 'fill="#fff"') })
