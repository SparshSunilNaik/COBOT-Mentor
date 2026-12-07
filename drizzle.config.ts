import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations into ./migrations, which `npm run db:migrate` (src/server/db/migrate.ts) applies.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/server/db/schema.ts',
  out: './migrations',
});
