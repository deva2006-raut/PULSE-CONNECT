import 'dotenv/config'
import { defineConfig, env } from 'prisma/config'

// Prisma 7 keeps the connection URL outside the schema file.
// The schema is validated and migrated from this directory (server/).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
})
