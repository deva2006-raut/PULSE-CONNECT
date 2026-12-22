// OpenAPI 3.1 document for the PULSE CONNECT API.
// Single source of truth: served at GET /api/v1/docs and exported to docs/openapi.json.
// Update this file whenever a route or response shape changes, then run `npm run docs:openapi`.

const errorResponse = {
  description: 'Error',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  },
}

const jsonBody = (schemaRef: string) => ({
  required: true,
  content: {
    'application/json': {
      schema: { $ref: schemaRef },
    },
  },
})

const userResponse = {
  description: 'User',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/UserResponse' },
    },
  },
}

const authResponse = {
  description: 'Access token plus a refresh cookie',
  headers: {
    'Set-Cookie': {
      description: 'HttpOnly; SameSite=Strict refresh cookie named pulse_refresh (Secure in production).',
      schema: { type: 'string' },
    },
  },
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/AuthResponse' },
    },
  },
}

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
    version: '0.2.0',
    description:
      'Backend API for the PULSE CONNECT healthcare emergency and blood resource platform. ' +
      'Phase 2 adds health, readiness and documentation endpoints. ' +
      'Phase 3 adds registration, login, rotating refresh sessions, logout, session management, ' +
      'protected profile endpoints and account administration with role-based access control.',
    license: { name: 'MIT' },
  },
  servers: [{ url: 'http://127.0.0.1:4000/api/v1', description: 'Local development' }],
  tags: [
    { name: 'Health', description: 'Liveness and readiness checks' },
    { name: 'Docs', description: 'API documentation' },
    { name: 'Auth', description: 'Registration, login, refresh sessions and logout' },
    { name: 'Users', description: 'Own user profile' },
    { name: 'Admin', description: 'Account administration (requires users.manage permission)' },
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
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a donor or patient account',
        description:
          'Creates an account with status PENDING_VERIFICATION. Self-registration is limited to the ' +
          'DONOR and PATIENT roles. Unknown fields are rejected. Rate limited per IP.',
        requestBody: jsonBody('#/components/schemas/RegisterRequest'),
        responses: {
          '201': {
            description: 'Account created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['user', 'message'],
                  properties: {
                    user: { $ref: '#/components/schemas/UserPublic' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '409': { $ref: '#/components/responses/Error' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in with email or phone and password',
        description:
          'Returns a 15-minute access token in the body and a rotating refresh token in an ' +
          'HttpOnly; SameSite=Strict cookie. Wrong credentials return the same generic error. ' +
          'After 5 failures the account locks for 15 minutes. Rate limited per IP.',
        requestBody: jsonBody('#/components/schemas/LoginRequest'),
        responses: {
          '200': authResponse,
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '423': { $ref: '#/components/responses/Error' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate the refresh token and get a new access token',
        description:
          'Reads the pulse_refresh cookie, revokes the old token and returns a new access token and ' +
          'a new refresh cookie. Reuse of a revoked token revokes the whole token family.',
        security: [{ cookieAuth: [] }],
        responses: {
          '200': authResponse,
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Log out the current session',
        description: 'Revokes the refresh token family from the pulse_refresh cookie and clears the cookie.',
        security: [{ cookieAuth: [] }],
        responses: {
          '200': {
            description: 'Logged out',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status'],
                  properties: { status: { type: 'string', const: 'logged_out' } },
                },
              },
            },
          },
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current user, roles and permissions',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': userResponse,
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/auth/sessions': {
      get: {
        tags: ['Auth'],
        summary: 'List active sessions of the current account',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Active sessions',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SessionListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Error' },
        },
      },
      delete: {
        tags: ['Auth'],
        summary: 'Revoke all sessions of the current account',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Sessions revoked',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['revoked'],
                  properties: { revoked: { type: 'integer', minimum: 0 } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/auth/sessions/{id}': {
      delete: {
        tags: ['Auth'],
        summary: 'Revoke one session of the current account',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/SessionId' }],
        responses: {
          '200': {
            description: 'Session revoked',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status'],
                  properties: { status: { type: 'string', const: 'revoked' } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/users/me': {
      get: {
        tags: ['Users'],
        summary: 'Get own profile',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': userResponse,
          '401': { $ref: '#/components/responses/Error' },
        },
      },
      patch: {
        tags: ['Users'],
        summary: 'Update own profile (full name)',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody('#/components/schemas/UpdateProfileRequest'),
        responses: {
          '200': userResponse,
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/admin/users': {
      get: {
        tags: ['Admin'],
        summary: 'List users (cursor paginated)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Users',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UserListResponse' },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/admin/users/{id}/status': {
      patch: {
        tags: ['Admin'],
        summary: 'Activate, suspend or deactivate an account',
        description:
          'Requires the users.manage permission. An administrator cannot change their own status. ' +
          'Suspending or deactivating revokes all sessions of the account.',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/UserId' }],
        requestBody: jsonBody('#/components/schemas/AdminSetStatusRequest'),
        responses: {
          '200': userResponse,
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/admin/users/{id}/roles': {
      patch: {
        tags: ['Admin'],
        summary: 'Replace the roles of an account',
        description:
          'Requires the users.manage permission. An administrator cannot change their own roles. ' +
          'Role changes take effect on the next request.',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/UserId' }],
        requestBody: jsonBody('#/components/schemas/AdminSetRolesRequest'),
        responses: {
          '200': userResponse,
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT (HS256)',
      },
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'pulse_refresh',
      },
    },
    parameters: {
      UserId: { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
      SessionId: { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
    },
    responses: {
      Error: errorResponse,
      ValidationError: {
        ...errorResponse,
        description: 'Request validation failed',
      },
      RateLimited: {
        ...errorResponse,
        description: 'Too many requests',
      },
    },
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
      RegisterRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['fullName', 'password', 'role'],
        properties: {
          fullName: { type: 'string', minLength: 2, maxLength: 120 },
          email: { type: 'string', format: 'email', maxLength: 254 },
          phone: { type: 'string', pattern: '^\\+[1-9]\\d{7,14}$' },
          password: { type: 'string', minLength: 1, maxLength: 200, description: 'Policy: at least 10 characters, letter and number, not a common password.' },
          role: { type: 'string', enum: ['DONOR', 'PATIENT'] },
        },
        description: 'Provide exactly one of email or phone. Other roles cannot self-register.',
      },
      LoginRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['identifier', 'password'],
        properties: {
          identifier: { type: 'string', description: 'Email address or international phone number.' },
          password: { type: 'string' },
        },
      },
      UpdateProfileRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['fullName'],
        properties: {
          fullName: { type: 'string', minLength: 2, maxLength: 120 },
        },
      },
      AdminSetStatusRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] },
        },
      },
      AdminSetRolesRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['roles'],
        properties: {
          roles: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: {
              type: 'string',
              enum: ['DONOR', 'PATIENT', 'HOSPITAL_STAFF', 'HOSPITAL_ADMIN', 'BLOOD_BANK_STAFF', 'BLOOD_BANK_ADMIN', 'ADMIN'],
            },
          },
        },
      },
      UserPublic: {
        type: 'object',
        required: [
          'id', 'fullName', 'email', 'phone', 'status', 'emailVerifiedAt', 'phoneVerifiedAt',
          'lastLoginAt', 'createdAt', 'roles', 'permissions',
        ],
        properties: {
          id: { type: 'string', format: 'uuid' },
          fullName: { type: 'string' },
          email: { type: ['string', 'null'], format: 'email' },
          phone: { type: ['string', 'null'] },
          status: { type: 'string', enum: ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] },
          emailVerifiedAt: { type: ['string', 'null'], format: 'date-time' },
          phoneVerifiedAt: { type: ['string', 'null'], format: 'date-time' },
          lastLoginAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          roles: { type: 'array', items: { type: 'string' } },
          permissions: { type: 'array', items: { type: 'string' } },
        },
        description: 'No password hash, lock state or internal counters are ever returned.',
      },
      UserResponse: {
        type: 'object',
        required: ['user'],
        properties: { user: { $ref: '#/components/schemas/UserPublic' } },
      },
      UserListResponse: {
        type: 'object',
        required: ['items', 'nextCursor'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/UserPublic' } },
          nextCursor: { type: ['string', 'null'], format: 'uuid' },
        },
      },
      AuthResponse: {
        type: 'object',
        required: ['accessToken', 'tokenType', 'expiresIn', 'user'],
        properties: {
          accessToken: { type: 'string' },
          tokenType: { type: 'string', const: 'Bearer' },
          expiresIn: { type: 'integer', description: 'Access token lifetime in seconds.' },
          user: { $ref: '#/components/schemas/UserPublic' },
        },
      },
      SessionInfo: {
        type: 'object',
        required: ['id', 'userAgent', 'createdAt', 'expiresAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          userAgent: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time' },
        },
      },
      SessionListResponse: {
        type: 'object',
        required: ['items'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/SessionInfo' } },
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
