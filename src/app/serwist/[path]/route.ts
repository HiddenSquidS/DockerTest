import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createSerwistRoute } from '@serwist/turbopack'

/** The scripts and styles of the offline page, from what the build noted about it. tests/e2e/me.phone.ts compares them with the page itself. */
const notes = () => ['page_client-reference-manifest.js', 'page/build-manifest.json'].map((file) => readFileSync(`.next/server/app/~offline/${file}`, 'utf8')).join()

// Built once, together with the app. A service worker is only installed when it has all its files, so on a weak signal
// it must need few: just the offline page. The browser keeps the other files by itself.
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute({
  swSrc: 'src/app/sw.ts',
  useNativeEsbuild: true,
  esbuildOptions: { sourcemap: false }, // it would be a public file with the app's source
  globPatterns: ['.next/static/chunks/*.{js,css}', '.next/static/media/inter-{latin,cyrillic}-wght-normal.*.woff2'],
  manifestTransforms: [
    async (files) => {
      const named = notes()
      return { manifest: files.filter(({ url }) => url.endsWith('.woff2') || named.includes(url.split('/').at(-1)!)) }
    },
  ],
  additionalPrecacheEntries: [{ url: '/~offline', revision: randomUUID() }], // new each time, because it names that build's files
})
