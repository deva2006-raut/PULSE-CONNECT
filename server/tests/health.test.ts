import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.ts'
import { openApiDocument } from '../src/docs/openapi.ts'

const databaseUp = async () => ({ status: 'up' as const, latencyMs: 1 })
const databaseDown = async () => ({ status: 'down' as const, latencyMs: 2000 })

describe('API foundation (no database)', () => {
  it('GET /api/v1/health reports ok and the live database status when the database is up', async () => {
    const response = await request(createApp({ checkDatabase: databaseUp }))
      .get('/api/v1/health')
      .expect(200)
    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'pulse-connect-api',
      mode: 'demo',
      database: { status: 'up' },
    })
    expect(response.headers['x-request-id']).toBeTruthy()
  })

  it('GET /api/v1/health reports degraded and database down when the database is unreachable', async () => {
    const response = await request(createApp({ checkDatabase: databaseDown }))
      .get('/api/v1/health')
      .expect(200)
    expect(response.body.status).toBe('degraded')
    expect(response.body.database.status).toBe('down')
  })

  it('GET /api/v1/health/ready returns 200 when the database is up', async () => {
    const response = await request(createApp({ checkDatabase: databaseUp }))
      .get('/api/v1/health/ready')
      .expect(200)
    expect(response.body).toMatchObject({
      status: 'ready',
      checks: { database: { status: 'up' } },
    })
  })

  it('GET /api/v1/health/ready returns 503 when the database is down', async () => {
    const response = await request(createApp({ checkDatabase: databaseDown }))
      .get('/api/v1/health/ready')
      .expect(503)
    expect(response.body).toMatchObject({
      status: 'not_ready',
      checks: { database: { status: 'down' } },
    })
  })

  it('GET /api/v1/docs serves the OpenAPI document', async () => {
    const response = await request(createApp({ checkDatabase: databaseUp }))
      .get('/api/v1/docs')
      .expect(200)
    expect(response.body.openapi).toBe('3.1.0')
    expect(response.body.paths).toHaveProperty('/health')
    expect(response.body.paths).toHaveProperty('/health/ready')
    expect(response.body).toEqual(openApiDocument)
  })

  it('returns a structured 404 for unknown routes', async () => {
    const response = await request(createApp({ checkDatabase: databaseUp }))
      .get('/api/v1/does-not-exist')
      .expect(404)
    expect(response.body.error.code).toBe('NOT_FOUND')
  })

  it('rejects malformed JSON with a clear error', async () => {
    const response = await request(createApp({ checkDatabase: databaseUp }))
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send('{"broken":')
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
  })
})
