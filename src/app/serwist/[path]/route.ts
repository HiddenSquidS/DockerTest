import { randomUUID } from 'node:crypto'
import { createSerwistRoute } from '@serwist/turbopack'

// Built once, together with the app. The offline page gets a new revision each time, because it names that build's files.
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute({
  swSrc: 'src/app/sw.ts',
  useNativeEsbuild: true,
  globPatterns: ['.next/static/**/*.{js,css,woff2}'],
  additionalPrecacheEntries: [{ url: '/~offline', revision: randomUUID() }],
})
