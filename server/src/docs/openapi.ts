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

const bearerAuth = [{ bearerAuth: [] }]
const pathId = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
const requestEnvelope = (description: string) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/RequestEnvelope' },
    },
  },
})
const requestBody = (schemaRef: string, required = true) => ({
  required,
  content: { 'application/json': { schema: { $ref: schemaRef } } },
})

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'PULSE CONNECT API',
    version: '0.3.0',
    description:
      'Backend API for the PULSE CONNECT healthcare emergency and blood resource platform. ' +
      'Phase 2 adds health, readiness and documentation endpoints. ' +
      'Phase 3 adds authentication, rotating refresh sessions, RBAC and user management. ' +
      'Phase 4 adds the SOS request workflow: creation, verification, donor matching with published ' +
      'ABO/Rh candidate rules, donor accept/decline responses, backup escalation, coordination ' +
      'lifecycle, status history and audit logs. The engine proposes candidates only; qualified ' +
      'hospital and blood-bank staff decide compatibility, eligibility and fulfillment.',
    license: { name: 'MIT' },
  },
  servers: [{ url: 'http://127.0.0.1:4000/api/v1', description: 'Local development' }],
  tags: [
    { name: 'Health', description: 'Liveness and readiness checks' },
    { name: 'Docs', description: 'API documentation' },
    { name: 'Auth', description: 'Registration, login, refresh sessions and logout' },
    { name: 'Users', description: 'Own user profile' },
    { name: 'Admin', description: 'Account administration and hospital staff linking' },
    { name: 'Requests', description: 'SOS request creation, verification, matching and coordination lifecycle' },
    { name: 'Matches', description: 'Donor match responses (accept / decline)' },
    { name: 'Hospitals', description: 'Verified hospital directory for request forms' },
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
    '/requests': {
      post: {
        tags: ['Requests'],
        summary: 'Create an SOS (or standard) blood request',
        description:
          'Requires requests.create (patient, hospital staff, admin) and an Idempotency-Key header. ' +
          'The request starts as PENDING (database SUBMITTED). A similar active request from the same ' +
          'account for the same blood group and hospital within 30 minutes is flagged as a duplicate ' +
          'and raises a TrustGuard flag. Rate limited per user (default 5 per hour). Contact phone is ' +
          'encrypted at rest and never returned.',
        security: bearerAuth,
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,64}$' },
            description: 'Reusing the same key from the same account returns the existing request (200, idempotent=true).',
          },
        ],
        requestBody: requestBody('#/components/schemas/CreateSosRequest'),
        responses: {
          '201': requestEnvelope('Request created'),
          '200': requestEnvelope('Existing request returned for an idempotent replay'),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
      get: {
        tags: ['Requests'],
        summary: 'List requests visible to the current account',
        description: 'Admins see all. Hospital staff see own hospital requests and own requests. Requesters see their own requests. Donors receive 403.',
        security: bearerAuth,
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Cursor-paginated requests',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/RequestListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}': {
      get: {
        tags: ['Requests'],
        summary: 'Get one request with matches (hidden donor identity) and timeline',
        description: 'Requester, hospital staff of the request hospital, or admin only. Other accounts receive 404.',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': requestEnvelope('Request detail'),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/timeline': {
      get: {
        tags: ['Requests'],
        summary: 'Status history of a request',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': {
            description: 'Timeline entries',
            content: {
              'application/json': {
                schema: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/TimelineEntry' } } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/matches': {
      get: {
        tags: ['Requests'],
        summary: 'Donor candidate summaries for a request',
        description: 'Shows rank, wave, coarse distance band, status and compatibility note. Never shows donor identity, contact details or exact coordinates.',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': {
            description: 'Match summaries',
            content: {
              'application/json': {
                schema: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/MatchSummary' } } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/verify': {
      post: {
        tags: ['Requests'],
        summary: 'Verify a PENDING request (hospital staff or admin)',
        description: 'Requires requests.verify and an active staff link to the request hospital (or super admin). PENDING -> VERIFIED.',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': requestEnvelope('Request verified'),
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/matching': {
      post: {
        tags: ['Requests'],
        summary: 'Start donor matching (VERIFIED -> MATCHING)',
        description:
          'Requires requests.coordinate for the request hospital. Filters donors by availability, verification, ' +
          'data-processing and location-sharing consent, coarse district, radius and published ABO/Rh ' +
          'compatibility rules. Queues up to 3 wave-1 matches and 3 backup matches. Notifications are stored ' +
          'as QUEUED database rows only. No clinical approval is made or guaranteed.',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': requestEnvelope('Matching started'),
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/escalate': {
      post: {
        tags: ['Requests'],
        summary: 'Activate queued backup candidates manually',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': requestEnvelope('Backup wave activated'),
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/confirm': {
      post: {
        tags: ['Requests'],
        summary: 'Confirm coordination in progress (MATCHED -> IN_PROGRESS)',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': requestEnvelope('Request in progress'),
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/fulfill': {
      post: {
        tags: ['Requests'],
        summary: 'Record fulfillment by hospital staff (IN_PROGRESS -> FULFILLED)',
        description: 'Requires requests.coordinate for the request hospital. Hospital staff record the units fulfilled; the app never marks blood available or compatible by itself.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/FulfillRequest'),
        responses: {
          '200': requestEnvelope('Request fulfilled'),
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/cancel': {
      post: {
        tags: ['Requests'],
        summary: 'Cancel an open request',
        description: 'Allowed for the requester (requests.cancel.own), active hospital staff of the request hospital (requests.coordinate) or a super admin. Open matches are cancelled.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/CancelRequest', false),
        responses: {
          '200': requestEnvelope('Request cancelled'),
          '401': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/requests/{id}/expire': {
      post: {
        tags: ['Requests'],
        summary: 'Expire an open request (hospital staff or admin)',
        description: 'Requires requests.coordinate for the request hospital. Open matches are marked EXPIRED.',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': requestEnvelope('Request expired'),
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/matches': {
      get: {
        tags: ['Matches'],
        summary: 'List matches offered to the own donor profile',
        description: 'Requires matches.respond. The donor view hides patient name, contact details and requester information. Distance is shown only as a coarse band.',
        security: bearerAuth,
        responses: {
          '200': {
            description: 'Donor matches',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DonorMatchListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/matches/{id}/accept': {
      post: {
        tags: ['Matches'],
        summary: 'Accept an offered match (donor only)',
        description: 'Requires matches.respond and ownership of the match. Idempotent for the same response. Other open matches are cancelled and the request becomes MATCHED (database DONOR_RESPONDED).',
        security: bearerAuth,
        parameters: [pathId],
        responses: {
          '200': { description: 'Match accepted', content: { 'application/json': { schema: { $ref: '#/components/schemas/MatchActionResponse' } } } },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/matches/{id}/decline': {
      post: {
        tags: ['Matches'],
        summary: 'Decline an offered match (donor only)',
        description: 'When the last open wave-1 match declines, queued backup candidates are activated automatically and the request is marked escalated.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/DeclineMatchRequest', false),
        responses: {
          '200': { description: 'Match declined', content: { 'application/json': { schema: { $ref: '#/components/schemas/MatchActionResponse' } } } },
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/hospitals': {
      get: {
        tags: ['Hospitals'],
        summary: 'List verified hospitals (minimal public fields)',
        security: bearerAuth,
        parameters: [
          { name: 'state', in: 'query', schema: { type: 'string' } },
          { name: 'district', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 50 } },
        ],
        responses: {
          '200': {
            description: 'Verified hospitals',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/HospitalListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/admin/hospitals/{id}/staff': {
      post: {
        tags: ['Admin'],
        summary: 'Link an account as hospital staff',
        description: 'Requires hospital_staff.manage and a super admin (or staff admin of that hospital). Assigns the HOSPITAL_STAFF role if missing and activates the staff link so the account can verify and coordinate requests for that hospital.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/LinkStaffRequest'),
        responses: {
          '201': {
            description: 'Staff linked',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/StaffLinkResponse' } } },
          },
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
      CreateSosRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['bloodGroup', 'component', 'unitsRequired', 'patientName', 'state', 'district'],
        properties: {
          type: { type: 'string', enum: ['SOS', 'STANDARD'], default: 'SOS' },
          priority: { type: 'string', enum: ['NORMAL', 'URGENT', 'CRITICAL'], default: 'URGENT' },
          bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
          component: { $ref: '#/components/schemas/ComponentCode' },
          unitsRequired: { type: 'integer', minimum: 1, maximum: 10 },
          patientName: { type: 'string', minLength: 2, maxLength: 120 },
          patientAge: { type: 'integer', minimum: 0, maximum: 120 },
          patientGender: { type: 'string', enum: ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'] },
          hospitalId: { type: 'string', format: 'uuid' },
          hospitalName: { type: 'string', minLength: 2, maxLength: 160 },
          state: { type: 'string', minLength: 2, maxLength: 80 },
          district: { type: 'string', minLength: 2, maxLength: 80 },
          city: { type: 'string', maxLength: 80 },
          area: { type: 'string', maxLength: 120 },
          latitude: { type: 'number', minimum: -90, maximum: 90 },
          longitude: { type: 'number', minimum: -180, maximum: 180 },
          searchRadiusKm: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
          neededBy: { type: 'string', format: 'date-time' },
          contactPhone: { type: 'string', pattern: '^\\+[1-9]\\d{7,14}$' },
        },
        description: 'Provide hospitalId or hospitalName. Provide latitude and longitude together or not at all. Unknown fields are rejected.',
      },
      FulfillRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['unitsFulfilled'],
        properties: { unitsFulfilled: { type: 'integer', minimum: 1, maximum: 10 } },
      },
      CancelRequest: {
        type: 'object',
        additionalProperties: false,
        properties: { reason: { type: 'string', maxLength: 500 } },
      },
      DeclineMatchRequest: {
        type: 'object',
        additionalProperties: false,
        properties: { reason: { type: 'string', maxLength: 300 } },
      },
      LinkStaffRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['userId'],
        properties: {
          userId: { type: 'string', format: 'uuid' },
          staffRole: { type: 'string', minLength: 1, maxLength: 60, default: 'COORDINATOR' },
        },
      },
      BloodGroup: {
        type: 'string',
        enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'],
      },
      ComponentCode: {
        type: 'string',
        enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'],
      },
      LifecycleStatus: {
        type: 'string',
        enum: ['PENDING', 'VERIFIED', 'MATCHING', 'MATCHED', 'IN_PROGRESS', 'FULFILLED', 'CANCELLED', 'EXPIRED'],
        description: 'API lifecycle status mapped onto the existing database RequestStatus enum. ESCALATED maps to MATCHING with escalated=true.',
      },
      MatchSummary: {
        type: 'object',
        required: ['id', 'donorLabel', 'wave', 'rank', 'status', 'distanceBand', 'compatibilityNote', 'notifiedAt', 'respondedAt', 'expiresAt', 'response'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          donorLabel: { type: 'string', description: 'Anonymous label such as "Donor #1".' },
          wave: { type: 'integer' },
          rank: { type: ['integer', 'null'] },
          status: { type: 'string', enum: ['CANDIDATE', 'NOTIFIED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'BACKUP_QUEUED', 'CANCELLED'] },
          distanceBand: { type: ['string', 'null'], description: 'Coarse band such as "0-5 km".' },
          compatibilityNote: { type: ['string', 'null'] },
          notifiedAt: { type: ['string', 'null'], format: 'date-time' },
          respondedAt: { type: ['string', 'null'], format: 'date-time' },
          expiresAt: { type: ['string', 'null'], format: 'date-time' },
          response: {
            type: ['object', 'null'],
            properties: {
              type: { type: 'string', enum: ['ACCEPT', 'DECLINE'] },
              reason: { type: ['string', 'null'] },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
        description: 'Aggregated response shape for match summaries. No donor identity, contact data or coordinates are present.',
      },
      TimelineEntry: {
        type: 'object',
        required: ['id', 'type', 'message', 'actorRole', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          type: { type: 'string' },
          message: { type: 'string' },
          actorRole: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          metadata: {},
        },
      },
      SosRequest: {
        type: 'object',
        required: [
          'id', 'code', 'type', 'priority', 'status', 'dbStatus', 'escalated', 'bloodGroup', 'component',
          'unitsRequired', 'unitsFulfilled', 'patientName', 'patientAge', 'patientGender', 'hospital',
          'state', 'district', 'city', 'area', 'searchRadiusKm', 'neededBy', 'isDuplicateSuspect',
          'duplicateOfId', 'hasContactPhone', 'cancelledReason', 'closedAt', 'createdAt', 'updatedAt',
        ],
        properties: {
          id: { type: 'string', format: 'uuid' },
          code: { type: 'string', example: 'SOS-261222-AB12CD' },
          type: { type: 'string', enum: ['SOS', 'STANDARD'] },
          priority: { type: 'string', enum: ['NORMAL', 'URGENT', 'CRITICAL'] },
          status: { $ref: '#/components/schemas/LifecycleStatus' },
          dbStatus: { type: 'string' },
          escalated: { type: 'boolean' },
          bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
          component: { $ref: '#/components/schemas/ComponentCode' },
          unitsRequired: { type: 'integer' },
          unitsFulfilled: { type: 'integer' },
          patientName: { type: 'string' },
          patientAge: { type: ['integer', 'null'] },
          patientGender: { type: ['string', 'null'] },
          hospital: {
            type: 'object',
            required: ['id', 'name'],
            properties: { id: { type: ['string', 'null'], format: 'uuid' }, name: { type: 'string' } },
          },
          state: { type: 'string' },
          district: { type: 'string' },
          city: { type: ['string', 'null'] },
          area: { type: ['string', 'null'] },
          searchRadiusKm: { type: 'integer' },
          neededBy: { type: ['string', 'null'], format: 'date-time' },
          isDuplicateSuspect: { type: 'boolean' },
          duplicateOfId: { type: ['string', 'null'], format: 'uuid' },
          hasContactPhone: { type: 'boolean' },
          cancelledReason: { type: ['string', 'null'] },
          closedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          matches: { type: 'array', items: { $ref: '#/components/schemas/MatchSummary' } },
          timeline: { type: 'array', items: { $ref: '#/components/schemas/TimelineEntry' } },
        },
        description: 'Contact phone ciphertext and exact coordinates are never included.',
      },
      RequestEnvelope: {
        type: 'object',
        required: ['request'],
        properties: { request: { $ref: '#/components/schemas/SosRequest' } },
      },
      RequestListResponse: {
        type: 'object',
        required: ['items', 'nextCursor'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/SosRequest' } },
          nextCursor: { type: ['string', 'null'], format: 'uuid' },
        },
      },
      DonorMatch: {
        type: 'object',
        required: ['id', 'status', 'wave', 'compatibilityNote', 'distanceBand', 'expiresAt', 'notifiedAt', 'respondedAt', 'response', 'request'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          status: { type: 'string' },
          wave: { type: 'integer' },
          compatibilityNote: { type: ['string', 'null'] },
          distanceBand: { type: ['string', 'null'] },
          expiresAt: { type: ['string', 'null'], format: 'date-time' },
          notifiedAt: { type: ['string', 'null'], format: 'date-time' },
          respondedAt: { type: ['string', 'null'], format: 'date-time' },
          response: {
            type: ['object', 'null'],
            properties: {
              type: { type: 'string', enum: ['ACCEPT', 'DECLINE'] },
              reason: { type: ['string', 'null'] },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
          request: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              code: { type: 'string' },
              status: { $ref: '#/components/schemas/LifecycleStatus' },
              priority: { type: 'string' },
              bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
              component: { $ref: '#/components/schemas/ComponentCode' },
              unitsRequired: { type: 'integer' },
              hospitalName: { type: 'string' },
              state: { type: 'string' },
              district: { type: 'string' },
              city: { type: ['string', 'null'] },
              area: { type: ['string', 'null'] },
              neededBy: { type: ['string', 'null'], format: 'date-time' },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
        description: 'Donor-facing match. Patient name and contact details are not present.',
      },
      DonorMatchListResponse: {
        type: 'object',
        required: ['items'],
        properties: { items: { type: 'array', items: { $ref: '#/components/schemas/DonorMatch' } } },
      },
      MatchActionResponse: {
        type: 'object',
        required: ['idempotent', 'match', 'request'],
        properties: {
          idempotent: { type: 'boolean' },
          match: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              status: { type: 'string' },
              respondedAt: { type: ['string', 'null'], format: 'date-time' },
              expiresAt: { type: ['string', 'null'], format: 'date-time' },
            },
          },
          request: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              code: { type: 'string' },
              status: { $ref: '#/components/schemas/LifecycleStatus' },
              dbStatus: { type: 'string' },
              escalated: { type: 'boolean' },
            },
          },
        },
      },
      HospitalPublic: {
        type: 'object',
        required: ['id', 'name', 'type', 'state', 'district', 'city'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          type: { type: 'string' },
          state: { type: 'string' },
          district: { type: 'string' },
          city: { type: 'string' },
        },
      },
      HospitalListResponse: {
        type: 'object',
        required: ['items'],
        properties: { items: { type: 'array', items: { $ref: '#/components/schemas/HospitalPublic' } } },
      },
      StaffLinkResponse: {
        type: 'object',
        required: ['staff'],
        properties: {
          staff: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              userId: { type: 'string', format: 'uuid' },
              hospitalId: { type: 'string', format: 'uuid' },
              staffRole: { type: 'string' },
              isActive: { type: 'boolean' },
            },
          },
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
