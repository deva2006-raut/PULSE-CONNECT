import 'dotenv/config'
import { defineConfig, env } from 'prisma/config'

// Prisma 7 keeps the connection URL outside the schema file.
// The schema is validated and migrated from this directory (server/).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // `prisma db seed` and `npm run db:seed` are reference-only.
    // Demo data needs the explicit `npm run db:seed:demo` command.
    seed: 'tsx prisma/seed.ts --mode=reference',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
})
