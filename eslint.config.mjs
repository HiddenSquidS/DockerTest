import coreWebVitals from 'eslint-config-next/core-web-vitals'
import typescript from 'eslint-config-next/typescript'
import { defineConfig } from 'eslint/config'

export default defineConfig([
  ...coreWebVitals,
  ...typescript,
  { ignores: ['.next/**', 'dist/**', 'next-env.d.ts', 'playwright-report/**', 'test-results/**'] },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // The raw pool skips the company filter. Business data goes through withCompany().
      'no-restricted-imports': ['error', { patterns: [{ group: ['**/db/client'], message: 'Use withCompany() or publicQuery() from @/db/with-company.' }] }],
      'no-restricted-syntax': ['error', { selector: 'ExpressionStatement[directive="use server"]', message: 'No Server Actions: use action() in a handlers.ts. See docs/tech-stack.md, section 5.' }],
    },
  },
  { files: ['src/db/**', 'src/lib/auth.ts', 'src/worker/index.ts', 'scripts/**', 'tests/**'], rules: { 'no-restricted-imports': 'off' } },
])
