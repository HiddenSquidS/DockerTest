import { globSync } from 'node:fs'
import { basename } from 'node:path'
import { build } from 'esbuild'

// The worker and the server commands, each as one file for the image: `node worker.mjs`, `node create-company.mjs`.
// The demo data stays out, because everyone knows its passwords.
//   node scripts/bundle.mjs [folder]
const excluded = new Set(['seed-demo.ts', 'make-icons.ts'])
const commands = globSync('scripts/*.ts').filter((file) => !excluded.has(basename(file)))
await build({
  entryPoints: [{ in: 'src/worker/index.ts', out: 'worker' }, ...commands.map((file) => ({ in: file, out: basename(file, '.ts') }))],
  outdir: process.argv[2] ?? 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node26',
  format: 'esm',
  // Older packages inside call require(), which an ES module does not have.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  external: ['pg-native'],
  alias: { 'server-only': './node_modules/server-only/empty.js' }, // it stops everything that is not a Next.js page
  logLevel: 'warning',
})
