import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations into ./migrations, which `wrangler d1 migrations apply` executes.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/server/db/schema.ts',
  out: './migrations',
});
