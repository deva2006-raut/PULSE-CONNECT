import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.ts'

describe('API foundation', () => {
  const app = createApp()

  it('GET /api/v1/health reports service status', async () => {
    const response = await request(app).get('/api/v1/health').expect(200)
    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'pulse-connect-api',
      mode: 'demo',
    })
    expect(response.headers['x-request-id']).toBeTruthy()
  })

  it('returns a structured 404 for unknown routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist').expect(404)
    expect(response.body.error.code).toBe('NOT_FOUND')
  })

  it('rejects malformed JSON with a clear error', async () => {
    const response = await request(app)
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send('{"broken":')
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(response.status).toBeLessThan(500)
  })
})
