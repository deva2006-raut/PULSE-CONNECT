// CLI entry for `prisma db seed` and the package seed scripts.
// The default `prisma db seed` command runs reference-only mode.
// Demo records require the explicit `--mode=demo` flag and a non-production environment.
import { env } from '../src/config/env.ts'
import { assertSafeSeedTarget, seedDatabase, type SeedMode } from '../src/db/seed.ts'
import { prisma } from '../src/lib/prisma.ts'

function parseSeedMode(argv: string[]): SeedMode {
  const args = argv.filter(arg => arg !== '--')
  if (args.length !== 1 || !args[0]?.startsWith('--mode=')) {
    throw new Error('Seed mode is required. Use --mode=reference for reference data only, or --mode=demo for explicit demo opt-in.')
  }
  const mode = args[0].slice('--mode='.length)
  if (mode !== 'reference' && mode !== 'demo') {
    throw new Error('Invalid seed mode. Use --mode=reference or --mode=demo.')
  }
  return mode
}

async function main() {
  const mode = parseSeedMode(process.argv.slice(2))

  if (mode === 'demo') {
    if (env.NODE_ENV === 'production') {
      throw new Error('Demo seeding is disabled when NODE_ENV=production.')
    }
    if (env.APP_MODE !== 'demo') {
      throw new Error('Demo seeding requires APP_MODE=demo and explicit --mode=demo.')
    }
  }

  assertSafeSeedTarget(env.DATABASE_URL, { mode, nodeEnv: env.NODE_ENV })

  const summary = await seedDatabase(prisma, { mode })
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
