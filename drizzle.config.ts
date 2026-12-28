import { defineConfig } from 'drizzle-kit'

// Migrations are written by hand: `npx drizzle-kit generate --custom --name=what_it_does`.
// Never `drizzle-kit push`, and never let it generate from src/db/schema (see docs/tech-stack.md, section 3).
export default defineConfig({ dialect: 'postgresql', out: './drizzle', schema: './drizzle/empty.ts' })
