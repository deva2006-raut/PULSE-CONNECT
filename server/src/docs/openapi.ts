// OpenAPI 3.1 document for the PULSE CONNECT API.
// Single source of truth: served at GET /api/v1/docs and exported to docs/openapi.json.
// Update this file whenever a route or response shape changes, then run `npm run docs:openapi`.

const databaseCheckSchema = {
  type: 'object',
  required: ['status', 'latencyMs'],
  properties: {
    status: { type: 'string', enum: ['up', 'down'] },
    latencyMs: { type: 'integer', minimum: 0 },
  },
}

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'PULSE CONNECT API',
    version: '0.1.0',
    description:
      'Backend API for the PULSE CONNECT healthcare emergency and blood resource platform. ' +
      'Phase 2 exposes health, readiness and documentation endpoints. Feature endpoints arrive in later phases.',
    license: { name: 'MIT' },
  },
  servers: [{ url: 'http://127.0.0.1:4000/api/v1', description: 'Local development' }],
  tags: [
    { name: 'Health', description: 'Liveness and readiness checks' },
    { name: 'Docs', description: 'API documentation' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Liveness and database status',
        description:
          'Always returns 200 while the process is alive. `status` is `ok` when the database answers, ' +
          'otherwise `degraded`.',
        responses: {
          '200': {
            description: 'Service status',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' },
              },
            },
          },
        },
      },
    },
    '/health/ready': {
      get: {
        tags: ['Health'],
        summary: 'Readiness check',
        description: 'Returns 200 when the database is reachable, 503 otherwise.',
        responses: {
          '200': {
            description: 'Service is ready',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ReadinessResponse' },
              },
            },
          },
          '503': {
            description: 'Service is not ready',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ReadinessResponse' },
              },
            },
          },
        },
      },
    },
    '/docs': {
      get: {
        tags: ['Docs'],
        summary: 'OpenAPI document',
        description: 'Returns this OpenAPI 3.1 document as JSON.',
        responses: {
          '200': {
            description: 'OpenAPI 3.1 document',
            content: {
              'application/json': {
                schema: { type: 'object' },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      DatabaseCheck: databaseCheckSchema,
      HealthResponse: {
        type: 'object',
        required: ['status', 'service', 'version', 'mode', 'database', 'timestamp', 'uptimeSeconds'],
        properties: {
          status: { type: 'string', enum: ['ok', 'degraded'] },
          service: { type: 'string', const: 'pulse-connect-api' },
          version: { type: 'string' },
          mode: { type: 'string', enum: ['demo', 'production'] },
          database: { $ref: '#/components/schemas/DatabaseCheck' },
          timestamp: { type: 'string', format: 'date-time' },
          uptimeSeconds: { type: 'integer', minimum: 0 },
        },
      },
      ReadinessResponse: {
        type: 'object',
        required: ['status', 'service', 'version', 'mode', 'checks', 'timestamp'],
        properties: {
          status: { type: 'string', enum: ['ready', 'not_ready'] },
          service: { type: 'string', const: 'pulse-connect-api' },
          version: { type: 'string' },
          mode: { type: 'string', enum: ['demo', 'production'] },
          checks: {
            type: 'object',
            required: ['database'],
            properties: {
              database: { $ref: '#/components/schemas/DatabaseCheck' },
            },
          },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {},
            },
          },
          requestId: { type: 'string' },
        },
      },
    },
  },
} as const
