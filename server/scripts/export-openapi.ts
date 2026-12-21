// Writes the OpenAPI document to docs/openapi.json.
// Run `npm run docs:openapi` after changing src/docs/openapi.ts.
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { openApiDocument } from '../src/docs/openapi.ts'

const target = fileURLToPath(new URL('../../docs/openapi.json', import.meta.url))
await writeFile(target, `${JSON.stringify(openApiDocument, null, 2)}\n`, 'utf8')
console.log(`OpenAPI document written to ${target}`)
