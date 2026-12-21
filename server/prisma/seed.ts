// CLI entry for `prisma db seed` and `npm run db:seed`.
// Reference data is always seeded. Demo records are created only when APP_MODE=demo.
import { env } from '../src/config/env.ts'
import { seedDatabase } from '../src/db/seed.ts'
import { prisma } from '../src/lib/prisma.ts'

async function main() {
  if (env.APP_MODE === 'production' && env.NODE_ENV !== 'production') {
    throw new Error('APP_MODE=production requires NODE_ENV=production')
  }

  const summary = await seedDatabase(prisma, { mode: env.APP_MODE })
  console.log(JSON.stringify({ message: 'Seed finished', ...summary }, null, 2))
}

main()
  .catch(error => {
    console.error('Seed failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
