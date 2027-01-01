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
const ok = (description: string, schemaRef?: string) => ({
  description,
  content: { 'application/json': { schema: schemaRef ? { $ref: schemaRef } : { type: 'object' } } },
})
const orgErrors = {
  '400': { $ref: '#/components/responses/ValidationError' },
  '401': { $ref: '#/components/responses/Error' },
  '403': { $ref: '#/components/responses/Error' },
  '404': { $ref: '#/components/responses/Error' },
  '409': { $ref: '#/components/responses/Error' },
}
const uuidPathParam = (name: string) => ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' } })

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'PULSE CONNECT API',
    version: '0.11.0',
    description:
      'Backend API for the PULSE CONNECT healthcare emergency and blood resource platform. ' +
      'Phase 2 adds health, readiness and documentation endpoints. ' +
      'Phase 3 adds authentication, rotating refresh sessions, RBAC and user management. ' +
      'Phase 4 adds the SOS request workflow: creation, verification, donor matching with published ' +
      'ABO/Rh candidate rules, donor accept/decline responses, backup escalation, coordination ' +
      'lifecycle, status history and audit logs. The engine proposes candidates only; qualified ' +
      'hospital and blood-bank staff decide compatibility, eligibility and fulfillment. ' +
      'Phase 5 adds hospital and blood bank registration and verification, staff linking, hospital dashboards ' +
      'and incoming request visibility, component-wise inventory with reservations, expiry sweeps, alerts and ' +
      'audit logs, plus a verified facility network and blood component transfer workflow. Facility addresses ' +
      'are encrypted at rest; inventory states are stock records and never clinical decisions. ' +
      'Phase 6 adds self-service donor endpoints for the Expo app: own donor profile, availability with ' +
      'consent checks, consent grant/revoke, donation history and a privacy-safe digital donor card. ' +
      'Milestone D adds PULSE AI: a grounded multi-agent text assistant with conversation history, ' +
      'a closed allowlist of read-only backend tools, clinical safety rules, prompt-injection defence, ' +
      'per-user rate limiting and an optional OpenAI-compatible provider adapter. No AI provider is ' +
      'configured by default (provider status NOT_CONFIGURED); replies then use fixed rules and live ' +
      'authorized backend data only. No write tools exist: data-changing intents return navigation guidance. ' +
      'Milestone E adds PULSE Voice AI on top of the same assistant: voice input and spoken replies use the ' +
      'platform speech service of the browser or device when available, and only the recognized text is sent ' +
      'to the existing message API. PULSE servers accept and store no audio; server STT/TTS remain NOT_CONFIGURED. ' +
      'Milestone F adds TrustGuard AI: advisory security and fraud-intelligence rules on existing records, ' +
      'explainable risk scoring, an admin-only review queue under /admin/trust-guard (flags.review), human ' +
      'review decisions with notes and audit history, and a read-only aggregate summary tool for PULSE AI. ' +
      'TrustGuard never bans accounts, rejects SOS requests, changes inventory or makes clinical decisions automatically. ' +
      'Milestone G adds Predictive Intelligence: deterministic statistical forecasting on existing records for blood demand, inventory depletion, hospital demand, emergency volume and aggregate donor availability. ' +
      'Every route requires analytics.read and facility scope. Forecasts are unvalidated, advisory and never change inventory, requests, donors or users; recorded snapshots reuse the Prediction table. ' +
      'Milestone H adds Document Intelligence: encrypted private document storage (no public URLs), upload validation against malicious files, deterministic classification, provider-independent OCR and summary interfaces (NOT_CONFIGURED by default), pattern-based structured field extraction, explicit owner-consent sharing with users or facilities, version history, retry, deletion with retained audit metadata and access logs. ' +
      'Documents are never logged; OCR text is labelled as possibly inaccurate, summaries are labelled as rule-based or AI-generated with limitations, and no route diagnoses, prescribes or makes clinical decisions. ' +
      'Milestone J adds Healthcare Digital Twin deterministic simulations labelled SIMULATED (DigitalTwinSimulation, SimulationDataMode), advisory-only Resource Router recommendations (automaticAction NONE, human approval required), consent-based community campaigns and an aggregate-only Healthcare Command Center summary. Simulated values never represent live facility conditions; campaign confirmedDonations counts only staff-set ATTENDED registrations and is not proof of a blood donation; no route dispatches resources or writes DonationRecord.',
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
    { name: 'Hospitals', description: 'Hospital directory, registration, profiles, dashboards, requests and staff' },
    { name: 'BloodBanks', description: 'Blood bank registration, profiles, dashboards and staff' },
    { name: 'Inventory', description: 'Component-wise blood inventory, reservations, adjustments and alerts' },
    { name: 'Transfers', description: 'Blood component transfer requests, approvals, dispatch and receipt' },
    { name: 'Network', description: 'Verified facility network and aggregate component availability' },
    { name: 'Donors', description: 'Own donor profile, availability, consents, donation history and digital donor card' },
    { name: 'Assistant', description: 'PULSE AI grounded multi-agent text assistant, conversation history, read-only tools and platform voice capability status' },
    { name: 'TrustGuard', description: 'Admin-only TrustGuard advisory security flags, explainable risk scoring, human review workflow and audit history' },
    { name: 'Analytics', description: 'Facility-scoped Predictive Intelligence forecasts, explanations, recorded history and unvalidated advisory signals' },
    { name: 'Documents', description: 'Private encrypted medical document upload, classification, provider-independent OCR, structured extraction, labelled summaries, consent-based sharing, versions, retry, deletion and access audit logs' },
    { name: 'Realtime', description: 'Authenticated WebSocket real-time transport: one-time connection tickets, connection status and heartbeat metadata; push provider stays NOT_CONFIGURED' },
    { name: 'Notifications', description: 'Per-user notification centre: list, unread count, read/unread, preferences, delivery history and push device records (push delivery NOT_CONFIGURED)' },
    { name: 'DigitalTwin', description: 'Healthcare Digital Twin: authorized LIVE_HISTORICAL baseline, deterministic SIMULATED scenarios, history and comparison (read-only, no operational writes)' },
    { name: 'ResourceRouter', description: 'Advisory Resource Router recommendations comparing verified blood-bank stock; human approval required and automaticAction NONE' },
    { name: 'Campaigns', description: 'Community donation campaigns with explicit consent, aggregate progress and staff-set attendance states' },
    { name: 'CommandCenter', description: 'Aggregate-only Healthcare Command Center summary with scoped facility, inventory, SOS, campaign, predictive, TrustGuard and realtime sections' },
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
    // --- Phase 5: hospitals, blood banks, inventory, transfers, network ---
    '/hospitals/register': {
      post: {
        tags: ['Hospitals'],
        summary: 'Register a hospital (status PENDING until verified)',
        description: 'Any authenticated account may register. The creator is linked as active hospital admin staff. Address is stored encrypted and returned only to owners.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/OrgRegisterHospitalRequest'),
        responses: { '201': ok('Hospital registered', '#/components/schemas/HospitalResponse'), ...orgErrors },
      },
    },
    '/hospitals/mine': {
      get: {
        tags: ['Hospitals'],
        summary: 'List hospitals managed by the current account (owner view)',
        security: bearerAuth,
        responses: { '200': ok('Owned hospitals', '#/components/schemas/HospitalListResponse'), ...orgErrors },
      },
    },
    '/hospitals/{id}': {
      get: {
        tags: ['Hospitals'],
        summary: 'Hospital profile (owner view or minimal public view)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Hospital profile', '#/components/schemas/HospitalProfileResponse'), ...orgErrors },
      },
      patch: {
        tags: ['Hospitals'],
        summary: 'Update owned hospital profile, address and contact',
        description: 'Requires hospitals.manage.own and an active staff link or platform admin. Address is encrypted at rest.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/OrgUpdateFacilityRequest'),
        responses: { '200': ok('Hospital updated', '#/components/schemas/HospitalResponse'), ...orgErrors },
      },
    },
    '/hospitals/{id}/dashboard': {
      get: {
        tags: ['Hospitals'],
        summary: 'Hospital dashboard (requests, staff and linked blood banks)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Hospital dashboard'), ...orgErrors },
      },
    },
    '/hospitals/{id}/requests': {
      get: {
        tags: ['Hospitals'],
        summary: 'Incoming SOS requests visible to active staff of this hospital',
        security: bearerAuth,
        parameters: [pathId, { name: 'status', in: 'query', schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } }, { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Hospital SOS requests', '#/components/schemas/RequestListResponse'), ...orgErrors },
      },
    },
    '/hospitals/{id}/staff': {
      get: {
        tags: ['Hospitals'],
        summary: 'List hospital staff links',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Hospital staff', '#/components/schemas/StaffListResponse'), ...orgErrors },
      },
      post: {
        tags: ['Hospitals'],
        summary: 'Link an account as hospital staff',
        description: 'Requires hospital_staff.manage. Role ADMIN assigns HOSPITAL_ADMIN; other roles assign HOSPITAL_STAFF.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/LinkOrgStaffRequest'),
        responses: { '201': ok('Staff linked', '#/components/schemas/OrgStaffLinkResponse'), ...orgErrors },
      },
    },
    '/hospitals/{id}/staff/{staffId}': {
      patch: {
        tags: ['Hospitals'],
        summary: 'Update hospital staff role or active state',
        security: bearerAuth,
        parameters: [pathId, uuidPathParam('staffId')],
        requestBody: requestBody('#/components/schemas/UpdateOrgStaffRequest'),
        responses: { '200': ok('Staff updated', '#/components/schemas/OrgStaffLinkResponse'), ...orgErrors },
      },
    },
    '/blood-banks/register': {
      post: {
        tags: ['BloodBanks'],
        summary: 'Register a blood bank (status PENDING until verified)',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/OrgRegisterBloodBankRequest'),
        responses: { '201': ok('Blood bank registered', '#/components/schemas/BloodBankResponse'), ...orgErrors },
      },
    },
    '/blood-banks/mine': {
      get: {
        tags: ['BloodBanks'],
        summary: 'List blood banks managed by the current account (owner view)',
        security: bearerAuth,
        responses: { '200': ok('Owned blood banks', '#/components/schemas/BloodBankListResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{id}': {
      get: {
        tags: ['BloodBanks'],
        summary: 'Blood bank profile (owner view or minimal public view)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Blood bank profile'), ...orgErrors },
      },
      patch: {
        tags: ['BloodBanks'],
        summary: 'Update owned blood bank profile, address and contact',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/OrgUpdateFacilityRequest'),
        responses: { '200': ok('Blood bank updated', '#/components/schemas/BloodBankResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{id}/dashboard': {
      get: {
        tags: ['BloodBanks'],
        summary: 'Blood bank dashboard (inventory summary, alerts, reservations, transfers)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Blood bank dashboard'), ...orgErrors },
      },
    },
    '/blood-banks/{id}/staff': {
      get: {
        tags: ['BloodBanks'],
        summary: 'List blood bank staff links',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Blood bank staff', '#/components/schemas/StaffListResponse'), ...orgErrors },
      },
      post: {
        tags: ['BloodBanks'],
        summary: 'Link an account as blood bank staff',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/LinkOrgStaffRequest'),
        responses: { '201': ok('Staff linked', '#/components/schemas/OrgStaffLinkResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{id}/staff/{staffId}': {
      patch: {
        tags: ['BloodBanks'],
        summary: 'Update blood bank staff role or active state',
        security: bearerAuth,
        parameters: [pathId, uuidPathParam('staffId')],
        requestBody: requestBody('#/components/schemas/UpdateOrgStaffRequest'),
        responses: { '200': ok('Staff updated', '#/components/schemas/OrgStaffLinkResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory': {
      get: {
        tags: ['Inventory'],
        summary: 'List inventory units with effective status (available, reserved, quarantined, expired)',
        description: 'Requires inventory.read and an active staff link to this blood bank or platform admin. Overdue units are expired by a lazy sweep before reading.',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), { name: 'component', in: 'query', schema: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] } }, { name: 'bloodGroup', in: 'query', schema: { type: 'string' } }, { name: 'state', in: 'query', schema: { type: 'string' } }, { name: 'expiringWithinDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30 } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }, { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Inventory units', '#/components/schemas/InventoryUnitListResponse'), ...orgErrors },
      },
      post: {
        tags: ['Inventory'],
        summary: 'Add a collection / stock unit',
        description: 'Requires inventory.manage. Unscreened units start QUARANTINED; cleared screening starts AVAILABLE. Expiry defaults from component shelf life; future collection dates and already-expired units are rejected.',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId')],
        requestBody: requestBody('#/components/schemas/AddInventoryUnitRequest'),
        responses: { '201': ok('Inventory unit added', '#/components/schemas/InventoryUnitResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/summary': {
      get: {
        tags: ['Inventory'],
        summary: 'Component-wise inventory summary with low-stock and near-expiry alerts',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId')],
        responses: { '200': ok('Inventory summary'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/alerts': {
      get: {
        tags: ['Inventory'],
        summary: 'Low-stock and near-expiry alerts',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), { name: 'withinDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 3 } }],
        responses: { '200': ok('Inventory alerts', '#/components/schemas/InventoryAlertsResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/expire': {
      post: {
        tags: ['Inventory'],
        summary: 'Run the expiry sweep now (expires overdue units and active reservations)',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId')],
        responses: { '200': ok('Expired units', '#/components/schemas/ExpirySweepResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/reservations': {
      get: {
        tags: ['Inventory'],
        summary: 'List inventory reservations',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'FULFILLED', 'RELEASED', 'CANCELLED', 'EXPIRED'] } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }],
        responses: { '200': ok('Reservations', '#/components/schemas/ReservationListResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/reservations/{reservationId}/release': {
      post: {
        tags: ['Inventory'],
        summary: 'Release an active reservation and return the unit to AVAILABLE',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('reservationId')],
        responses: { '200': ok('Reservation released'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/reservations/{reservationId}/fulfill': {
      post: {
        tags: ['Inventory'],
        summary: 'Fulfil an active reservation (unit becomes ISSUED)',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('reservationId')],
        responses: { '200': ok('Reservation fulfilled'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/units/{unitId}': {
      get: {
        tags: ['Inventory'],
        summary: 'Read one inventory unit',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('unitId')],
        responses: { '200': ok('Inventory unit', '#/components/schemas/InventoryUnitResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/units/{unitId}/screening': {
      post: {
        tags: ['Inventory'],
        summary: 'Record screening / testing result for a quarantined unit',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('unitId')],
        requestBody: requestBody('#/components/schemas/InventoryScreeningRequest'),
        responses: { '200': ok('Screening updated', '#/components/schemas/InventoryUnitResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/units/{unitId}/quarantine': {
      post: {
        tags: ['Inventory'],
        summary: 'Quarantine an available unexpired unit',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('unitId')],
        requestBody: requestBody('#/components/schemas/InventoryReasonRequest'),
        responses: { '200': ok('Unit quarantined', '#/components/schemas/InventoryUnitResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/units/{unitId}/discard': {
      post: {
        tags: ['Inventory'],
        summary: 'Discard a quarantined or expired unit',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('unitId')],
        requestBody: requestBody('#/components/schemas/InventoryReasonRequest'),
        responses: { '200': ok('Unit discarded', '#/components/schemas/InventoryUnitResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/units/{unitId}/adjust': {
      post: {
        tags: ['Inventory'],
        summary: 'Adjust expiry date or storage location with a reason (audited)',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('unitId')],
        requestBody: requestBody('#/components/schemas/InventoryAdjustRequest'),
        responses: { '200': ok('Unit adjusted', '#/components/schemas/InventoryUnitResponse'), ...orgErrors },
      },
    },
    '/blood-banks/{bankId}/inventory/units/{unitId}/reserve': {
      post: {
        tags: ['Inventory'],
        summary: 'Atomically reserve an available unit',
        description: 'Conditional update inside a transaction prevents double reservation and negative stock. Default hold is 24 hours, maximum 7 days.',
        security: bearerAuth,
        parameters: [uuidPathParam('bankId'), uuidPathParam('unitId')],
        requestBody: requestBody('#/components/schemas/InventoryReserveRequest', false),
        responses: { '200': ok('Unit reserved', '#/components/schemas/ReservationResponse'), ...orgErrors },
      },
    },
    '/transfers': {
      post: {
        tags: ['Transfers'],
        summary: 'Create a blood component transfer request',
        description: 'Requires transfers.manage and active staff access to the receiving organisation (or platform admin). Only verified facilities can participate. Units must be AVAILABLE, screening-cleared, unexpired and not already in a transfer.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/CreateTransferRequest'),
        responses: { '201': ok('Transfer requested', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
      get: {
        tags: ['Transfers'],
        summary: 'List transfers visible to the current account organisations',
        security: bearerAuth,
        parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED'] } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Transfers', '#/components/schemas/TransferListResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}': {
      get: {
        tags: ['Transfers'],
        summary: 'Read a transfer (related organisations or platform admin only)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Transfer', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}/history': {
      get: {
        tags: ['Transfers'],
        summary: 'Transfer status history from the audit log',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Transfer history', '#/components/schemas/TransferHistoryResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}/approve': {
      post: {
        tags: ['Transfers'],
        summary: 'Approve a requested transfer and hold units (sending blood bank)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Transfer approved', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}/reject': {
      post: {
        tags: ['Transfers'],
        summary: 'Reject a requested transfer with a reason (sending blood bank)',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/TransferRejectRequest'),
        responses: { '200': ok('Transfer rejected', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}/dispatch': {
      post: {
        tags: ['Transfers'],
        summary: 'Dispatch an approved transfer (sending blood bank)',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/TransferDispatchRequest', false),
        responses: { '200': ok('Transfer dispatched', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}/receive': {
      post: {
        tags: ['Transfers'],
        summary: 'Confirm receipt of a dispatched transfer (receiving organisation)',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Transfer received', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
    },
    '/transfers/{id}/cancel': {
      post: {
        tags: ['Transfers'],
        summary: 'Cancel a transfer (requested by either party; approved only by sender)',
        description: 'Cancelling an approved transfer releases held units back to AVAILABLE.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/TransferCancelRequest', false),
        responses: { '200': ok('Transfer cancelled', '#/components/schemas/TransferResponse'), ...orgErrors },
      },
    },
    '/network/availability': {
      get: {
        tags: ['Network'],
        summary: 'Verified facility network with aggregate blood component availability',
        description: 'Requires transfers.manage. Returns verified blood banks with aggregate AVAILABLE, screening-cleared, unexpired counts and verified hospitals. Never exposes unit codes, addresses or contacts.',
        security: bearerAuth,
        parameters: [{ name: 'state', in: 'query', schema: { type: 'string' } }, { name: 'district', in: 'query', schema: { type: 'string' } }, { name: 'kind', in: 'query', schema: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] } }, { name: 'component', in: 'query', schema: { type: 'string' } }, { name: 'bloodGroup', in: 'query', schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }],
        responses: { '200': ok('Network availability'), ...orgErrors },
      },
    },
    '/donors/me': {
      get: {
        tags: ['Donors'],
        summary: 'Read own donor profile',
        description: 'Requires donors.manage.self. Returns only privacy-safe profile fields, never exact coordinates.',
        security: bearerAuth,
        responses: { '200': ok('Own donor profile', '#/components/schemas/DonorResponse'), ...orgErrors },
      },
    },
    '/donors/me/availability': {
      patch: {
        tags: ['Donors'],
        summary: 'Update own donor availability',
        description: 'Requires donors.manage.self. Setting AVAILABLE requires active DATA_PROCESSING and LOCATION_SHARING consents, otherwise returns 409 CONSENT_REQUIRED. Audited.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/DonorAvailabilityRequest'),
        responses: { '200': ok('Availability updated', '#/components/schemas/DonorResponse'), ...orgErrors },
      },
    },
    '/donors/me/consents': {
      get: {
        tags: ['Donors'],
        summary: 'List own effective consents',
        description: 'Requires donors.manage.self. Returns one effective record for each of the four consent types.',
        security: bearerAuth,
        responses: { '200': ok('Own consents', '#/components/schemas/DonorConsentListResponse'), ...orgErrors },
      },
      post: {
        tags: ['Donors'],
        summary: 'Grant or revoke a donor consent',
        description: 'Requires donors.manage.self. Revoking DATA_PROCESSING or LOCATION_SHARING also sets availability to UNAVAILABLE. Audited.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/DonorConsentUpdateRequest'),
        responses: { '200': ok('Consent updated', '#/components/schemas/DonorConsentUpdateResponse'), ...orgErrors },
      },
    },
    '/donors/me/donations': {
      get: {
        tags: ['Donors'],
        summary: 'List own donation history',
        description: 'Requires donors.manage.self. Latest first, with facility and component names.',
        security: bearerAuth,
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }],
        responses: { '200': ok('Own donation history', '#/components/schemas/DonorDonationListResponse'), ...orgErrors },
      },
    },
    '/donors/me/card': {
      get: {
        tags: ['Donors'],
        summary: 'Read own digital donor card',
        description: 'Requires donors.manage.self. Coordination card only: no government ID and no clinical eligibility certification.',
        security: bearerAuth,
        responses: { '200': ok('Digital donor card', '#/components/schemas/DonorCardResponse'), ...orgErrors },
      },
    },
    '/admin/hospitals': {
      get: {
        tags: ['Admin'],
        summary: 'List hospitals for verification review',
        security: bearerAuth,
        parameters: [{ name: 'verificationStatus', in: 'query', schema: { type: 'string', enum: ['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED'] } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Hospitals for review', '#/components/schemas/HospitalListResponse'), ...orgErrors },
      },
    },
    '/admin/blood-banks': {
      get: {
        tags: ['Admin'],
        summary: 'List blood banks for verification review',
        security: bearerAuth,
        parameters: [{ name: 'verificationStatus', in: 'query', schema: { type: 'string', enum: ['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED'] } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Blood banks for review', '#/components/schemas/BloodBankListResponse'), ...orgErrors },
      },
    },
    '/admin/hospitals/{id}/verification': {
      post: {
        tags: ['Admin'],
        summary: 'Verify, reject or expire a hospital verification record',
        description: 'Requires verifications.review. A rejection requires notes. Every decision is audited.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/VerifyFacilityRequest'),
        responses: { '200': ok('Hospital verification updated', '#/components/schemas/HospitalResponse'), ...orgErrors },
      },
    },
    '/admin/blood-banks/{id}/verification': {
      post: {
        tags: ['Admin'],
        summary: 'Verify, reject or expire a blood bank verification record',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/VerifyFacilityRequest'),
        responses: { '200': ok('Blood bank verification updated', '#/components/schemas/BloodBankResponse'), ...orgErrors },
      },
    },
    '/assistant/status': {
      get: {
        tags: ['Assistant'],
        summary: 'Read PULSE AI status, provider state and role-aware starter prompts',
        description: 'Requires a signed-in account. Reports provider NOT_CONFIGURED, CONFIGURED or DEGRADED. Never exposes provider keys.',
        security: bearerAuth,
        responses: { '200': ok('Assistant status', '#/components/schemas/AssistantStatusResponse'), '401': { $ref: '#/components/responses/Error' } },
      },
    },
    '/assistant/voice/status': {
      get: {
        tags: ['Assistant'],
        summary: 'Read PULSE Voice AI capability and provider status',
        description: 'Requires a signed-in account. Reports that voice uses platform speech when available and that server STT/TTS are NOT_CONFIGURED. No audio is uploaded, stored or returned by this endpoint. Never exposes secrets.',
        security: bearerAuth,
        responses: { '200': ok('Voice capability status', '#/components/schemas/AssistantVoiceStatusResponse'), '401': { $ref: '#/components/responses/Error' } },
      },
    },
    '/assistant/conversations': {
      get: {
        tags: ['Assistant'],
        summary: 'List the signed-in user conversation history',
        security: bearerAuth,
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }],
        responses: { '200': ok('Conversations', '#/components/schemas/AssistantConversationListResponse'), '400': { $ref: '#/components/responses/ValidationError' }, '401': { $ref: '#/components/responses/Error' } },
      },
      post: {
        tags: ['Assistant'],
        summary: 'Create a private conversation',
        description: 'Creates a conversation owned by the signed-in user. Audited as AI_CONVERSATION_CREATED.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/AssistantCreateConversationRequest', false),
        responses: { '201': ok('Conversation created', '#/components/schemas/AssistantConversationResponse'), '400': { $ref: '#/components/responses/ValidationError' }, '401': { $ref: '#/components/responses/Error' } },
      },
    },
    '/assistant/conversations/{id}': {
      get: {
        tags: ['Assistant'],
        summary: 'Read one own conversation with recent messages',
        description: 'Returns 404 when the conversation does not exist or belongs to another user.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Conversation detail', '#/components/schemas/AssistantConversationDetailResponse'), ...orgErrors },
      },
      delete: {
        tags: ['Assistant'],
        summary: 'Delete one own conversation',
        description: 'Hard deletes the caller own conversation and its messages. Returns 404 for another user conversation. Audited as AI_CONVERSATION_DELETED.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Conversation deleted', '#/components/schemas/AssistantDeleteResponse'), ...orgErrors },
      },
    },
    '/assistant/conversations/{id}/messages': {
      post: {
        tags: ['Assistant'],
        summary: 'Send a message and receive a grounded reply',
        description: 'Per-user rate limited. Runs safety checks, deterministic routing, authorized read-only tools (strict schema, permission, timeout, redaction, audit) and output policy validation. Advisory guidance only: no write tools, no diagnosis, medication, transfusion approval or donor eligibility decisions. Audited as AI_MESSAGE_SENT and AI_TOOL_CALLED without message content.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/AssistantSendMessageRequest'),
        responses: { '201': ok('Reply stored', '#/components/schemas/AssistantSendMessageResponse'), ...orgErrors, '429': { $ref: '#/components/responses/RateLimited' } },
      },
    },
    '/admin/trust-guard/overview': {
      get: {
        tags: ['TrustGuard'],
        summary: 'Read the TrustGuard admin dashboard overview',
        description: 'Requires flags.review. Returns aggregate flag counts, rule catalogue, review decision guide and last scan summary. Advisory only; no automatic enforcement.',
        security: bearerAuth,
        responses: { '200': ok('TrustGuard overview', '#/components/schemas/TrustGuardOverviewResponse'), ...orgErrors },
      },
    },
    '/admin/trust-guard/rules': {
      get: {
        tags: ['TrustGuard'],
        summary: 'List TrustGuard detection rules and thresholds',
        description: 'Requires flags.review. Rules are advisory review triggers, not fraud verdicts.',
        security: bearerAuth,
        responses: { '200': ok('TrustGuard rule catalogue', '#/components/schemas/TrustGuardRulesResponse'), ...orgErrors },
      },
    },
    '/admin/trust-guard/scan': {
      post: {
        tags: ['TrustGuard'],
        summary: 'Run TrustGuard detection rules and create advisory flags',
        description: 'Requires flags.review and is rate limited per admin. Reads existing records only and creates deduplicated OPEN flags plus audit entries. Never changes a user, SOS request, session or inventory record.',
        security: bearerAuth,
        responses: { '201': ok('Scan result', '#/components/schemas/TrustGuardScanResponse'), ...orgErrors, '429': { $ref: '#/components/responses/RateLimited' } },
      },
    },
    '/admin/trust-guard/flags': {
      get: {
        tags: ['TrustGuard'],
        summary: 'List TrustGuard flags with filters',
        description: 'Requires flags.review. Cursor paginated. Returns safe flag explanations only; raw stored details are not exposed.',
        security: bearerAuth,
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['OPEN', 'UNDER_REVIEW', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED', 'ESCALATED'] } },
          { name: 'severity', in: 'query', schema: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] } },
          { name: 'rule', in: 'query', schema: { type: 'string', enum: ['ACCOUNT_ANOMALY', 'DUPLICATE_DONOR_ACTIVITY', 'SUSPICIOUS_SOS_PATTERN', 'INVENTORY_ANOMALY', 'LOGIN_SESSION_ANOMALY', 'DUPLICATE_REQUEST'] } },
          { name: 'userId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'requestId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: { '200': ok('TrustGuard flags', '#/components/schemas/TrustGuardFlagListResponse'), ...orgErrors },
      },
    },
    '/admin/trust-guard/flags/{id}': {
      get: {
        tags: ['TrustGuard'],
        summary: 'Read one flag with safe subject summary and investigation history',
        description: 'Requires flags.review. Returns rule reasons, safe evidence, minimal account/request summary (no contact or patient details) and audit history of review decisions.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('TrustGuard flag detail', '#/components/schemas/TrustGuardFlagDetailResponse'), ...orgErrors },
      },
    },
    '/admin/trust-guard/flags/{id}/review': {
      post: {
        tags: ['TrustGuard'],
        summary: 'Record a human review decision for a flag',
        description: 'Requires flags.review. Decisions: START_REVIEW, ESCALATE, CONFIRM, CLEAR_FALSE_POSITIVE, REOPEN. Notes are required. Updates only the flag review fields and appends an audit entry with the previous and new status. Never enforces an action on a user, SOS request or inventory.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/TrustGuardReviewRequest'),
        responses: { '200': ok('Review saved', '#/components/schemas/TrustGuardReviewResponse'), ...orgErrors, '409': { $ref: '#/components/responses/Error' } },
      },
    },
    '/admin/trust-guard/risk/{userId}': {
      get: {
        tags: ['TrustGuard'],
        summary: 'Compute an on-demand advisory risk assessment for one account',
        description: 'Requires flags.review. Runs detection rules read-only and returns a capped explainable score. Creates no flags and performs no enforcement action.',
        security: bearerAuth,
        parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Risk assessment', '#/components/schemas/TrustGuardRiskResponse'), ...orgErrors },
      },
    },
    '/analytics/overview': {
      get: {
        tags: ['Analytics'],
        summary: 'Read the authorized predictive overview',
        description: 'Requires analytics.read. Returns role-scoped overview counts, advisory shortage and inventory attention lists, increasing-demand facilities, aggregate donor availability trend and emergency early warning. Admin sees the platform network; hospital and blood bank staff see only their active linked facilities. Forecasts are unvalidated statistical estimates and never guarantee availability.',
        security: bearerAuth,
        parameters: [{ name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } }],
        responses: { '200': ok('Predictive overview', '#/components/schemas/AnalyticsOverviewResponse'), ...orgErrors },
      },
    },
    '/analytics/blood-demand': {
      get: {
        tags: ['Analytics'],
        summary: 'Forecast blood-component demand with history and explanation',
        description: 'Requires analytics.read. Hospital scope uses non-cancelled, non-duplicate BloodRequest units; blood bank scope uses reservation demand and own recorded stock. Admin must select hospitalId or bloodBankId; staff default to their own linked facility and cannot request another facility. Insufficient history returns INSUFFICIENT_DATA with no fabricated forecast.',
        security: bearerAuth,
        parameters: [
          { name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } },
          { name: 'component', in: 'query', schema: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] } },
          { name: 'bloodGroup', in: 'query', schema: { type: 'string', enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'] } },
          { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: { '200': ok('Blood demand forecast', '#/components/schemas/AnalyticsForecastResponse'), ...orgErrors },
      },
    },
    '/analytics/inventory': {
      get: {
        tags: ['Analytics'],
        summary: 'Forecast inventory depletion and expiry for an authorized blood bank',
        description: 'Requires analytics.read and blood bank scope. Predicts depletion from fulfilled reservation usage and current cleared available stock, lists expiry buckets and advisory review levels. Missing inventory rows return MISSING_INVENTORY_DATA; no purchase, reservation, discard, issue or transfer occurs.',
        security: bearerAuth,
        parameters: [
          { name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } },
          { name: 'component', in: 'query', schema: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] } },
          { name: 'bloodGroup', in: 'query', schema: { type: 'string', enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'] } },
          { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: { '200': ok('Inventory depletion forecast', '#/components/schemas/AnalyticsForecastResponse'), ...orgErrors },
      },
    },
    '/analytics/hospital-demand': {
      get: {
        tags: ['Analytics'],
        summary: 'Forecast hospital request volume and blood-unit demand',
        description: 'Requires analytics.read and hospital scope. Returns observed history and separate forecast points for request volume and requested units, an increasing-demand pattern, and an advisory shortage signal from the hospital own historical unmet demand only. No blood bank stock is exposed to hospital staff.',
        security: bearerAuth,
        parameters: [
          { name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } },
          { name: 'component', in: 'query', schema: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] } },
          { name: 'bloodGroup', in: 'query', schema: { type: 'string', enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'] } },
          { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: { '200': ok('Hospital demand forecast', '#/components/schemas/AnalyticsForecastResponse'), ...orgErrors },
      },
    },
    '/analytics/donor-availability': {
      get: {
        tags: ['Analytics'],
        summary: 'Read aggregate donor availability trends for the authorized scope',
        description: 'Requires analytics.read. Returns network-level or facility-scoped aggregate response counts, acceptance rate, completed donation units, forecasted accepted responses and possible supply gaps. Never returns donor IDs, contact, location or clinical eligibility.',
        security: bearerAuth,
        parameters: [{ name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } }, { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } }, { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Donor availability trend', '#/components/schemas/AnalyticsForecastResponse'), ...orgErrors },
      },
    },
    '/analytics/emergency-demand': {
      get: {
        tags: ['Analytics'],
        summary: 'Read SOS and request volume early-warning trend',
        description: 'Requires analytics.read. Compares recent 7-day request activity with the prior 7 days and returns an advisory warning level with observed history and forecast points. Duplicate-suspect requests are excluded; cancelled requests remain activity counts. Never classifies an emergency or changes request priority.',
        security: bearerAuth,
        parameters: [{ name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } }, { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } }, { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': ok('Emergency demand trend', '#/components/schemas/AnalyticsForecastResponse'), ...orgErrors },
      },
    },
    '/analytics/history': {
      get: {
        tags: ['Analytics'],
        summary: 'List authorized recorded forecast snapshots',
        description: 'Requires analytics.read. Admin sees all recorded Prediction rows; staff see only snapshots stored under their linked hospital or blood bank scope. Invalid stored rows are skipped and counted; stale rows older than 24 hours are labelled.',
        security: bearerAuth,
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, { name: 'forecastType', in: 'query', schema: { type: 'string', enum: ['BLOOD_DEMAND', 'INVENTORY_DEPLETION', 'HOSPITAL_DEMAND', 'EMERGENCY_DEMAND', 'DONOR_AVAILABILITY'] } }],
        responses: { '200': ok('Forecast history', '#/components/schemas/AnalyticsHistoryResponse'), ...orgErrors },
      },
    },
    '/analytics/forecasts': {
      post: {
        tags: ['Analytics'],
        summary: 'Record an advisory forecast snapshot in Prediction history',
        description: 'Requires analytics.read and facility scope. Computes one deterministic advisory forecast and stores only a Prediction row plus a FORECAST_SNAPSHOT_CREATED audit entry. Extra body fields are rejected. Insufficient history returns 409 CONFLICT. No operational table is changed and no enforcement action exists.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/AnalyticsSnapshotRequest'),
        responses: { '201': ok('Forecast snapshot recorded', '#/components/schemas/AnalyticsForecastDetailResponse'), ...orgErrors },
      },
    },
    '/analytics/forecasts/{id}': {
      get: {
        tags: ['Analytics'],
        summary: 'Read one recorded forecast with explanation and validation state',
        description: 'Requires analytics.read and scope access. Returns the stored forecast, signals, limitations and stale warning. Invalid or incomplete stored data returns 422 VALIDATION_ERROR; forecasts outside the caller scope return 404.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Forecast detail', '#/components/schemas/AnalyticsForecastDetailResponse'), ...orgErrors, '422': { $ref: '#/components/responses/ValidationError' } },
      },
    },
    '/documents/status': {
      get: {
        tags: ['Documents'],
        summary: 'Document Intelligence capability status',
        description: 'Requires authentication. Reports OCR and summary provider status honestly (NOT_CONFIGURED by default), storage encryption and public URL policy, limits, document types and limitations.',
        security: bearerAuth,
        responses: { '200': ok('Document capability status', '#/components/schemas/DocumentsStatusResponse'), '401': { $ref: '#/components/responses/Error' } },
      },
    },
    '/documents': {
      get: {
        tags: ['Documents'],
        summary: 'List own documents',
        description: 'Requires documents.manage.own. Returns metadata of the caller-owned non-deleted documents and limitations. Contents are never included.',
        security: bearerAuth,
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, { name: 'type', in: 'query', schema: { type: 'string', enum: ['LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER'] } }, { name: 'status', in: 'query', schema: { type: 'string', enum: ['UPLOADED', 'PROCESSING', 'PROCESSED', 'PROCESSED_NO_OCR', 'FAILED', 'QUARANTINED', 'DELETED'] } }],
        responses: { '200': ok('Own documents', '#/components/schemas/DocumentListResponse'), ...orgErrors },
      },
      post: {
        tags: ['Documents'],
        summary: 'Upload a medical document',
        description: 'Requires documents.manage.own. Raw request body must be PDF, PNG or JPEG with a matching extension in X-File-Name. Validates size, magic bytes, extension mismatch, double extensions, embedded scripts/launch actions, SVG/HTML content and archive/executable signatures. Stores encrypted bytes outside the web root. Runs provider-independent processing: OCR NOT_CONFIGURED returns 201 with status PROCESSED_NO_OCR and error OCR_NOT_CONFIGURED; provider failure returns 201 with status FAILED and error OCR_FAILED. File contents are never logged. Metadata and query values must be strict.',
        security: bearerAuth,
        parameters: [
          { name: 'type', in: 'query', schema: { type: 'string', enum: ['LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER'], default: 'OTHER' } },
          { name: 'title', in: 'query', schema: { type: 'string', minLength: 1, maxLength: 160 } },
          { name: 'description', in: 'query', schema: { type: 'string', maxLength: 500 } },
          { name: 'patientId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'facilityKind', in: 'query', schema: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] } },
          { name: 'facilityId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'X-File-Name', in: 'header', required: true, schema: { type: 'string' }, description: 'URL-encoded original file name with allowed extension.' },
        ],
        requestBody: {
          required: true,
          content: {
            'application/pdf': { schema: { type: 'string', format: 'binary' } },
            'image/png': { schema: { type: 'string', format: 'binary' } },
            'image/jpeg': { schema: { type: 'string', format: 'binary' } },
          },
        },
        responses: { '201': ok('Document stored and processed or labelled NOT_CONFIGURED/FAILED', '#/components/schemas/DocumentUploadResponse'), '413': { $ref: '#/components/responses/Error' }, '415': { $ref: '#/components/responses/Error' }, '422': { $ref: '#/components/responses/ValidationError' }, ...orgErrors },
      },
    },
    '/documents/shared': {
      get: {
        tags: ['Documents'],
        summary: 'List documents shared with me or my active facility',
        description: 'Requires documents.read plus an active non-expired owner consent share to the caller or to an active staff-linked facility. Read-only metadata only; contents are not included.',
        security: bearerAuth,
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }, { name: 'type', in: 'query', schema: { type: 'string', enum: ['LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER'] } }],
        responses: { '200': ok('Shared documents', '#/components/schemas/SharedDocumentListResponse'), ...orgErrors },
      },
    },
    '/documents/{id}': {
      get: {
        tags: ['Documents'],
        summary: 'Read document detail with labelled extraction and summary',
        description: 'Owner needs documents.manage.own. Non-owner needs documents.read and an active consent share to the user or an active staff-linked facility; a share without permission returns 403, all other unauthorized access returns 404 and is logged as denied. Returns metadata, latest extraction with OCR status, structured fields, labelled summary and limitations. Access is logged; contents are never logged to application logs.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Document detail', '#/components/schemas/DocumentDetailResponse'), '410': { $ref: '#/components/responses/Error' }, ...orgErrors },
      },
      delete: {
        tags: ['Documents'],
        summary: 'Delete a document',
        description: 'Requires documents.manage.own and ownership. Removes encrypted file bytes for all versions immediately and revokes active shares; metadata, version rows and audit/access logs are kept. Non-owners get 404.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: { required: false, content: { 'application/json': { schema: { $ref: '#/components/schemas/DocumentDeleteRequest' } } } },
        responses: { '200': ok('Document deleted', '#/components/schemas/DocumentDeleteResponse'), ...orgErrors },
      },
    },
    '/documents/{id}/status': {
      get: {
        tags: ['Documents'],
        summary: 'Read document processing status and processing history',
        description: 'Same authorization as document detail: owner needs documents.manage.own; non-owner needs documents.read and an active consent share, otherwise 404 or 403 and denied access is logged. Returns metadata, current status, attempt count, retryable flag for the owner, last processed time and per-version processing history (version, OCR status, provider, error code, character count, time). Access is logged as VIEW_STATUS. Contents and OCR text are never returned or logged by this endpoint.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Processing status and history', '#/components/schemas/DocumentStatusResponse'), '410': { $ref: '#/components/responses/Error' }, ...orgErrors },
      },
    },
    '/documents/{id}/extraction': {
      get: {
        tags: ['Documents'],
        summary: 'Read extracted document information without the generated summary',
        description: 'Same authorization as document detail. Returns document metadata, the latest extraction with OCR text when available, structured fields (document date, issuing facility, report type, tests with values, units and explicit reference ranges, missing and uncertain fields) and limitations. The generated summary is explicitly null; use the summary endpoint. Access is logged as VIEW_EXTRACTION. Extracted values are OCR-based suggestions and never clinical decisions.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Extracted document information', '#/components/schemas/DocumentExtractionResponse'), '410': { $ref: '#/components/responses/Error' }, ...orgErrors },
      },
    },
    '/documents/{id}/summary': {
      get: {
        tags: ['Documents'],
        summary: 'Read the labelled document summary only',
        description: 'Same authorization as document detail. Returns only the labelled summary (deterministic rule-based when no AI provider is configured, or AI/external output after the safety guard), OCR status, extraction version and limitations. Raw OCR text is not returned. Access is logged as VIEW_SUMMARY. Summaries may be incomplete or wrong and are never a diagnosis, prescription or treatment advice.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Labelled document summary', '#/components/schemas/DocumentSummaryResponse'), '410': { $ref: '#/components/responses/Error' }, ...orgErrors },
      },
    },
    '/documents/{id}/content': {
      get: {
        tags: ['Documents'],
        summary: 'Download stored document bytes through an authenticated endpoint',
        description: 'Owner or authorized shared reader (documents.read plus active consent share). No public URL exists. Response has private no-store cache, nosniff and sandbox CSP headers. Download is logged with role and size, never content.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': { description: 'Stored document bytes', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } }, '410': { $ref: '#/components/responses/Error' }, ...orgErrors },
      },
    },
    '/documents/{id}/retry': {
      post: {
        tags: ['Documents'],
        summary: 'Retry processing after failure or OCR NOT_CONFIGURED',
        description: 'Requires documents.manage.own and ownership. Allowed only when status is FAILED or PROCESSED_NO_OCR. Increments attemptCount, reruns provider-independent processing for the latest version and logs audit/access entries. Other statuses return 409.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Retry result', '#/components/schemas/DocumentUploadResponse'), ...orgErrors },
      },
    },
    '/documents/{id}/versions': {
      get: {
        tags: ['Documents'],
        summary: 'List document version history',
        description: 'Requires documents.manage.own and ownership. Returns metadata of every stored file version.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Version history', '#/components/schemas/DocumentVersionsResponse'), ...orgErrors },
      },
      post: {
        tags: ['Documents'],
        summary: 'Upload a new document version',
        description: 'Requires documents.manage.own and ownership. Same validation as upload. Stores the new encrypted version, updates latest metadata and reprocesses; older extraction rows stay in history while only the latest version is presented as current.',
        security: bearerAuth,
        parameters: [pathId, { name: 'title', in: 'query', schema: { type: 'string', minLength: 1, maxLength: 160 } }, { name: 'note', in: 'query', schema: { type: 'string', maxLength: 300 } }, { name: 'X-File-Name', in: 'header', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } },
        responses: { '201': ok('New version stored', '#/components/schemas/DocumentUploadResponse'), '413': { $ref: '#/components/responses/Error' }, '415': { $ref: '#/components/responses/Error' }, '422': { $ref: '#/components/responses/ValidationError' }, ...orgErrors },
      },
    },
    '/documents/{id}/share': {
      post: {
        tags: ['Documents'],
        summary: 'Grant a consent-based share',
        description: 'Requires documents.manage.own and ownership. Body must contain consent: true, exactly one target (sharedWithUserId or facility kind+id) and optional bounded expiresInDays (default 7, max configured). Creates a DocumentShare row and audit entry. Revocation is immediate.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/DocumentShareRequest'),
        responses: { '201': ok('Share granted', '#/components/schemas/DocumentShareResponse'), ...orgErrors },
      },
    },
    '/documents/{id}/shares': {
      get: {
        tags: ['Documents'],
        summary: 'List shares created for a document',
        description: 'Requires documents.manage.own and ownership. Returns share targets, consent version, expiry, revocation state and active flag.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Document shares', '#/components/schemas/DocumentSharesResponse'), ...orgErrors },
      },
    },
    '/documents/{id}/shares/{shareId}': {
      delete: {
        tags: ['Documents'],
        summary: 'Revoke a share immediately',
        description: 'Requires documents.manage.own and ownership. Marks the share revoked and logs audit/access entries. Shared users lose access at once; repeated revoke returns 409.',
        security: bearerAuth,
        parameters: [pathId, uuidPathParam('shareId')],
        responses: { '200': ok('Share revoked', '#/components/schemas/DocumentShareResponse'), ...orgErrors },
      },
    },
    '/documents/{id}/access-log': {
      get: {
        tags: ['Documents'],
        summary: 'Read metadata-only document access log',
        description: 'Allowed for the document owner or an administrator (requests.read.any); others get 403. Returns access events (action, outcome, actor role, metadata, time). Document contents are never stored in logs.',
        security: bearerAuth,
        parameters: [pathId, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }],
        responses: { '200': ok('Document access log', '#/components/schemas/DocumentAccessLogResponse'), ...orgErrors },
      },
    },
    '/realtime/ticket': {
      post: {
        tags: ['Realtime'],
        summary: 'Issue a one-time real-time connection ticket',
        description: 'Requires authentication. Returns a short-lived single-use ticket (default 30 seconds) and the WebSocket path. Rate limited per user (60 per minute). Returns 503 REALTIME_UNAVAILABLE when real-time is disabled.',
        security: bearerAuth,
        responses: { '200': ok('Realtime ticket', '#/components/schemas/RealtimeTicketResponse'), ...orgErrors },
      },
    },
    '/realtime/status': {
      get: {
        tags: ['Realtime'],
        summary: 'Read real-time transport capability status',
        description: 'Requires authentication. Reports LIVE or UNAVAILABLE transport state, tenant id, combined Redis fan-out status and per-connection Redis health, heartbeat and stale thresholds. Push provider is always NOT_CONFIGURED.',
        security: bearerAuth,
        responses: { '200': ok('Realtime status', '#/components/schemas/RealtimeStatusResponse'), ...orgErrors },
      },
    },
    '/notifications': {
      get: {
        tags: ['Notifications'],
        summary: 'List own notifications with unread count',
        description: 'Requires authentication. Returns only the authenticated user notification rows, newest first, with unreadCount and pushProvider status NOT_CONFIGURED. Supports limit (1-50), cursor, unreadOnly and status filters.',
        security: bearerAuth,
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'cursor', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'unreadOnly', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'READ'] } },
        ],
        responses: { '200': ok('Notification list', '#/components/schemas/NotificationListResponse'), ...orgErrors },
      },
    },
    '/notifications/unread-count': {
      get: {
        tags: ['Notifications'],
        summary: 'Read own unread notification count',
        description: 'Requires authentication. Counts own notifications in QUEUED, SENT or DELIVERED state. FAILED notifications are not counted as unread.',
        security: bearerAuth,
        responses: { '200': ok('Unread count', '#/components/schemas/UnreadCountResponse'), ...orgErrors },
      },
    },
    '/notifications/preferences': {
      get: {
        tags: ['Notifications'],
        summary: 'Read own notification preferences',
        description: 'Requires authentication. Returns effective preferences (in-app and operational alerts supported) and the push provider status NOT_CONFIGURED.',
        security: bearerAuth,
        responses: { '200': ok('Notification preferences', '#/components/schemas/NotificationPreferencesResponse'), ...orgErrors },
      },
      put: {
        tags: ['Notifications'],
        summary: 'Update own notification preferences',
        description: 'Requires authentication. Updates in-app and operational-alert toggles. Push, email and SMS preferences can be stored but delivery remains NOT_CONFIGURED; no delivery is simulated.',
        security: bearerAuth,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', additionalProperties: false, minProperties: 1, properties: { inAppEnabled: { type: 'boolean' }, pushEnabled: { type: 'boolean' }, emailEnabled: { type: 'boolean' }, smsEnabled: { type: 'boolean' }, operationalAlerts: { type: 'boolean' } } } } },
        },
        responses: { '200': ok('Notification preferences updated', '#/components/schemas/NotificationPreferencesResponse'), ...orgErrors },
      },
    },
    '/notifications/devices': {
      post: {
        tags: ['Notifications'],
        summary: 'Register a push device record for the current user',
        description: 'Requires authentication. Stores an encrypted push token for the current user. Push delivery is NOT_CONFIGURED, so registration alone never sends notifications.',
        security: bearerAuth,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['token', 'platform'], properties: { token: { type: 'string', minLength: 16, maxLength: 255 }, platform: { type: 'string', enum: ['ANDROID', 'IOS', 'WEB'] } } } } },
        },
        responses: { '201': ok('Push device stored', '#/components/schemas/NotificationDeviceResponse'), ...orgErrors },
      },
    },
    '/notifications/devices/{id}': {
      delete: {
        tags: ['Notifications'],
        summary: 'Unregister own push device record',
        description: 'Requires authentication and ownership of the device record.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Push device removed', '#/components/schemas/NotificationDeviceResponse'), ...orgErrors },
      },
    },
    '/notifications/read-all': {
      post: {
        tags: ['Notifications'],
        summary: 'Mark all own deliverable notifications read',
        description: 'Requires authentication. Marks own QUEUED, SENT and DELIVERED notifications as READ. FAILED notifications are not marked read.',
        security: bearerAuth,
        responses: { '200': ok('Notifications marked read', '#/components/schemas/UnreadCountResponse'), ...orgErrors },
      },
    },
    '/notifications/{id}': {
      get: {
        tags: ['Notifications'],
        summary: 'Read one own notification',
        description: 'Requires authentication and ownership. Another user notification returns 404.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Notification', '#/components/schemas/NotificationResponse'), ...orgErrors },
      },
    },
    '/notifications/{id}/history': {
      get: {
        tags: ['Notifications'],
        summary: 'Read delivery status and attempt history for one notification',
        description: 'Requires authentication and ownership. Returns delivery state, attempt count, timestamps, push provider status NOT_CONFIGURED and bounded background job attempts.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Notification history', '#/components/schemas/NotificationHistoryResponse'), ...orgErrors },
      },
    },
    '/notifications/{id}/read': {
      post: {
        tags: ['Notifications'],
        summary: 'Mark one own notification read',
        description: 'Requires authentication and ownership. FAILED notifications cannot be marked read (409).',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Notification marked read', '#/components/schemas/NotificationResponse'), ...orgErrors },
      },
    },
    '/notifications/{id}/unread': {
      post: {
        tags: ['Notifications'],
        summary: 'Mark one own notification unread',
        description: 'Requires authentication and ownership. FAILED notifications cannot be marked unread (409).',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Notification marked unread', '#/components/schemas/NotificationResponse'), ...orgErrors },
      },
    },
    '/digital-twin/overview': {
      get: {
        tags: ['DigitalTwin'],
        summary: 'Read authorized Digital Twin baseline and recent simulations',
        description: 'Requires authentication and analytics.read. Resolves the caller authorized facility (staff need an active staff link; admins may name a facility). Returns the LIVE_HISTORICAL 14-day baseline, up to 10 recent saved SIMULATED scenarios, limitations and advisory flags. No operational writes.',
        security: bearerAuth,
        parameters: [
          { name: 'facilityKind', in: 'query', schema: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] } },
          { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } },
        ],
        responses: { '200': ok('Digital Twin overview', '#/components/schemas/DigitalTwinOverviewResponse'), ...orgErrors },
      },
    },
    '/digital-twin/simulations': {
      get: {
        tags: ['DigitalTwin'],
        summary: 'List saved Digital Twin simulations in scope',
        description: 'Requires analytics.read. Strict query supports facilityKind, hospitalId, bloodBankId and limit (1-50, default 20). Newest first; every item is labelled SIMULATED.',
        security: bearerAuth,
        parameters: [
          { name: 'facilityKind', in: 'query', schema: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] } },
          { name: 'hospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'bloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: { '200': ok('Simulation list', '#/components/schemas/DigitalTwinSimulationListResponse'), ...orgErrors },
      },
      post: {
        tags: ['DigitalTwin'],
        summary: 'Run a deterministic Digital Twin simulation',
        description: 'Requires analytics.read. Runs the deterministic dt-deterministic-v1 engine and returns SIMULATED output. Rate limited to 30 per hour per user outside test mode. Saves a DigitalTwinSimulation row and audit row only when save is true (default); returns 201 when saved and 200 when save is false. Never writes inventory, requests, reservations, transfers or notifications.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/RunDigitalTwinSimulationRequest'),
        responses: {
          '200': ok('Simulation result, not saved', '#/components/schemas/RunDigitalTwinSimulationResponse'),
          '201': ok('Simulation result saved', '#/components/schemas/RunDigitalTwinSimulationResponse'),
          ...orgErrors,
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/digital-twin/simulations/compare': {
      post: {
        tags: ['DigitalTwin'],
        summary: 'Compare two to four saved simulations',
        description: 'Requires analytics.read. Body is strict with simulationIds (2-4 UUIDs). At least two distinct IDs are required; IDs must be in the caller authorized scope (otherwise 404). Returns SIMULATED summaries side by side.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/CompareSimulationsRequest'),
        responses: { '200': ok('Compared simulations', '#/components/schemas/CompareSimulationsResponse'), ...orgErrors },
      },
    },
    '/digital-twin/simulations/{id}': {
      get: {
        tags: ['DigitalTwin'],
        summary: 'Read one saved simulation with baseline and simulated state',
        description: 'Requires analytics.read and facility scope for the saved simulation. Returns parameters, baselineState, simulatedState, summary, limitations and advisory flags, all labelled SIMULATED.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Simulation detail', '#/components/schemas/DigitalTwinSimulationDetailResponse'), ...orgErrors },
      },
    },
    '/resource-router/recommendations': {
      get: {
        tags: ['ResourceRouter'],
        summary: 'Read advisory Resource Router recommendations',
        description: 'Requires authentication and transfers.manage. Advisory only (automaticAction NONE, human approval required). Compares VERIFIED blood banks with AVAILABLE matching units. Distance is computed with haversine only when both facilities have valid coordinates; missing coordinates use distanceStatus UNAVAILABLE_MISSING_COORDINATES and district/state fallback reasons. The route performs no transfer, reservation, dispatch or other write.',
        security: bearerAuth,
        parameters: [
          { name: 'targetHospitalId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'targetBloodBankId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'bloodGroup', in: 'query', schema: { type: 'string', enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'] } },
          { name: 'component', in: 'query', schema: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] } },
          { name: 'requiredUnits', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500, default: 4 } },
          { name: 'maxResults', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 20, default: 8 } },
        ],
        responses: { '200': ok('Advisory recommendations', '#/components/schemas/ResourceRouterResponse'), ...orgErrors },
      },
    },
    '/campaigns': {
      get: {
        tags: ['Campaigns'],
        summary: 'List community donation campaigns',
        description: 'Any authenticated user. Strict query supports state, district, status and limit (1-50, default 25). Returns aggregate progress only; confirmedDonations equals staff-set ATTENDED registrations and is not proof of a blood donation. No donor identity is returned.',
        security: bearerAuth,
        parameters: [
          { name: 'state', in: 'query', schema: { type: 'string', minLength: 1, maxLength: 80 } },
          { name: 'district', in: 'query', schema: { type: 'string', minLength: 1, maxLength: 80 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'] } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 25 } },
        ],
        responses: { '200': ok('Campaign list', '#/components/schemas/CampaignListResponse'), ...orgErrors },
      },
      post: {
        tags: ['Campaigns'],
        summary: 'Create a community campaign',
        description: 'Requires donations.manage. Creates status PLANNED. Non-admin organizers are limited to active linked facilities (blood bank first, then hospital, when omitted); admins may name any existing organizer or none. Rate limited to 10 per hour per user outside test mode. Audit action campaign.created. No DonationRecord is written.',
        security: bearerAuth,
        requestBody: requestBody('#/components/schemas/CreateCampaignRequest'),
        responses: {
          '201': ok('Campaign created', '#/components/schemas/CreateCampaignResponse'),
          ...orgErrors,
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/campaigns/{id}': {
      get: {
        tags: ['Campaigns'],
        summary: 'Read campaign detail, own registration and manager history',
        description: 'Any authenticated user. Returns campaign and aggregate progress. Manager-only fields are anonymous registrations (volunteer label, blood group, status and consent metadata only) and latest 25 campaign audit entries. myRegistration shows only the caller own registration.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Campaign detail', '#/components/schemas/CampaignDetailResponse'), ...orgErrors },
      },
    },
    '/campaigns/{id}/status': {
      patch: {
        tags: ['Campaigns'],
        summary: 'Change campaign status',
        description: 'Requires donations.manage and campaign management rights (platform admin, or active organizer staff link with donations.manage). Allowed transitions: PLANNED to ACTIVE/CANCELLED; ACTIVE to COMPLETED/CANCELLED. Other transitions return 409. Audit action campaign.status_updated.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/UpdateCampaignStatusRequest'),
        responses: { '200': ok('Campaign status updated', '#/components/schemas/CampaignStatusResponse'), ...orgErrors },
      },
    },
    '/campaigns/{id}/register': {
      post: {
        tags: ['Campaigns'],
        summary: 'Register or re-register as a campaign volunteer',
        description: 'Any authenticated user with a donor profile. Strict body requires consentGranted true; records consentVersion (default campaign-participation-v1), consentGrantedAt and optional notes. Campaign must be PLANNED or ACTIVE. Creates or updates the unique campaign/donor registration with fresh consent. Audit action campaign.registration.created. Registration is not a blood donation.',
        security: bearerAuth,
        parameters: [pathId],
        requestBody: requestBody('#/components/schemas/CampaignRegistrationRequest'),
        responses: { '201': ok('Campaign registration', '#/components/schemas/CampaignRegistrationResponse'), ...orgErrors },
      },
      delete: {
        tags: ['Campaigns'],
        summary: 'Withdraw own campaign registration',
        description: 'Any authenticated user with a donor profile and existing registration. Sets status CANCELLED and cancelledAt. Audit action campaign.registration.withdrawn.',
        security: bearerAuth,
        parameters: [pathId],
        responses: { '200': ok('Registration withdrawn', '#/components/schemas/CampaignWithdrawalResponse'), ...orgErrors },
      },
    },
    '/campaigns/{id}/registrations/{registrationId}': {
      patch: {
        tags: ['Campaigns'],
        summary: 'Update a volunteer registration attendance state',
        description: 'Requires donations.manage and organizer management rights. Sets status ATTENDED, CANCELLED or NO_SHOW with optional notes. Cannot confirm ATTENDED on a CANCELLED campaign (409). Audit action campaign.registration.status_updated. ATTENDED is an attendance confirmation only; it is not proof of a blood donation and creates no DonationRecord.',
        security: bearerAuth,
        parameters: [pathId, { name: 'registrationId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: requestBody('#/components/schemas/UpdateCampaignRegistrationRequest'),
        responses: { '200': ok('Registration status updated', '#/components/schemas/CampaignRegistrationStatusResponse'), ...orgErrors },
      },
    },
    '/command-center/summary': {
      get: {
        tags: ['CommandCenter'],
        summary: 'Read aggregate-only Healthcare Command Center summary',
        description: 'Requires analytics.read. Scope is PLATFORM for admins or AUTHORIZED_FACILITIES for active staff links. Returns aggregate facility, inventory, SOS, transfer, campaign, predictive status, TrustGuard and realtime blocks with no patient or donor personal details. TrustGuard summary requires flags.review; otherwise it is restricted with no counts. Campaign confirmedDonations counts only staff-set ATTENDED registrations. Read-only: no automatic action.',
        security: bearerAuth,
        parameters: [
          { name: 'horizonDays', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } },
        ],
        responses: { '200': ok('Command Center summary', '#/components/schemas/CommandCenterSummaryResponse'), ...orgErrors },
      },
    },
    '/admin/jobs': {
      get: {
        tags: ['Admin'],
        summary: 'List recent background jobs',
        description: 'Requires users.manage. Read-only view of the latest 50 background jobs (notification delivery, SOS expiry, inventory expiry checks, operational alerts) with status, attempts and last error for operations.',
        security: bearerAuth,
        responses: { '200': ok('Background jobs', '#/components/schemas/BackgroundJobListResponse'), ...orgErrors },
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
      OrgRegisterHospitalRequest: {
        type: 'object',
        required: ['name', 'registrationNumber', 'phone', 'state', 'district', 'city'],
        properties: {
          name: { type: 'string' }, registrationNumber: { type: 'string' },
          type: { type: 'string', enum: ['HOSPITAL', 'CLINIC', 'NURSING_HOME', 'MEDICAL_COLLEGE', 'TRAUMA_CENTRE', 'BLOOD_BANK'], default: 'HOSPITAL' },
          phone: { type: 'string', description: 'International format, e.g. +919876543210' }, email: { type: 'string', format: 'email' },
          state: { type: 'string' }, district: { type: 'string' }, city: { type: 'string' }, area: { type: 'string' },
          address: { type: 'string', description: 'Stored encrypted (AES-256-GCM)' }, latitude: { type: 'number' }, longitude: { type: 'number' }, documentType: { type: 'string' },
        },
      },
      OrgRegisterBloodBankRequest: {
        type: 'object',
        required: ['name', 'licenseNumber', 'phone', 'state', 'district', 'city'],
        properties: {
          name: { type: 'string' }, licenseNumber: { type: 'string' }, hospitalId: { type: 'string', format: 'uuid' },
          phone: { type: 'string' }, email: { type: 'string', format: 'email' },
          state: { type: 'string' }, district: { type: 'string' }, city: { type: 'string' }, area: { type: 'string' }, address: { type: 'string' },
          latitude: { type: 'number' }, longitude: { type: 'number' }, documentType: { type: 'string' },
        },
      },
      OrgUpdateFacilityRequest: {
        type: 'object',
        properties: {
          name: { type: 'string' }, type: { type: 'string' }, hospitalId: { type: ['string', 'null'], format: 'uuid' },
          phone: { type: 'string' }, email: { type: 'string', format: 'email' },
          state: { type: 'string' }, district: { type: 'string' }, city: { type: 'string' }, area: { type: 'string' }, address: { type: 'string' },
          latitude: { type: 'number' }, longitude: { type: 'number' },
        },
      },
      VerifyFacilityRequest: {
        type: 'object',
        required: ['decision'],
        properties: { decision: { type: 'string', enum: ['VERIFIED', 'REJECTED', 'EXPIRED'] }, notes: { type: 'string', description: 'Required when decision is REJECTED' } },
      },
      LinkOrgStaffRequest: {
        type: 'object',
        required: ['userId'],
        properties: { userId: { type: 'string', format: 'uuid' }, staffRole: { type: 'string', default: 'COORDINATOR', description: 'ADMIN grants the organisation admin role' } },
      },
      UpdateOrgStaffRequest: {
        type: 'object',
        properties: { staffRole: { type: 'string' }, isActive: { type: 'boolean' } },
      },
      BloodBankProfile: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, licenseNumber: { type: 'string' }, hospitalId: { type: ['string', 'null'], format: 'uuid' },
          phone: { type: 'string' }, email: { type: ['string', 'null'], format: 'email' }, state: { type: 'string' }, district: { type: 'string' }, city: { type: 'string' },
          area: { type: ['string', 'null'] }, address: { type: ['string', 'null'], description: 'Owner view only; encrypted at rest' },
          verificationStatus: { type: 'string', enum: ['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED'] },
        },
      },
      BloodBankResponse: { type: 'object', required: ['bloodBank'], properties: { bloodBank: { $ref: '#/components/schemas/BloodBankProfile' } } },
      BloodBankListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/BloodBankProfile' } }, nextCursor: { type: ['string', 'null'] } } },
      HospitalProfileResponse: {
        type: 'object', required: ['hospital', 'view'],
        properties: { hospital: { type: 'object' }, view: { type: 'string', enum: ['owner', 'public'] } },
      },
      StaffListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object' } } } },
      OrgStaffLinkResponse: { type: 'object', required: ['staff'], properties: { staff: { type: 'object' } } },
      InventoryUnit: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' }, unitCode: { type: 'string' }, bloodBankId: { type: 'string', format: 'uuid' },
          component: { $ref: '#/components/schemas/ComponentCode' }, componentName: { type: 'string' }, bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
          collectionDate: { type: 'string', format: 'date' }, expiryDate: { type: 'string', format: 'date' },
          status: { type: 'string', enum: ['AVAILABLE', 'RESERVED', 'QUARANTINED', 'EXPIRED', 'ISSUED', 'IN_TRANSIT', 'TRANSFERRED', 'DISCARDED'] },
          screeningStatus: { type: 'string', enum: ['PENDING', 'PASSED', 'FAILED', 'NOT_REQUIRED'] },
          storageLocation: { type: ['string', 'null'] }, isExpired: { type: 'boolean' }, daysToExpiry: { type: 'integer' },
          activeReservationId: { type: ['string', 'null'], format: 'uuid' },
        },
      },
      InventoryUnitResponse: { type: 'object', required: ['unit'], properties: { unit: { $ref: '#/components/schemas/InventoryUnit' } } },
      InventoryUnitListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/InventoryUnit' } }, nextCursor: { type: ['string', 'null'] } } },
      AddInventoryUnitRequest: {
        type: 'object',
        required: ['component', 'bloodGroup', 'collectionDate'],
        properties: {
          unitCode: { type: 'string', description: 'Optional 4-40 letters, digits, _ or -' }, component: { $ref: '#/components/schemas/ComponentCode' }, bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
          collectionDate: { type: 'string', format: 'date' }, expiryDate: { type: 'string', format: 'date', description: 'Defaults to collection date + component shelf life' },
          screeningStatus: { type: 'string', enum: ['PENDING', 'PASSED', 'FAILED', 'NOT_REQUIRED'], default: 'PENDING' },
          storageLocation: { type: 'string' }, note: { type: 'string' },
        },
      },
      InventoryScreeningRequest: { type: 'object', required: ['screeningStatus'], properties: { screeningStatus: { type: 'string', enum: ['PASSED', 'FAILED', 'NOT_REQUIRED'] }, note: { type: 'string' } } },
      InventoryReasonRequest: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', minLength: 2, maxLength: 300 } } },
      InventoryAdjustRequest: { type: 'object', required: ['reason'], properties: { expiryDate: { type: 'string', format: 'date' }, storageLocation: { type: 'string' }, reason: { type: 'string', minLength: 2, maxLength: 300 } } },
      InventoryReserveRequest: { type: 'object', properties: { requestId: { type: 'string', format: 'uuid' }, expiresAt: { type: 'string', format: 'date-time', description: 'Default 24h, maximum 7 days' }, notes: { type: 'string' } } },
      Reservation: {
        type: 'object',
        properties: { id: { type: 'string', format: 'uuid' }, inventoryUnitId: { type: 'string', format: 'uuid' }, unitCode: { type: 'string' }, component: { $ref: '#/components/schemas/ComponentCode' }, bloodGroup: { $ref: '#/components/schemas/BloodGroup' }, status: { type: 'string', enum: ['ACTIVE', 'FULFILLED', 'RELEASED', 'CANCELLED', 'EXPIRED'] }, expiresAt: { type: 'string', format: 'date-time' }, requestId: { type: ['string', 'null'], format: 'uuid' } },
      },
      ReservationResponse: { type: 'object', required: ['reservation'], properties: { reservation: { $ref: '#/components/schemas/Reservation' } } },
      ReservationListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Reservation' } } } },
      InventoryAlertsResponse: {
        type: 'object',
        properties: {
          lowStock: { type: 'array', items: { type: 'object', properties: { component: { type: 'string' }, availableUnits: { type: 'integer' }, threshold: { type: 'integer' }, shortfall: { type: 'integer' } } } },
          nearExpiry: { type: 'array', items: { type: 'object', properties: { unitId: { type: 'string', format: 'uuid' }, unitCode: { type: 'string' }, component: { type: 'string' }, bloodGroup: { type: 'string' }, expiryDate: { type: 'string', format: 'date' }, daysLeft: { type: 'integer' } } } },
          thresholds: { type: 'object', additionalProperties: { type: 'integer' } }, withinDays: { type: 'integer' },
        },
      },
      ExpirySweepResponse: { type: 'object', required: ['expiredUnits', 'expiredReservations'], properties: { expiredUnits: { type: 'integer' }, expiredReservations: { type: 'integer' }, expiredUnitCodes: { type: 'array', items: { type: 'string' } } } },
      CreateTransferRequest: {
        type: 'object',
        required: ['fromBloodBankId', 'unitIds'],
        properties: {
          fromBloodBankId: { type: 'string', format: 'uuid' }, toHospitalId: { type: 'string', format: 'uuid', description: 'Exactly one of toHospitalId or toBloodBankId' },
          toBloodBankId: { type: 'string', format: 'uuid' }, unitIds: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', format: 'uuid' } }, note: { type: 'string' },
        },
      },
      TransferRejectRequest: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', minLength: 2, maxLength: 300 } } },
      TransferDispatchRequest: { type: 'object', properties: { note: { type: 'string' } } },
      TransferCancelRequest: { type: 'object', properties: { reason: { type: 'string' } } },
      Transfer: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' }, code: { type: 'string' }, status: { type: 'string', enum: ['REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED'] },
          fromBloodBank: { type: 'object' }, toHospital: { type: ['object', 'null'] }, toBloodBank: { type: ['object', 'null'] },
          requestedBy: { type: 'object' }, rejectedReason: { type: ['string', 'null'] }, dispatchNote: { type: ['string', 'null'] },
          dispatchedAt: { type: ['string', 'null'], format: 'date-time' }, receivedAt: { type: ['string', 'null'], format: 'date-time' }, createdAt: { type: 'string', format: 'date-time' },
          items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, unitCode: { type: 'string' }, component: { type: 'string' }, bloodGroup: { type: 'string' }, expiryDate: { type: 'string', format: 'date' }, unitStatus: { type: 'string' }, receivedAt: { type: ['string', 'null'], format: 'date-time' } } } },
        },
      },
      TransferResponse: { type: 'object', required: ['transfer'], properties: { transfer: { $ref: '#/components/schemas/Transfer' } } },
      TransferListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Transfer' } }, nextCursor: { type: ['string', 'null'] } } },
      TransferHistoryResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object', properties: { action: { type: 'string' }, actorId: { type: ['string', 'null'] }, actorRole: { type: ['string', 'null'] }, createdAt: { type: 'string', format: 'date-time' }, metadata: {} } } } } },
      DonorConsent: {
        type: 'object',
        required: ['type', 'granted', 'version', 'grantedAt', 'revokedAt'],
        properties: {
          type: { type: 'string', enum: ['DATA_PROCESSING', 'LOCATION_SHARING', 'NOTIFICATIONS', 'EMERGENCY_CONTACT'] },
          granted: { type: 'boolean' },
          version: { type: ['string', 'null'] },
          grantedAt: { type: ['string', 'null'], format: 'date-time' },
          revokedAt: { type: ['string', 'null'], format: 'date-time' },
        },
      },
      DonorProfile: {
        type: 'object',
        required: ['id', 'fullName', 'bloodGroup', 'availability', 'verificationStatus', 'searchRadiusKm', 'matchingReady', 'consents'],
        properties: {
          id: { type: 'string', format: 'uuid' }, fullName: { type: 'string' }, bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
          availability: { type: 'string', enum: ['AVAILABLE', 'UNAVAILABLE', 'DO_NOT_DISTURB'] },
          verificationStatus: { type: 'string' }, searchRadiusKm: { type: 'number' },
          state: { type: ['string', 'null'] }, district: { type: ['string', 'null'] }, tehsil: { type: ['string', 'null'] }, approxArea: { type: ['string', 'null'] },
          lastDonationDate: { type: ['string', 'null'], format: 'date' },
          notifyEmail: { type: 'boolean' }, notifyPush: { type: 'boolean' }, notifySms: { type: 'boolean' },
          matchingReady: { type: 'boolean', description: 'True only when AVAILABLE, VERIFIED and both matching consents are granted.' },
          consents: { type: 'array', items: { $ref: '#/components/schemas/DonorConsent' } },
          createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      DonorResponse: { type: 'object', required: ['donor'], properties: { donor: { $ref: '#/components/schemas/DonorProfile' } } },
      DonorAvailabilityRequest: { type: 'object', required: ['availability'], properties: { availability: { type: 'string', enum: ['AVAILABLE', 'UNAVAILABLE', 'DO_NOT_DISTURB'] } } },
      DonorConsentUpdateRequest: {
        type: 'object', required: ['type', 'granted'],
        properties: { type: { type: 'string', enum: ['DATA_PROCESSING', 'LOCATION_SHARING', 'NOTIFICATIONS', 'EMERGENCY_CONTACT'] }, granted: { type: 'boolean' }, version: { type: 'string', minLength: 1, maxLength: 20, description: 'Defaults to the current consent version.' } },
      },
      DonorConsentListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/DonorConsent' } } } },
      DonorConsentUpdateResponse: { type: 'object', required: ['consent', 'donor'], properties: { consent: { $ref: '#/components/schemas/DonorConsent' }, donor: { $ref: '#/components/schemas/DonorProfile' } } },
      DonorDonation: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' }, status: { type: 'string' }, bloodGroup: { $ref: '#/components/schemas/BloodGroup' }, units: { type: 'integer' },
          scheduledAt: { type: ['string', 'null'], format: 'date-time' }, donatedAt: { type: ['string', 'null'], format: 'date-time' },
          deferralReason: { type: ['string', 'null'] }, certificateCode: { type: ['string', 'null'] }, createdAt: { type: 'string', format: 'date-time' },
          bloodBank: { type: ['object', 'null'], properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' } } },
          hospital: { type: ['object', 'null'], properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' } } },
          component: { type: ['object', 'null'], properties: { code: { type: 'string' }, name: { type: 'string' } } },
        },
      },
      DonorDonationListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/DonorDonation' } } } },
      DonorCard: {
        type: 'object',
        required: ['cardId', 'fullName', 'bloodGroup', 'availability', 'verificationStatus', 'memberSince', 'completedDonations', 'totalUnits', 'matchingReady', 'note'],
        properties: {
          cardId: { type: 'string' }, fullName: { type: 'string' }, bloodGroup: { $ref: '#/components/schemas/BloodGroup' },
          availability: { type: 'string', enum: ['AVAILABLE', 'UNAVAILABLE', 'DO_NOT_DISTURB'] }, verificationStatus: { type: 'string' },
          state: { type: ['string', 'null'] }, district: { type: ['string', 'null'] }, approxArea: { type: ['string', 'null'] },
          memberSince: { type: 'string', format: 'date' }, lastDonationDate: { type: ['string', 'null'], format: 'date' },
          completedDonations: { type: 'integer' }, totalUnits: { type: 'integer' }, matchingReady: { type: 'boolean' },
          note: { type: 'string', description: 'Coordination card only. Not a government ID and not proof of eligibility.' },
        },
      },
      DonorCardResponse: { type: 'object', required: ['card', 'donor'], properties: { card: { $ref: '#/components/schemas/DonorCard' }, donor: { $ref: '#/components/schemas/DonorProfile' } } },
      AssistantProviderStatus: {
        type: 'object',
        required: ['status', 'configured', 'provider', 'model', 'message'],
        properties: {
          status: { type: 'string', enum: ['NOT_CONFIGURED', 'CONFIGURED', 'DEGRADED'] },
          configured: { type: 'boolean' },
          provider: { type: 'string' },
          model: { type: ['string', 'null'] },
          message: { type: 'string' },
        },
      },
      AssistantAgent: {
        type: 'object',
        required: ['id', 'code', 'name', 'description', 'available'],
        properties: {
          id: { type: 'string', enum: ['general', 'emergency', 'hospital', 'blood_bank', 'donor', 'network', 'admin'] },
          code: { type: 'string', enum: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] },
          name: { type: 'string' },
          description: { type: 'string' },
          available: { type: 'boolean', description: 'True when the signed-in role has permission for this agent data tools.' },
        },
      },
      AssistantVoiceProviderStatus: {
        type: 'object',
        required: ['type', 'status', 'configured', 'provider', 'runsOn', 'languages', 'message'],
        properties: {
          type: { type: 'string', enum: ['stt', 'tts'] },
          status: { type: 'string', enum: ['CONFIGURED', 'NOT_CONFIGURED'] },
          configured: { type: 'boolean' },
          provider: { type: 'string' },
          runsOn: { type: 'string', enum: ['server', 'platform'] },
          languages: { type: 'array', items: { type: 'string', enum: ['en', 'hi', 'mr'] } },
          message: { type: 'string' },
        },
      },
      AssistantVoiceSummary: {
        type: 'object',
        required: ['mode', 'providers', 'languages', 'locales', 'limits', 'privacyNotice', 'message'],
        properties: {
          mode: { type: 'string', enum: ['platform'] },
          providers: {
            type: 'object',
            required: ['stt', 'tts'],
            properties: {
              stt: { $ref: '#/components/schemas/AssistantVoiceProviderStatus' },
              tts: { $ref: '#/components/schemas/AssistantVoiceProviderStatus' },
            },
          },
          languages: { type: 'array', items: { type: 'string', enum: ['en', 'hi', 'mr'] } },
          locales: { type: 'object', additionalProperties: { type: 'string' } },
          limits: {
            type: 'object',
            required: ['maxRecordingMs', 'maxTranscriptChars', 'maxSpeechChars'],
            properties: { maxRecordingMs: { type: 'integer' }, maxTranscriptChars: { type: 'integer' }, maxSpeechChars: { type: 'integer' } },
          },
          privacyNotice: { type: 'string' },
          message: { type: 'string' },
        },
      },
      AssistantVoiceStatusResponse: { type: 'object', required: ['voice'], properties: { voice: { $ref: '#/components/schemas/AssistantVoiceSummary' } } },
      AssistantStatus: {
        type: 'object',
        required: ['name', 'tagline', 'provider', 'agents', 'suggestedPrompts', 'languages', 'voice', 'capabilities'],
        properties: {
          name: { type: 'string' },
          tagline: { type: 'string' },
          provider: { $ref: '#/components/schemas/AssistantProviderStatus' },
          agents: { type: 'array', items: { $ref: '#/components/schemas/AssistantAgent' } },
          suggestedPrompts: { type: 'array', items: { type: 'string' } },
          languages: { type: 'array', items: { type: 'string', enum: ['en', 'hi', 'mr'] } },
          voice: { $ref: '#/components/schemas/AssistantVoiceSummary' },
          capabilities: {
            type: 'object',
            properties: {
              text: { type: 'boolean' }, conversationHistory: { type: 'boolean' }, writeActions: { type: 'boolean' }, voice: { type: 'boolean' }, providerIndependent: { type: 'boolean' },
            },
          },
        },
      },
      AssistantStatusResponse: { type: 'object', required: ['assistant'], properties: { assistant: { $ref: '#/components/schemas/AssistantStatus' } } },
      AssistantConversation: {
        type: 'object',
        required: ['id', 'title', 'language', 'workspace', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', format: 'uuid' }, title: { type: 'string' }, language: { type: 'string' }, workspace: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' },
          lastMessage: { type: ['string', 'null'] }, messageCount: { type: 'integer' },
        },
      },
      AssistantCreateConversationRequest: {
        type: 'object', additionalProperties: false,
        properties: { title: { type: 'string', minLength: 1, maxLength: 120 }, language: { type: 'string', enum: ['en', 'hi', 'mr'] }, workspace: { type: 'string', minLength: 1, maxLength: 40 } },
      },
      AssistantConversationResponse: { type: 'object', required: ['conversation'], properties: { conversation: { $ref: '#/components/schemas/AssistantConversation' } } },
      AssistantConversationListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/AssistantConversation' } } } },
      AssistantToolSummary: {
        type: 'object', required: ['tool', 'ok', 'durationMs'],
        properties: { tool: { type: 'string' }, ok: { type: 'boolean' }, durationMs: { type: 'integer' }, errorCode: { type: 'string' } },
      },
      AssistantDataSource: {
        type: 'object', required: ['tool', 'source', 'asOf', 'ok'],
        properties: { tool: { type: 'string' }, source: { type: 'string' }, asOf: { type: 'string', format: 'date-time' }, ok: { type: 'boolean' } },
      },
      AssistantSuggestedAction: {
        type: 'object', required: ['label', 'target'],
        properties: { label: { type: 'string' }, target: { type: 'string', description: 'Client navigation target; never a write action.' }, description: { type: 'string' } },
      },
      AssistantMessage: {
        type: 'object',
        required: ['id', 'conversationId', 'role', 'content', 'language', 'synthetic', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' }, conversationId: { type: 'string', format: 'uuid' }, role: { type: 'string', enum: ['USER', 'ASSISTANT', 'SYSTEM'] },
          content: { type: 'string' }, language: { type: 'string' },
          agent: { type: ['string', 'null'] }, providerStatus: { type: ['string', 'null'] }, generatedBy: { type: ['string', 'null'], enum: ['LLM', 'DETERMINISTIC', null] },
          modelVersion: { type: ['string', 'null'] }, toolSummary: { type: ['array', 'null'], items: { $ref: '#/components/schemas/AssistantToolSummary' } },
          dataSources: { type: ['array', 'null'], items: { $ref: '#/components/schemas/AssistantDataSource' } },
          suggestedActions: { type: ['array', 'null'], items: { $ref: '#/components/schemas/AssistantSuggestedAction' } },
          synthetic: { type: 'boolean' }, createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AssistantTraceStep: {
        type: 'object', required: ['step', 'outcome'],
        properties: { step: { type: 'string', enum: ['safety', 'routing', 'planning', 'tool', 'composition', 'validation'] }, outcome: { type: 'string' }, agent: { type: 'string' }, tool: { type: 'string' }, durationMs: { type: 'integer' } },
      },
      AssistantConversationDetailResponse: {
        type: 'object', required: ['conversation', 'messages'],
        properties: { conversation: { $ref: '#/components/schemas/AssistantConversation' }, messages: { type: 'array', items: { $ref: '#/components/schemas/AssistantMessage' } } },
      },
      AssistantSendMessageRequest: {
        type: 'object', required: ['message'], additionalProperties: false,
        properties: { message: { type: 'string', minLength: 1, maxLength: 2000 }, language: { type: 'string', enum: ['en', 'hi', 'mr'] } },
      },
      AssistantSendMessageResponse: {
        type: 'object', required: ['conversation', 'userMessage', 'assistantMessage', 'trace'],
        properties: {
          conversation: { $ref: '#/components/schemas/AssistantConversation' },
          userMessage: { $ref: '#/components/schemas/AssistantMessage' },
          assistantMessage: { $ref: '#/components/schemas/AssistantMessage' },
          trace: { type: 'array', items: { $ref: '#/components/schemas/AssistantTraceStep' } },
        },
      },
      AssistantDeleteResponse: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['deleted'] } } },
      TrustGuardFlag: {
        type: 'object',
        required: ['id', 'rule', 'ruleTitle', 'category', 'severity', 'score', 'status', 'reasons', 'advisoryOnly', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' }, rule: { type: 'string' }, ruleTitle: { type: 'string' }, category: { type: 'string' }, categoryLabel: { type: 'string' },
          severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] }, score: { type: 'number', minimum: 0, maximum: 1 },
          status: { type: 'string', enum: ['OPEN', 'UNDER_REVIEW', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED', 'ESCALATED'] },
          userId: { type: ['string', 'null'] }, requestId: { type: ['string', 'null'] }, facilityId: { type: ['string', 'null'] },
          reasons: { type: 'array', items: { type: 'string' } }, evidence: { type: 'object', additionalProperties: true },
          recommendedAction: { type: 'string', enum: ['MONITOR_ONLY', 'REVIEW_RECOMMENDED', 'PRIORITY_HUMAN_REVIEW'] },
          advisoryOnly: { type: 'boolean', const: true }, ruleVersion: { type: ['string', 'null'] },
          reviewedById: { type: ['string', 'null'] }, reviewNotes: { type: ['string', 'null'] }, reviewedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      TrustGuardFlagListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/TrustGuardFlag' } }, nextCursor: { type: ['string', 'null'] } } },
      TrustGuardHistoryEntry: {
        type: 'object',
        properties: { id: { type: 'string' }, action: { type: 'string' }, actorId: { type: ['string', 'null'] }, actorRole: { type: ['string', 'null'] }, createdAt: { type: 'string', format: 'date-time' }, decision: { type: ['string', 'null'] }, previousStatus: { type: ['string', 'null'] }, newStatus: { type: ['string', 'null'] }, falsePositive: { type: 'boolean' }, reviewNotes: { type: ['string', 'null'] } },
      },
      TrustGuardFlagDetailResponse: {
        type: 'object',
        required: ['flag', 'subject', 'history'],
        properties: {
          flag: { $ref: '#/components/schemas/TrustGuardFlag' },
          subject: { type: 'object', properties: { user: { type: ['object', 'null'], properties: { id: { type: 'string' }, status: { type: 'string' }, createdAt: { type: ['string', 'null'] } } }, request: { type: ['object', 'null'], properties: { id: { type: 'string' }, code: { type: 'string' }, type: { type: 'string' }, status: { type: 'string' }, priority: { type: 'string' }, createdAt: { type: ['string', 'null'] } } } } },
          history: { type: 'array', items: { $ref: '#/components/schemas/TrustGuardHistoryEntry' } },
        },
      },
      TrustGuardReviewRequest: { type: 'object', additionalProperties: false, required: ['decision', 'notes'], properties: { decision: { type: 'string', enum: ['START_REVIEW', 'ESCALATE', 'CONFIRM', 'CLEAR_FALSE_POSITIVE', 'REOPEN'] }, notes: { type: 'string', minLength: 3, maxLength: 600 } } },
      TrustGuardReviewResponse: { type: 'object', required: ['flag', 'audit'], properties: { flag: { $ref: '#/components/schemas/TrustGuardFlag' }, audit: { type: 'object', properties: { id: { type: 'string' }, action: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } } } },
      TrustGuardScanResponse: {
        type: 'object',
        required: ['scan'],
        properties: { scan: { type: 'object', properties: { scanId: { type: 'string' }, startedAt: { type: 'string', format: 'date-time' }, completedAt: { type: 'string', format: 'date-time' }, rulesEvaluated: { type: 'integer' }, findings: { type: 'integer' }, created: { type: 'integer' }, duplicatesSkipped: { type: 'integer' }, flags: { type: 'array', items: { $ref: '#/components/schemas/TrustGuardFlag' } }, note: { type: 'string' } } } },
      },
      TrustGuardOverviewResponse: { type: 'object', required: ['overview'], properties: { overview: { type: 'object', additionalProperties: true } } },
      TrustGuardRulesResponse: { type: 'object', required: ['rules'], properties: { rules: { type: 'array', items: { type: 'object', additionalProperties: true } } } },
      TrustGuardRiskResponse: { type: 'object', required: ['risk'], properties: { risk: { type: 'object', additionalProperties: true } } },
      AnalyticsForecast: {
        type: 'object',
        required: ['forecastType', 'horizonDays', 'generatedAt', 'modelVersion', 'algorithm', 'validationStatus', 'advisoryOnly', 'automaticAction', 'sufficient', 'dataStatus'],
        properties: {
          forecastType: { type: 'string', enum: ['BLOOD_DEMAND', 'INVENTORY_DEPLETION', 'HOSPITAL_DEMAND', 'EMERGENCY_DEMAND', 'DONOR_AVAILABILITY'] },
          facility: { type: 'object', additionalProperties: true },
          facilityId: { type: ['string', 'null'] },
          facilityName: { type: ['string', 'null'] },
          scope: {},
          horizonDays: { type: 'integer', minimum: 1, maximum: 30 },
          generatedAt: { type: 'string', format: 'date-time' },
          modelVersion: { type: 'string', example: 'pulse-forecast-v1' },
          algorithm: { type: 'string', example: 'damped-recent-moving-average-v1' },
          validationStatus: { type: 'string', const: 'UNVALIDATED' },
          advisoryOnly: { type: 'boolean', const: true },
          automaticAction: { type: 'string', const: 'NONE' },
          humanApprovalRequired: { type: 'boolean', const: true },
          sufficient: { type: 'boolean' },
          dataStatus: { type: 'string', enum: ['SUFFICIENT', 'INSUFFICIENT_DATA', 'MISSING_INVENTORY_DATA'] },
          confidence: { type: ['number', 'null'] },
          confidenceLevel: { type: 'string', enum: ['NONE', 'LOW', 'MODERATE', 'HIGH'] },
          predictedUnits: { type: ['number', 'null'] },
          shortageRisk: { type: ['number', 'null'] },
          urgency: { type: ['string', 'null'] },
          summary: { type: 'object', additionalProperties: true },
          items: { type: 'array', items: { type: 'object', additionalProperties: true } },
          history: { type: 'array', items: { type: 'object', properties: { date: { type: 'string' }, value: { type: 'number' } } } },
          forecast: { type: 'array', items: { type: 'object', properties: { date: { type: 'string' }, value: { type: 'number' } } } },
          signals: { type: 'array', items: { type: 'string' } },
          limitations: { type: 'array', items: { type: 'string' } },
          recommendations: { type: 'array', items: { type: 'string' } },
          stale: { type: 'boolean' },
          staleWarning: { type: ['string', 'null'] },
        },
        additionalProperties: true,
      },
      AnalyticsOverviewResponse: { type: 'object', required: ['overview'], properties: { overview: { $ref: '#/components/schemas/AnalyticsForecast' } } },
      AnalyticsForecastResponse: { type: 'object', required: ['forecast'], properties: { forecast: { $ref: '#/components/schemas/AnalyticsForecast' } } },
      AnalyticsForecastDetailResponse: {
        type: 'object',
        required: ['forecast', 'explanation'],
        properties: {
          forecast: { $ref: '#/components/schemas/AnalyticsForecast' },
          explanation: { type: 'object', required: ['summary', 'signals', 'limitations', 'validationStatus'], properties: { summary: { type: 'string' }, signals: { type: 'array', items: { type: 'string' } }, limitations: { type: 'array', items: { type: 'string' } }, metric: { type: 'string' }, confidenceLevel: { type: 'string' }, validationStatus: { type: 'string', const: 'UNVALIDATED' } } },
        },
      },
      AnalyticsHistoryResponse: { type: 'object', required: ['history'], properties: { history: { type: 'object', required: ['items', 'count', 'skippedInvalidCount', 'staleCount'], properties: { generatedAt: { type: 'string', format: 'date-time' }, items: { type: 'array', items: { $ref: '#/components/schemas/AnalyticsForecast' } }, count: { type: 'integer' }, limit: { type: 'integer' }, skippedInvalidCount: { type: 'integer' }, staleCount: { type: 'integer' }, validationStatus: { type: 'string', const: 'UNVALIDATED' }, advisoryOnly: { type: 'boolean', const: true } }, additionalProperties: true } } },
      AnalyticsSnapshotRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['forecastType'],
        properties: {
          forecastType: { type: 'string', enum: ['BLOOD_DEMAND', 'INVENTORY_DEPLETION', 'HOSPITAL_DEMAND', 'EMERGENCY_DEMAND', 'DONOR_AVAILABILITY'] },
          horizonDays: { type: 'integer', minimum: 1, maximum: 30, default: 7 },
          component: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] },
          bloodGroup: { type: 'string', enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'] },
          hospitalId: { type: 'string', format: 'uuid' },
          bloodBankId: { type: 'string', format: 'uuid' },
        },
      },
      DocumentsStatusResponse: {
        type: 'object',
        required: ['status'],
        properties: {
          status: {
            type: 'object',
            required: ['ocr', 'summary', 'storage', 'maxUploadBytes', 'retentionDays', 'shareMaxDays', 'allowedMimeTypes', 'documentTypes', 'limitations'],
            properties: {
              ocr: { type: 'object', properties: { status: { type: 'string', enum: ['CONFIGURED', 'NOT_CONFIGURED'] }, configured: { type: 'boolean' }, provider: { type: 'string' }, message: { type: 'string' } } },
              summary: { type: 'object', properties: { status: { type: 'string' }, provider: { type: 'string' }, message: { type: 'string' }, version: { type: 'string' } } },
              storage: { type: 'object', properties: { provider: { type: 'string' }, encryptedAtRest: { type: 'boolean' }, publicUrls: { type: 'boolean', const: false }, message: { type: 'string' } } },
              classifier: { type: 'object', additionalProperties: true },
              structuredExtraction: { type: 'object', additionalProperties: true },
              consent: { type: 'object', additionalProperties: true },
              allowedMimeTypes: { type: 'array', items: { type: 'string' } },
              documentTypes: { type: 'array', items: { type: 'string' } },
              maxUploadBytes: { type: 'integer' },
              retentionDays: { type: 'integer' },
              shareMaxDays: { type: 'integer' },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
      Document: {
        type: 'object',
        required: ['id', 'ownerId', 'type', 'title', 'status', 'version', 'mimeType', 'sizeBytes', 'checksumSha256', 'encryptedAtRest', 'classification', 'retentionUntil', 'attemptCount', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          ownerId: { type: 'string', format: 'uuid' },
          patientId: { type: ['string', 'null'] },
          facility: { type: ['object', 'null'], additionalProperties: true },
          type: { type: 'string', enum: ['LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER'] },
          title: { type: 'string' },
          description: { type: ['string', 'null'] },
          status: { type: 'string', enum: ['UPLOADED', 'PROCESSING', 'PROCESSED', 'PROCESSED_NO_OCR', 'FAILED', 'QUARANTINED', 'DELETED'] },
          version: { type: 'integer' },
          mimeType: { type: 'string', enum: ['application/pdf', 'image/png', 'image/jpeg'] },
          sizeBytes: { type: 'integer' },
          checksumSha256: { type: 'string' },
          encryptedAtRest: { type: 'boolean' },
          storageProvider: { type: 'string' },
          classification: { type: 'object', properties: { type: { type: 'string' }, source: { type: ['string', 'null'] }, confidence: { type: ['number', 'null'] } } },
          retentionUntil: { type: 'string', format: 'date-time' },
          retentionExpired: { type: 'boolean' },
          error: { type: ['object', 'null'], properties: { code: { type: 'string' }, message: { type: 'string' } } },
          attemptCount: { type: 'integer' },
          lastProcessedAt: { type: ['string', 'null'], format: 'date-time' },
          deletedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      DocumentExtraction: {
        type: 'object',
        required: ['available', 'version', 'ocrStatus', 'ocrProvider', 'textLength', 'limitations'],
        properties: {
          available: { type: 'boolean' },
          version: { type: 'integer' },
          ocrStatus: { type: 'string', enum: ['NOT_CONFIGURED', 'SUCCEEDED', 'FAILED'] },
          ocrProvider: { type: 'string' },
          ocrError: { type: ['string', 'null'] },
          textLength: { type: 'integer' },
          ocrConfidence: { type: ['number', 'null'] },
          language: { type: ['string', 'null'] },
          text: { type: ['string', 'null'], description: 'OCR text, labelled as possibly inaccurate; null unless OCR succeeded.' },
          textLabel: { type: ['string', 'null'] },
          structuredFields: { type: ['object', 'null'], additionalProperties: true, description: 'Pattern-based suggestions; never clinical decisions.' },
          summary: {
            type: ['object', 'null'],
            properties: {
              text: { type: 'string' },
              generatedBy: { type: 'string', enum: ['DETERMINISTIC', 'AI', 'EXTERNAL'] },
              providerStatus: { type: 'string' },
              label: { type: 'string' },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
          limitations: { type: 'array', items: { type: 'string' } },
          createdAt: { type: ['string', 'null'], format: 'date-time' },
          classification: { type: 'object', additionalProperties: true },
        },
      },
      DocumentStatusResponse: {
        type: 'object',
        required: ['document', 'access', 'processing', 'limitations'],
        properties: {
          document: { $ref: '#/components/schemas/Document' },
          access: { type: 'object', properties: { role: { type: 'string', enum: ['OWNER', 'SHARED', 'ADMIN_SHARED'] }, canManage: { type: 'boolean' } } },
          processing: {
            type: 'object',
            required: ['status', 'version', 'attemptCount', 'retryable', 'history'],
            properties: {
              status: { type: 'string', enum: ['UPLOADED', 'PROCESSING', 'PROCESSED', 'PROCESSED_NO_OCR', 'FAILED', 'QUARANTINED', 'DELETED'] },
              version: { type: 'integer' },
              attemptCount: { type: 'integer' },
              error: { type: ['object', 'null'], properties: { code: { type: 'string' }, message: { type: 'string' } } },
              retryable: { type: 'boolean', description: 'True only for the owner when status is FAILED or PROCESSED_NO_OCR.' },
              lastProcessedAt: { type: ['string', 'null'], format: 'date-time' },
              history: { type: 'array', items: { type: 'object', properties: { version: { type: 'integer' }, ocrStatus: { type: 'string', enum: ['NOT_CONFIGURED', 'SUCCEEDED', 'FAILED'] }, ocrProvider: { type: 'string' }, ocrError: { type: ['string', 'null'] }, textLength: { type: 'integer' }, createdAt: { type: 'string', format: 'date-time' } } } },
            },
          },
          limitations: { type: 'array', items: { type: 'string' } },
        },
      },
      DocumentExtractionResponse: {
        type: 'object',
        required: ['document', 'extraction', 'summaryAvailable', 'access', 'limitations', 'notice'],
        properties: {
          document: { $ref: '#/components/schemas/Document' },
          extraction: { $ref: '#/components/schemas/DocumentExtraction' },
          summaryAvailable: { type: 'boolean' },
          access: { type: 'object', properties: { role: { type: 'string', enum: ['OWNER', 'SHARED', 'ADMIN_SHARED'] }, canManage: { type: 'boolean' } } },
          limitations: { type: 'array', items: { type: 'string' } },
          notice: { type: 'string' },
        },
      },
      DocumentSummaryResponse: {
        type: 'object',
        required: ['document', 'summary', 'ocrStatus', 'extractionVersion', 'limitations', 'access', 'notice'],
        properties: {
          document: { $ref: '#/components/schemas/Document' },
          summary: { type: ['object', 'null'], properties: { text: { type: 'string' }, generatedBy: { type: 'string', enum: ['DETERMINISTIC', 'AI', 'EXTERNAL'] }, providerStatus: { type: 'string' }, label: { type: 'string' }, limitations: { type: 'array', items: { type: 'string' } } } },
          ocrStatus: { type: 'string', enum: ['NOT_CONFIGURED', 'SUCCEEDED', 'FAILED'] },
          extractionVersion: { type: 'integer' },
          limitations: { type: 'array', items: { type: 'string' } },
          access: { type: 'object', properties: { role: { type: 'string', enum: ['OWNER', 'SHARED', 'ADMIN_SHARED'] }, canManage: { type: 'boolean' } } },
          notice: { type: 'string' },
        },
      },
      DocumentUploadResponse: { type: 'object', required: ['document', 'extraction'], properties: { document: { $ref: '#/components/schemas/Document' }, extraction: { $ref: '#/components/schemas/DocumentExtraction' } } },
      DocumentDetailResponse: { type: 'object', required: ['document', 'extraction', 'access', 'limitations'], properties: { document: { $ref: '#/components/schemas/Document' }, extraction: { $ref: '#/components/schemas/DocumentExtraction' }, access: { type: 'object', properties: { role: { type: 'string', enum: ['OWNER', 'SHARED', 'ADMIN_SHARED'] }, canManage: { type: 'boolean' } } }, limitations: { type: 'array', items: { type: 'string' } } } },
      DocumentListResponse: { type: 'object', required: ['items', 'count', 'limitations'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Document' } }, count: { type: 'integer' }, limitations: { type: 'array', items: { type: 'string' } } } },
      SharedDocument: { allOf: [{ $ref: '#/components/schemas/Document' }, { type: 'object', properties: { access: { type: 'object', properties: { role: { type: 'string', const: 'SHARED' }, canManage: { type: 'boolean', const: false }, sharedVia: { type: 'object', additionalProperties: true }, shareExpiresAt: { type: ['string', 'null'], format: 'date-time' } } } } }] },
      SharedDocumentListResponse: { type: 'object', required: ['items', 'count', 'limitations'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/SharedDocument' } }, count: { type: 'integer' }, limitations: { type: 'array', items: { type: 'string' } } } },
      DocumentVersionsResponse: { type: 'object', required: ['documentId', 'items'], properties: { documentId: { type: 'string', format: 'uuid' }, currentVersion: { type: 'integer' }, items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, version: { type: 'integer' }, mimeType: { type: 'string' }, sizeBytes: { type: 'integer' }, checksumSha256: { type: 'string' }, note: { type: ['string', 'null'] }, uploadedById: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } } } } },
      DocumentShare: {
        type: 'object',
        required: ['id', 'documentId', 'target', 'consentVersion', 'expiresAt', 'active', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          documentId: { type: 'string', format: 'uuid' },
          target: { type: 'object', properties: { kind: { type: 'string', enum: ['USER', 'FACILITY'] }, userId: { type: 'string', format: 'uuid' }, facilityKind: { type: ['string', 'null'], enum: ['HOSPITAL', 'BLOOD_BANK', null] }, facilityId: { type: ['string', 'null'], format: 'uuid' } } },
          consentVersion: { type: 'string' },
          consentGrantedAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time' },
          revokedAt: { type: ['string', 'null'], format: 'date-time' },
          active: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      DocumentShareRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['consent'],
        properties: {
          sharedWithUserId: { type: 'string', format: 'uuid' },
          sharedWithFacilityKind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] },
          sharedWithFacilityId: { type: 'string', format: 'uuid' },
          consent: { type: 'boolean', const: true, description: 'Explicit owner consent is required.' },
          consentVersion: { type: 'string', maxLength: 40 },
          expiresInDays: { type: 'integer', minimum: 1, maximum: 365 },
        },
      },
      DocumentShareResponse: { type: 'object', required: ['share'], properties: { share: { $ref: '#/components/schemas/DocumentShare' } } },
      DocumentSharesResponse: { type: 'object', required: ['documentId', 'items'], properties: { documentId: { type: 'string', format: 'uuid' }, items: { type: 'array', items: { $ref: '#/components/schemas/DocumentShare' } } } },
      DocumentDeleteRequest: { type: 'object', additionalProperties: false, properties: { reason: { type: 'string', maxLength: 300 } } },
      DocumentDeleteResponse: { type: 'object', required: ['deleted', 'documentId', 'deletedAt', 'versionsRemoved', 'sharesRevoked', 'metadataRetained'], properties: { deleted: { type: 'boolean', const: true }, documentId: { type: 'string', format: 'uuid' }, deletedAt: { type: 'string', format: 'date-time' }, versionsRemoved: { type: 'integer' }, sharesRevoked: { type: 'integer' }, metadataRetained: { type: 'boolean', const: true }, retentionRule: { type: 'string' } } },
      DocumentAccessLogEntry: { type: 'object', required: ['id', 'action', 'outcome', 'createdAt'], properties: { id: { type: 'string', format: 'uuid' }, action: { type: 'string' }, outcome: { type: 'string', enum: ['ALLOWED', 'DENIED'] }, actorId: { type: ['string', 'null'] }, actorRole: { type: ['string', 'null'] }, metadata: { type: ['object', 'null'], additionalProperties: true }, createdAt: { type: 'string', format: 'date-time' } } },
      DocumentAccessLogResponse: { type: 'object', required: ['documentId', 'items', 'note'], properties: { documentId: { type: 'string', format: 'uuid' }, items: { type: 'array', items: { $ref: '#/components/schemas/DocumentAccessLogEntry' } }, note: { type: 'string' } } },
      RealtimeTicketResponse: { type: 'object', required: ['ticket', 'expiresInSeconds', 'path', 'tenantId', 'heartbeatMs'], properties: { ticket: { type: 'string' }, expiresInSeconds: { type: 'integer' }, path: { type: 'string' }, tenantId: { type: 'string' }, heartbeatMs: { type: 'integer' } } },
      RealtimeStatusResponse: { type: 'object', required: ['status', 'transport', 'pushProvider'], properties: { status: { type: 'string', enum: ['LIVE', 'UNAVAILABLE'] }, transport: { type: 'string', enum: ['websocket'] }, tenantId: { type: ['string', 'null'] }, redis: { type: 'string', enum: ['NOT_CONFIGURED', 'CONNECTED', 'DEGRADED', 'UNAVAILABLE'] }, redisHealth: { type: ['object', 'null'], properties: { status: { type: 'string', enum: ['NOT_CONFIGURED', 'CONNECTED', 'DEGRADED', 'UNAVAILABLE'] }, publisher: { type: 'string', enum: ['CONNECTING', 'CONNECTED', 'DEGRADED', 'CLOSED'] }, subscriber: { type: 'string', enum: ['CONNECTING', 'CONNECTED', 'DEGRADED', 'CLOSED'] }, subscribed: { type: 'boolean' }, lastErrorAt: { type: ['string', 'null'], format: 'date-time' } } }, heartbeatMs: { type: ['integer', 'null'] }, staleAfterSeconds: { type: ['integer', 'null'] }, pushProvider: { type: 'string', enum: ['NOT_CONFIGURED'] } } },
      Notification: { type: 'object', required: ['id', 'channel', 'type', 'title', 'body', 'status', 'createdAt'], properties: { id: { type: 'string', format: 'uuid' }, channel: { type: 'string' }, type: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' }, data: { type: ['object', 'null'], additionalProperties: true }, status: { type: 'string', enum: ['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'READ'] }, relatedRequestId: { type: ['string', 'null'] }, attemptCount: { type: 'integer' }, lastError: { type: ['string', 'null'] }, nextAttemptAt: { type: ['string', 'null'], format: 'date-time' }, sentAt: { type: ['string', 'null'], format: 'date-time' }, deliveredAt: { type: ['string', 'null'], format: 'date-time' }, readAt: { type: ['string', 'null'], format: 'date-time' }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' } } },
      NotificationResponse: { type: 'object', required: ['notification'], properties: { notification: { $ref: '#/components/schemas/Notification' } } },
      NotificationListResponse: { type: 'object', required: ['items', 'count', 'unreadCount', 'nextCursor', 'pushProvider'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Notification' } }, count: { type: 'integer' }, unreadCount: { type: 'integer' }, nextCursor: { type: ['string', 'null'] }, pushProvider: { type: 'object', properties: { status: { type: 'string', enum: ['NOT_CONFIGURED'] }, provider: { type: 'string' }, message: { type: 'string' } } } } },
      UnreadCountResponse: { type: 'object', properties: { unreadCount: { type: 'integer' }, updated: { type: 'integer' } } },
      NotificationPreferencesResponse: { type: 'object', required: ['preferences'], properties: { preferences: { type: 'object', properties: { inAppEnabled: { type: 'boolean' }, pushEnabled: { type: 'boolean' }, emailEnabled: { type: 'boolean' }, smsEnabled: { type: 'boolean' }, operationalAlerts: { type: 'boolean' }, supported: { type: 'object', additionalProperties: { type: 'boolean' } }, pushProvider: { type: 'object', properties: { status: { type: 'string' }, provider: { type: 'string' }, message: { type: 'string' } } }, updatedAt: { type: ['string', 'null'], format: 'date-time' } } } } },
      NotificationHistoryResponse: { type: 'object', properties: { delivery: { type: 'object', properties: { channel: { type: 'string' }, status: { type: 'string' }, attemptCount: { type: 'integer' }, lastError: { type: ['string', 'null'] }, queuedAt: { type: 'string', format: 'date-time' }, sentAt: { type: ['string', 'null'] }, deliveredAt: { type: ['string', 'null'] }, readAt: { type: ['string', 'null'] }, pushProvider: { type: 'object', properties: { status: { type: 'string' }, message: { type: 'string' } } } } }, attempts: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, status: { type: 'string' }, attempts: { type: 'integer' }, maxAttempts: { type: 'integer' }, lastError: { type: ['string', 'null'] }, runAt: { type: 'string', format: 'date-time' }, lockedAt: { type: ['string', 'null'], format: 'date-time' }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' } } } }, notice: { type: 'string' } } },
      NotificationDeviceResponse: { type: 'object', properties: { device: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, platform: { type: 'string' }, active: { type: 'boolean' }, createdAt: { type: 'string', format: 'date-time' } } }, removed: { type: 'boolean' }, pushProvider: { type: 'object', properties: { status: { type: 'string' }, message: { type: 'string' } } } } },
      BackgroundJobListResponse: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, type: { type: 'string' }, entityId: { type: ['string', 'null'] }, status: { type: 'string', enum: ['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'DEAD_LETTER'] }, attempts: { type: 'integer' }, maxAttempts: { type: 'integer' }, runAt: { type: 'string', format: 'date-time' }, lockedAt: { type: ['string', 'null'], format: 'date-time' }, lastError: { type: ['string', 'null'] }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' } } } } } },
      MilestoneJAdvisoryFlags: {
        type: 'object',
        required: ['advisoryOnly', 'automaticAction', 'requiresHumanApproval'],
        properties: {
          advisoryOnly: { type: 'boolean', const: true },
          automaticAction: { type: 'string', const: 'NONE' },
          requiresHumanApproval: { type: 'boolean', const: true },
        },
      },
      DigitalTwinFacility: {
        type: 'object',
        required: ['id', 'kind', 'name', 'city', 'district', 'state', 'verificationStatus'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          kind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] },
          name: { type: 'string' },
          city: { type: 'string' },
          district: { type: 'string' },
          state: { type: 'string' },
          verificationStatus: { type: 'string' },
        },
      },
      DigitalTwinBaseline: {
        type: 'object',
        required: ['source', 'dataLabel', 'asOf', 'windowDays', 'availableUnits', 'reservedUnits', 'quarantinedUnits', 'nearExpiryUnits', 'totalTrackedUnits', 'openRequestsCount', 'historicalRequestsInWindow', 'baselineDailyDemand', 'breakdown', 'hasHistoricalData'],
        properties: {
          source: { type: 'string', const: 'LIVE_DATABASE' },
          dataLabel: { type: 'string', const: 'LIVE_HISTORICAL' },
          asOf: { type: 'string', format: 'date-time' },
          windowDays: { type: 'integer', const: 14 },
          availableUnits: { type: 'integer' },
          reservedUnits: { type: 'integer' },
          quarantinedUnits: { type: 'integer' },
          nearExpiryUnits: { type: 'integer' },
          totalTrackedUnits: { type: 'integer' },
          openRequestsCount: { type: 'integer' },
          historicalRequestsInWindow: { type: 'integer' },
          baselineDailyDemand: { type: 'number' },
          breakdown: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                component: { type: 'string' },
                bloodGroup: { type: 'string' },
                available: { type: 'integer' },
                reserved: { type: 'integer' },
                nearExpiry: { type: 'integer' },
              },
            },
          },
          hasHistoricalData: { type: 'boolean' },
        },
      },
      DigitalTwinSimulationSummary: {
        type: 'object',
        required: ['startingUnits', 'endingUnits', 'totalDemandUnits', 'totalInflowUnits', 'totalExpiryLossUnits', 'peakShortageUnits', 'daysUntilDepletion', 'daysBelowSafetyReserve', 'riskLevel', 'utilizationPeakPercent', 'dataLabel'],
        properties: {
          startingUnits: { type: 'number' },
          endingUnits: { type: 'number' },
          totalDemandUnits: { type: 'number' },
          totalInflowUnits: { type: 'number' },
          totalExpiryLossUnits: { type: 'number' },
          peakShortageUnits: { type: 'number' },
          daysUntilDepletion: { type: ['integer', 'null'] },
          daysBelowSafetyReserve: { type: 'integer' },
          riskLevel: { type: 'string', enum: ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'] },
          utilizationPeakPercent: { type: 'number' },
          dataLabel: { type: 'string', const: 'SIMULATED' },
        },
      },
      DigitalTwinSimulationDay: {
        type: 'object',
        required: ['day', 'date', 'projectedDemand', 'projectedInflow', 'projectedExpiryLoss', 'projectedStock', 'shortageUnits', 'utilizationPercent', 'label'],
        properties: {
          day: { type: 'integer' },
          date: { type: 'string', format: 'date' },
          projectedDemand: { type: 'number' },
          projectedInflow: { type: 'number' },
          projectedExpiryLoss: { type: 'number' },
          projectedStock: { type: 'number' },
          shortageUnits: { type: 'number' },
          utilizationPercent: { type: 'number' },
          label: { type: 'string', const: 'SIMULATED' },
        },
      },
      DigitalTwinRecentSimulation: {
        type: 'object',
        required: ['id', 'name', 'facilityKind', 'dataMode', 'dataLabel', 'horizonDays', 'summary', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          facilityKind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] },
          dataMode: { type: 'string', enum: ['HISTORICAL', 'SYNTHETIC'] },
          dataLabel: { type: 'string', const: 'SIMULATED' },
          horizonDays: { type: 'integer' },
          summary: { $ref: '#/components/schemas/DigitalTwinSimulationSummary' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      DigitalTwinOverviewResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['facility', 'baseline', 'recentSimulations', 'engineVersion', 'limitations'],
            properties: {
              facility: { $ref: '#/components/schemas/DigitalTwinFacility' },
              baseline: { $ref: '#/components/schemas/DigitalTwinBaseline' },
              recentSimulations: { type: 'array', items: { $ref: '#/components/schemas/DigitalTwinRecentSimulation' } },
              engineVersion: { type: 'string', const: 'dt-deterministic-v1' },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      RunDigitalTwinSimulationRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 3, maxLength: 140 },
          description: { type: 'string', maxLength: 500 },
          facilityKind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] },
          hospitalId: { type: 'string', format: 'uuid' },
          bloodBankId: { type: 'string', format: 'uuid' },
          dataMode: { type: 'string', enum: ['HISTORICAL', 'SYNTHETIC'], default: 'SYNTHETIC' },
          horizonDays: { type: 'integer', minimum: 1, maximum: 30, default: 7 },
          demandMultiplier: { type: 'number', minimum: 0.25, maximum: 5, default: 1.2 },
          dailyInflowUnits: { type: 'integer', minimum: 0, maximum: 500, default: 0 },
          expiryShockPercent: { type: 'number', minimum: 0, maximum: 80, default: 0 },
          syntheticBaseUnits: { type: 'integer', minimum: 0, maximum: 5000 },
          syntheticDailyDemand: { type: 'number', minimum: 0, maximum: 500 },
          component: { type: 'string', enum: ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] },
          bloodGroup: { type: 'string', enum: ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'] },
          save: { type: 'boolean', default: true },
        },
        description: 'syntheticBaseUnits and syntheticDailyDemand apply only when dataMode is SYNTHETIC. Do not send both hospitalId and bloodBankId.',
      },
      RunDigitalTwinSimulationResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['id', 'name', 'description', 'facility', 'baselineLabel', 'baseline', 'simulation', 'saved', 'createdAt', 'limitations'],
            properties: {
              id: { type: ['string', 'null'], format: 'uuid' },
              name: { type: 'string' },
              description: { type: ['string', 'null'] },
              facility: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, kind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] }, name: { type: 'string' } } },
              baselineLabel: { type: 'string', const: 'LIVE_HISTORICAL' },
              baseline: { $ref: '#/components/schemas/DigitalTwinBaseline' },
              simulation: {
                type: 'object',
                required: ['engineVersion', 'dataLabel', 'dataMode', 'daily', 'summary'],
                properties: {
                  engineVersion: { type: 'string', const: 'dt-deterministic-v1' },
                  dataLabel: { type: 'string', const: 'SIMULATED' },
                  dataMode: { type: 'string', enum: ['HISTORICAL', 'SYNTHETIC'] },
                  daily: { type: 'array', items: { $ref: '#/components/schemas/DigitalTwinSimulationDay' } },
                  summary: { $ref: '#/components/schemas/DigitalTwinSimulationSummary' },
                },
              },
              saved: { type: 'boolean' },
              createdAt: { type: 'string', format: 'date-time' },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      DigitalTwinSimulationListItem: {
        type: 'object',
        required: ['id', 'name', 'description', 'facilityKind', 'facilityId', 'facilityName', 'dataMode', 'dataLabel', 'horizonDays', 'parameters', 'summary', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          facilityKind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] },
          facilityId: { type: 'string', format: 'uuid' },
          facilityName: { type: 'string' },
          dataMode: { type: 'string', enum: ['HISTORICAL', 'SYNTHETIC'] },
          dataLabel: { type: 'string', const: 'SIMULATED' },
          horizonDays: { type: 'integer' },
          parameters: { type: 'object', additionalProperties: true },
          summary: { $ref: '#/components/schemas/DigitalTwinSimulationSummary' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      DigitalTwinSimulationListResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['items', 'count', 'limitations'],
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/DigitalTwinSimulationListItem' } },
              count: { type: 'integer' },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      DigitalTwinSimulationDetailResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['simulation', 'limitations'],
            properties: {
              simulation: {
                allOf: [
                  { $ref: '#/components/schemas/DigitalTwinSimulationListItem' },
                  { type: 'object', properties: { baselineState: { type: 'object', additionalProperties: true }, simulatedState: { type: 'object', additionalProperties: true, description: 'Contains daily SIMULATED points.' } } },
                ],
              },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      CompareSimulationsRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['simulationIds'],
        properties: { simulationIds: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string', format: 'uuid' } } },
      },
      CompareSimulationsResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['dataLabel', 'compared', 'limitations'],
            properties: {
              dataLabel: { type: 'string', const: 'SIMULATED' },
              compared: { type: 'array', items: { $ref: '#/components/schemas/DigitalTwinSimulationListItem' } },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      ResourceRecommendation: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['bloodBankId', 'name', 'city', 'district', 'state', 'verificationStatus', 'availableUnits', 'screenedUnits', 'surplusAboveReserve', 'nearExpiryUnits', 'distanceKm', 'distanceStatus', 'dataFreshness', 'score', 'rank', 'tier', 'reasons', 'dataGaps', 'constraints'],
            properties: {
              bloodBankId: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              city: { type: 'string' },
              district: { type: 'string' },
              state: { type: 'string' },
              verificationStatus: { type: 'string', const: 'VERIFIED' },
              availableUnits: { type: 'integer' },
              screenedUnits: { type: 'integer' },
              surplusAboveReserve: { type: 'integer', description: 'Available units above the 2-unit safety reserve, floored at 0.' },
              nearExpiryUnits: { type: 'integer' },
              distanceKm: { type: ['number', 'null'] },
              distanceStatus: { type: 'string', enum: ['COMPUTED', 'UNAVAILABLE_MISSING_COORDINATES'] },
              dataFreshness: { type: 'string', enum: ['FRESH', 'STALE', 'MISSING'] },
              score: { type: 'integer', minimum: 0, maximum: 100 },
              rank: { type: 'integer', minimum: 1 },
              tier: { type: 'string', enum: ['PRIMARY', 'ALTERNATIVE', 'LIMITED'] },
              reasons: { type: 'array', items: { type: 'string' } },
              dataGaps: { type: 'array', items: { type: 'string' } },
              constraints: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      ResourceRouterResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['engineVersion', 'asOf', 'targetFacility', 'query', 'gapDetected', 'recommendations', 'alternatives', 'missingOrStaleData', 'limitations'],
            properties: {
              engineVersion: { type: 'string', const: 'rr-advisory-v1' },
              asOf: { type: 'string', format: 'date-time' },
              targetFacility: { type: 'object', required: ['id', 'kind', 'name', 'city', 'district', 'state', 'coordinatesAvailable'], properties: { id: { type: 'string', format: 'uuid' }, kind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] }, name: { type: 'string' }, city: { type: 'string' }, district: { type: 'string' }, state: { type: 'string' }, coordinatesAvailable: { type: 'boolean' } } },
              query: { type: 'object', properties: { bloodGroup: { type: ['string', 'null'] }, component: { type: ['string', 'null'] }, requiredUnits: { type: 'integer' } } },
              gapDetected: { type: 'boolean' },
              recommendations: { type: 'array', items: { $ref: '#/components/schemas/ResourceRecommendation' } },
              alternatives: { type: 'array', items: { $ref: '#/components/schemas/ResourceRecommendation' } },
              missingOrStaleData: { type: 'array', items: { type: 'string' } },
              limitations: { type: 'array', items: { type: 'string' } },
            },
          },
        ],
      },
      CommandCenterSummaryResponse: {
        allOf: [
          { $ref: '#/components/schemas/MilestoneJAdvisoryFlags' },
          {
            type: 'object',
            required: ['asOf', 'scope', 'privacyNotice', 'hospitals', 'bloodBanks', 'sos', 'networkActivity', 'campaigns', 'predictive', 'trustGuard', 'realtime'],
            properties: {
              asOf: { type: 'string', format: 'date-time' },
              scope: { type: 'string', enum: ['PLATFORM', 'AUTHORIZED_FACILITIES'] },
              privacyNotice: { type: 'string', description: 'Aggregate operational counts only; no patient or donor personal information is included.' },
              hospitals: { type: 'object', required: ['total', 'byVerificationStatus'], properties: { total: { type: 'integer' }, byVerificationStatus: { type: 'object', additionalProperties: { type: 'integer' } } } },
              bloodBanks: { type: 'object', required: ['total', 'byVerificationStatus', 'inventory'], properties: { total: { type: 'integer' }, byVerificationStatus: { type: 'object', additionalProperties: { type: 'integer' } }, inventory: { type: 'object', required: ['availableUnits', 'reservedUnits', 'quarantinedUnits', 'nearExpiryUnits', 'lowStockIndicator'], properties: { availableUnits: { type: 'integer' }, reservedUnits: { type: 'integer' }, quarantinedUnits: { type: 'integer' }, nearExpiryUnits: { type: 'integer' }, lowStockIndicator: { type: 'boolean' } } } } },
              sos: { type: 'object', required: ['total', 'openCount', 'byStatus', 'byPriority'], properties: { total: { type: 'integer' }, openCount: { type: 'integer' }, byStatus: { type: 'object', additionalProperties: { type: 'integer' } }, byPriority: { type: 'object', additionalProperties: { type: 'integer' } } } },
              networkActivity: { type: 'object', properties: { transfersTotal: { type: 'integer' }, transfersByStatus: { type: 'object', additionalProperties: { type: 'integer' } } } },
              campaigns: { type: 'object', required: ['total', 'byStatus', 'registeredVolunteers', 'confirmedDonations', 'note'], properties: { total: { type: 'integer' }, byStatus: { type: 'object', additionalProperties: { type: 'integer' } }, registeredVolunteers: { type: 'integer', description: 'Registrations with status REGISTERED only.' }, confirmedDonations: { type: 'integer', description: 'Registrations with status ATTENDED only. This is attendance, not proof of a blood donation.' }, note: { type: 'string' } } },
              predictive: { type: ['object', 'null'], properties: { available: { type: 'boolean' }, validationStatus: { type: 'string' }, dataOrigin: { type: 'string' }, modelVersion: { type: 'string' }, horizonDays: { type: 'integer' }, reason: { type: 'string' } } },
              trustGuard: { type: 'object', required: ['available', 'restricted'], properties: { available: { type: 'boolean' }, restricted: { type: 'boolean' }, reason: { type: 'string' }, summary: { type: 'object', additionalProperties: true, description: 'Aggregate TrustGuard summary, present only with flags.review.' } } },
              realtime: { type: 'object', additionalProperties: true, description: 'Realtime hub freshness classification.' },
            },
          },
        ],
      },
      CampaignOrganizer: {
        type: ['object', 'null'],
        properties: {
          kind: { type: 'string', enum: ['HOSPITAL', 'BLOOD_BANK'] },
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
        },
      },
      CampaignProgress: {
        type: 'object',
        required: ['registeredCount', 'attendedCount', 'cancelledCount', 'confirmedDonations', 'targetUnits'],
        properties: {
          registeredCount: { type: 'integer', description: 'Registrations with status REGISTERED only.' },
          attendedCount: { type: 'integer', description: 'Registrations with status ATTENDED only.' },
          cancelledCount: { type: 'integer' },
          confirmedDonations: { type: 'integer', description: 'Currently equal to attendedCount. It counts staff-set ATTENDED registrations and is not proof of a blood donation.' },
          targetUnits: { type: 'integer', description: 'Organizer planning goal, not collected units.' },
        },
      },
      Campaign: {
        type: 'object',
        required: ['id', 'title', 'description', 'state', 'district', 'city', 'venue', 'startsAt', 'endsAt', 'targetUnits', 'status', 'organizer', 'progress', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
          description: { type: ['string', 'null'] },
          state: { type: 'string' },
          district: { type: 'string' },
          city: { type: 'string' },
          venue: { type: 'string' },
          startsAt: { type: 'string', format: 'date-time' },
          endsAt: { type: 'string', format: 'date-time' },
          targetUnits: { type: 'integer' },
          status: { type: 'string', enum: ['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'] },
          organizer: { $ref: '#/components/schemas/CampaignOrganizer' },
          progress: { $ref: '#/components/schemas/CampaignProgress' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      CampaignListResponse: {
        type: 'object',
        required: ['items', 'count', 'notice'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Campaign' } },
          count: { type: 'integer' },
          notice: { type: 'string' },
        },
      },
      CampaignDetailResponse: {
        type: 'object',
        required: ['campaign', 'canManage', 'myRegistration', 'registrations', 'auditHistory'],
        properties: {
          campaign: { $ref: '#/components/schemas/Campaign' },
          canManage: { type: 'boolean' },
          myRegistration: {
            type: ['object', 'null'],
            properties: {
              id: { type: 'string', format: 'uuid' },
              status: { type: 'string', enum: ['REGISTERED', 'ATTENDED', 'CANCELLED', 'NO_SHOW'] },
              consentGranted: { type: 'boolean' },
              consentVersion: { type: ['string', 'null'] },
              consentGrantedAt: { type: ['string', 'null'], format: 'date-time' },
              cancelledAt: { type: ['string', 'null'], format: 'date-time' },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
          registrations: {
            type: 'array',
            description: 'Manager-only anonymous registration view. Empty for non-managers.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                volunteerLabel: { type: 'string', example: 'Volunteer #1' },
                bloodGroup: { type: 'string' },
                status: { type: 'string', enum: ['REGISTERED', 'ATTENDED', 'CANCELLED', 'NO_SHOW'] },
                consentGranted: { type: 'boolean' },
                consentVersion: { type: ['string', 'null'] },
                createdAt: { type: 'string', format: 'date-time' },
              },
            },
          },
          auditHistory: {
            type: 'array',
            description: 'Manager-only latest 25 campaign audit rows. Empty for non-managers.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                action: { type: 'string' },
                actorRole: { type: ['string', 'null'] },
                metadata: { type: ['object', 'null'], additionalProperties: true },
                createdAt: { type: 'string', format: 'date-time' },
              },
            },
          },
        },
      },
      CreateCampaignRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'state', 'district', 'city', 'venue', 'startsAt', 'endsAt', 'targetUnits'],
        properties: {
          title: { type: 'string', minLength: 4, maxLength: 140 },
          description: { type: 'string', maxLength: 2000 },
          organizerHospitalId: { type: 'string', format: 'uuid' },
          organizerBloodBankId: { type: 'string', format: 'uuid' },
          state: { type: 'string', minLength: 2, maxLength: 80 },
          district: { type: 'string', minLength: 2, maxLength: 80 },
          city: { type: 'string', minLength: 2, maxLength: 80 },
          venue: { type: 'string', minLength: 3, maxLength: 160 },
          startsAt: { type: 'string', format: 'date-time' },
          endsAt: { type: 'string', format: 'date-time' },
          targetUnits: { type: 'integer', minimum: 1, maximum: 10000 },
        },
        description: 'Do not send both organizerHospitalId and organizerBloodBankId. endsAt must be after startsAt.',
      },
      CreateCampaignResponse: {
        type: 'object',
        required: ['campaign'],
        properties: {
          campaign: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              title: { type: 'string' },
              description: { type: ['string', 'null'] },
              state: { type: 'string' },
              district: { type: 'string' },
              city: { type: 'string' },
              venue: { type: 'string' },
              startsAt: { type: 'string', format: 'date-time' },
              endsAt: { type: 'string', format: 'date-time' },
              targetUnits: { type: 'integer' },
              status: { type: 'string', const: 'PLANNED' },
              organizerHospitalId: { type: ['string', 'null'], format: 'uuid' },
              organizerBloodBankId: { type: ['string', 'null'], format: 'uuid' },
              createdAt: { type: 'string', format: 'date-time' },
              progress: { $ref: '#/components/schemas/CampaignProgress' },
            },
          },
        },
      },
      UpdateCampaignStatusRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'] },
          reason: { type: 'string', maxLength: 300 },
        },
      },
      CampaignStatusResponse: {
        type: 'object',
        required: ['campaign'],
        properties: { campaign: { type: 'object', required: ['id', 'status', 'updatedAt'], properties: { id: { type: 'string', format: 'uuid' }, status: { type: 'string', enum: ['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'] }, updatedAt: { type: 'string', format: 'date-time' } } } },
      },
      CampaignRegistrationRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['consentGranted'],
        properties: {
          consentGranted: { type: 'boolean', const: true, description: 'Explicit participation consent is required.' },
          consentVersion: { type: 'string', minLength: 1, maxLength: 40, default: 'campaign-participation-v1' },
          notes: { type: 'string', maxLength: 300 },
        },
      },
      CampaignRegistrationResponse: {
        type: 'object',
        required: ['registration'],
        properties: {
          registration: {
            type: 'object',
            required: ['id', 'status', 'consentGranted', 'consentVersion', 'consentGrantedAt', 'createdAt'],
            properties: {
              id: { type: 'string', format: 'uuid' },
              status: { type: 'string', const: 'REGISTERED' },
              consentGranted: { type: 'boolean', const: true },
              consentVersion: { type: ['string', 'null'] },
              consentGrantedAt: { type: ['string', 'null'], format: 'date-time' },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
      },
      CampaignWithdrawalResponse: {
        type: 'object',
        required: ['registration'],
        properties: { registration: { type: 'object', required: ['id', 'status', 'cancelledAt'], properties: { id: { type: 'string', format: 'uuid' }, status: { type: 'string', const: 'CANCELLED' }, cancelledAt: { type: ['string', 'null'], format: 'date-time' } } } },
      },
      UpdateCampaignRegistrationRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['ATTENDED', 'CANCELLED', 'NO_SHOW'] },
          notes: { type: 'string', maxLength: 300 },
        },
      },
      CampaignRegistrationStatusResponse: {
        type: 'object',
        required: ['registration'],
        properties: { registration: { type: 'object', required: ['id', 'status', 'updatedAt'], properties: { id: { type: 'string', format: 'uuid' }, status: { type: 'string', enum: ['ATTENDED', 'CANCELLED', 'NO_SHOW'] }, updatedAt: { type: 'string', format: 'date-time' } } } },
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
