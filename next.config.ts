import { withSerwist } from '@serwist/turbopack'
import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  env: { BUILD: String(Date.now()) }, // the same in the browser's and the server's code of one build
  agentRules: false, // with the next line: do not write AGENTS.md into the project
  experimental: { agentUpgrade: false },
  serverExternalPackages: ['pg', 'pino'],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' }, // invitation and reset links carry a token
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
      ],
    },
  ],
}

export default withSerwist(createNextIntlPlugin('./src/lib/i18n.ts')(config))
