import { z, type ZodType } from 'zod'
import { env } from '../../config/env.ts'
import { DEFAULT_HORIZON_DAYS } from '../analytics/constants.ts'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { getAnalyticsOverview, getBloodDemandForecast, getInventoryForecast } from '../analytics/service.ts'
import { listCampaigns } from '../ecosystem/campaigns.ts'
import { getCommandCenterSummary } from '../ecosystem/commandCenter.ts'
import { getDigitalTwinOverview } from '../ecosystem/digitalTwin.ts'
import { getResourceRecommendations } from '../ecosystem/resourceRouter.ts'
import { defaultDocumentServiceDeps } from '../documents/deps.ts'
import { DOCUMENT_LIMITATIONS } from '../documents/constants.ts'
import { getDocumentDetail, getDocumentStatus, listOwnDocuments, listSharedDocuments } from '../documents/service.ts'
import { getDonorProfile } from '../donors/service.ts'
import { getHospitalDashboard, listAdminFacilities, listMyBloodBanks, listMyHospitals } from '../facilities/service.ts'
import { getInventoryAlerts, getInventorySummary } from '../inventory/service.ts'
import { getRequestDetail, listDonorMatches, listRequests, listVerifiedHospitals } from '../requests/service.ts'
import { getNetworkAvailability, listTransfers } from '../transfers/service.ts'
import { getTrustGuardSummary } from '../trustguard/service.ts'
import { getProfile, listUsers } from '../users/service.ts'
import { buildOperationalStatus } from './operationalStatus.ts'
import { sanitizeToolOutput } from './redaction.ts'
import { emptyRequestMeta, type AgentId, type AssistantActor, type ToolContext, type ToolDefinition, type ToolMetadata, type ToolResult } from './types.ts'

type ToolInput<TInput> = Omit<ToolDefinition, 'handler' | 'inputSchema' | 'readOnly'> & {
  inputSchema: ZodType<TInput>
  handler: (actor: AssistantActor, input: TInput, context: ToolContext) => Promise<unknown>
}

function defineTool<TInput>(definition: ToolInput<TInput>): ToolDefinition {
  return {
    ...definition,
    readOnly: true,
    handler: (actor, input, context) => definition.handler(actor, input as TInput, context),
  }
}

class ToolTimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ToolTimeoutError('Tool timed out')), timeoutMs)
  })
  // Prevent an unhandled rejection if the handler settles after the timeout won the race.
  promise.catch(() => undefined)
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

const SAFE_TOOL_ERRORS: Record<string, string> = {
  FORBIDDEN: 'You do not have permission to access this information.',
  NOT_FOUND: 'The requested record was not found in your authorized scope.',
  VALIDATION_ERROR: 'The request details were not valid.',
  TOOL_NOT_ALLOWED: 'This tool is not allowed.',
  INVALID_TOOL_INPUT: 'The tool arguments were not valid.',
  TOOL_TIMEOUT: 'The data source did not answer in time.',
}

export interface ToolRegistryOptions {
  defaultTimeoutMs?: number
  now?: () => Date
}

/**
 * Closed tool allowlist. Every call is checked for permission, strict input schema,
 * bounded execution time and redacted output before it reaches the assistant.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>()
  private readonly defaultTimeoutMs: number

  constructor(options: ToolRegistryOptions = {}) {
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 5000
  }

  register(definition: ToolDefinition): void {
    if (this.tools.has(definition.name)) throw new Error(`Duplicate tool: ${definition.name}`)
    this.tools.set(definition.name, definition)
  }

  has(name: string): boolean {
    return this.tools.has(name)
  }

  listMetadata(): ToolMetadata[] {
    return [...this.tools.values()].map(tool => ({
      name: tool.name,
      description: tool.description,
      agent: tool.agent,
      requiredPermission: tool.requiredPermission,
      readOnly: true,
      timeoutMs: tool.timeoutMs ?? this.defaultTimeoutMs,
    }))
  }

  getProviderTools(actor: AssistantActor): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
    return [...this.tools.values()]
      .filter(tool => !tool.requiredPermission || actor.permissions.includes(tool.requiredPermission))
      .map(tool => {
        let schema: Record<string, unknown> = { type: 'object' }
        try {
          const json = z.toJSONSchema(tool.inputSchema)
          schema = json as Record<string, unknown>
        } catch {
          schema = { type: 'object', description: tool.description }
        }
        return { name: tool.name, description: tool.description, inputSchema: schema }
      })
  }

  isPermitted(name: string, actor: AssistantActor): boolean {
    const tool = this.tools.get(name)
    return Boolean(tool && (!tool.requiredPermission || actor.permissions.includes(tool.requiredPermission)))
  }

  async execute(
    name: string,
    actor: AssistantActor,
    args: unknown,
    context: ToolContext = { meta: emptyRequestMeta() },
  ): Promise<ToolResult> {
    const started = Date.now()
    const asOf = new Date().toISOString()
    const tool = this.tools.get(name)
    if (!tool) {
      return { tool: name, ok: false, source: 'none', asOf, durationMs: Date.now() - started, error: { code: 'TOOL_NOT_ALLOWED', message: SAFE_TOOL_ERRORS.TOOL_NOT_ALLOWED! } }
    }
    const source = tool.description
    if (tool.requiredPermission && !actor.permissions.includes(tool.requiredPermission)) {
      return { tool: name, ok: false, source, asOf, durationMs: Date.now() - started, error: { code: 'FORBIDDEN', message: SAFE_TOOL_ERRORS.FORBIDDEN! } }
    }
    const parsed = tool.inputSchema.safeParse(args ?? {})
    if (!parsed.success) {
      return { tool: name, ok: false, source, asOf, durationMs: Date.now() - started, error: { code: 'INVALID_TOOL_INPUT', message: SAFE_TOOL_ERRORS.INVALID_TOOL_INPUT! } }
    }
    try {
      const raw = await withTimeout(Promise.resolve().then(() => tool.handler(actor, parsed.data, context)), tool.timeoutMs ?? this.defaultTimeoutMs)
      const safeData = sanitizeToolOutput(raw)
      return { tool: name, ok: true, data: safeData, source, asOf: new Date().toISOString(), durationMs: Date.now() - started }
    } catch (error) {
      let code = 'TOOL_ERROR'
      let message = 'The data could not be loaded right now.'
      if (error instanceof ToolTimeoutError) {
        code = 'TOOL_TIMEOUT'
        message = SAFE_TOOL_ERRORS.TOOL_TIMEOUT!
      } else if (error instanceof AppError) {
        if (error.status === 403) {
          code = 'FORBIDDEN'
          message = SAFE_TOOL_ERRORS.FORBIDDEN!
        } else if (error.status === 404) {
          code = 'NOT_FOUND'
          message = SAFE_TOOL_ERRORS.NOT_FOUND!
        } else if (error.status === 400) {
          code = 'VALIDATION_ERROR'
          message = SAFE_TOOL_ERRORS.VALIDATION_ERROR!
        }
      }
      return { tool: name, ok: false, source, asOf, durationMs: Date.now() - started, error: { code, message } }
    }
  }
}

// ---------------------------------------------------------------------------
// Default read-only tool catalogue (no write tools in Milestone D)
// ---------------------------------------------------------------------------

export const TOOL_PERMISSIONS: Record<string, string | null> = {
  get_my_profile: null,
  get_my_sos_requests: 'requests.create',
  get_sos_request_status: 'requests.create',
  get_my_donor_matches: 'matches.respond',
  get_my_donor_profile: 'donors.manage.self',
  get_verified_hospitals: null,
  get_my_hospital_dashboard: 'hospitals.manage.own',
  get_my_blood_bank_inventory: 'inventory.read',
  get_inventory_alerts: 'inventory.read',
  get_my_transfers: 'transfers.manage',
  get_pending_facility_verifications: 'verifications.review',
  get_authorized_user_summary: 'users.manage',
  get_trustguard_summary: 'flags.review',
  get_network_availability: 'transfers.manage',
  get_predictive_overview: 'analytics.read',
  get_blood_demand_forecast: 'analytics.read',
  get_inventory_forecast: 'analytics.read',
  get_my_documents: 'documents.manage.own',
  get_shared_documents: 'documents.read',
  get_document_summary: null,
  get_document_status: null,
  get_operational_status: null,
  get_digital_twin_summary: 'analytics.read',
  get_resource_recommendations: 'transfers.manage',
  get_community_campaigns: null,
  get_command_center_summary: 'analytics.read',
}

const emptyInput = z.object({}).strict()
const limitSchema = (max: number, fallback: number) => z.number().int().min(1).max(max).default(fallback)
const numberSchema = (max: number, fallback: number) => z.number().int().min(1).max(max).default(fallback)

const bloodGroupEnum = z.enum(['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN'])
const componentEnum = z.enum(['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'])

type RequestLike = {
  id: string
  code: string
  type: string
  priority: string
  status: string
  dbStatus?: string
  escalated?: boolean
  bloodGroup: string
  component: string
  unitsRequired: number
  unitsFulfilled?: number
  hospital?: { id: string | null; name: string } | null
  hospitalNameSnapshot?: string | null
  hospitalName?: string | null
  state: string
  district: string
  city: string | null
  neededBy: string | null
  isDuplicateSuspect?: boolean
  cancelledReason?: string | null
  closedAt?: string | null
  createdAt: string
  updatedAt?: string
}

function requestSummary(request: RequestLike) {
  return {
    id: request.id,
    code: request.code,
    type: request.type,
    priority: request.priority,
    status: request.status,
    escalated: Boolean(request.escalated),
    bloodGroup: request.bloodGroup,
    component: request.component,
    unitsRequired: request.unitsRequired,
    unitsFulfilled: request.unitsFulfilled ?? 0,
    hospitalName: request.hospital?.name ?? request.hospitalName ?? request.hospitalNameSnapshot ?? null,
    state: request.state,
    district: request.district,
    city: request.city,
    neededBy: request.neededBy,
    isDuplicateSuspect: Boolean(request.isDuplicateSuspect),
    closedAt: request.closedAt ?? null,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  }
}

async function resolveBank(client: PrismaClient, actor: AssistantActor, bankId?: string): Promise<{ id: string; name: string | null }> {
  const mine = await listMyBloodBanks(client, actor)
  const own = bankId ? mine.items.find(item => item.id === bankId) : mine.items[0]
  if (bankId) return { id: bankId, name: own?.name ?? null }
  if (!own) throw new AppError(404, 'NOT_FOUND', 'No blood bank is linked to your account.')
  return { id: own.id, name: own.name }
}

async function resolveHospital(client: PrismaClient, actor: AssistantActor, hospitalId?: string): Promise<{ id: string; name: string | null }> {
  const mine = await listMyHospitals(client, actor)
  const own = hospitalId ? mine.items.find(item => item.id === hospitalId) : mine.items[0]
  if (hospitalId) return { id: hospitalId, name: own?.name ?? null }
  if (!own) throw new AppError(404, 'NOT_FOUND', 'No hospital is linked to your account.')
  return { id: own.id, name: own.name }
}

export function createDefaultToolRegistry(
  client: PrismaClient,
  options: { defaultTimeoutMs?: number; now?: () => Date } = {},
): ToolRegistry {
  const registry = new ToolRegistry({
    defaultTimeoutMs: options.defaultTimeoutMs ?? env.AI_TOOL_TIMEOUT_MS,
    ...(options.now ? { now: options.now } : {}),
  })
  const timeoutMs = options.defaultTimeoutMs ?? env.AI_TOOL_TIMEOUT_MS

  registry.register(
    defineTool({
      name: 'get_my_profile',
      description: 'Return the signed-in account profile summary (name, status, roles).',
      agent: 'general' as AgentId,
      requiredPermission: null,
      timeoutMs,
      inputSchema: emptyInput,
      handler: async (actor: AssistantActor) => {
        const user = await getProfile(client, actor.userId)
        return { fullName: user.fullName, status: user.status, roles: user.roles, createdAt: user.createdAt }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_sos_requests',
      description: 'List the latest SOS requests visible to the caller (own requests, own hospital scope, or all for admin). Includes status, blood group, component and hospital.',
      agent: 'emergency',
      requiredPermission: TOOL_PERMISSIONS.get_my_sos_requests!,
      timeoutMs,
      inputSchema: z.object({ limit: limitSchema(25, 10) }).strict(),
      handler: async (actor, input: { limit: number }) => {
        const result = await listRequests(client, actor, { limit: input.limit })
        return { items: result.items.map(requestSummary), hasMore: result.nextCursor !== null, scope: 'your authorized requests' }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_sos_request_status',
      description: 'Return one SOS request status, matching candidates (anonymous labels only) and recent timeline entries. Enforces request access scope.',
      agent: 'emergency',
      requiredPermission: TOOL_PERMISSIONS.get_sos_request_status!,
      timeoutMs,
      inputSchema: z.object({ requestId: z.string().uuid('Invalid request id.') }).strict(),
      handler: async (actor, input: { requestId: string }) => {
        const request = await getRequestDetail(client, actor, input.requestId)
        return {
          request: requestSummary(request),
          matches: (request.matches ?? []).slice(0, 10).map(match => ({
            donorLabel: match.donorLabel,
            wave: match.wave,
            status: match.status,
            distanceBand: match.distanceBand,
            expiresAt: match.expiresAt,
            response: match.response ? { type: match.response.type, createdAt: match.response.createdAt } : null,
          })),
          timeline: (request.timeline ?? []).slice(-8).map(entry => ({
            type: entry.type,
            message: entry.message,
            actorRole: entry.actorRole,
            createdAt: entry.createdAt,
          })),
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_donor_matches',
      description: 'List donation offers (matches) sent to the signed-in donor, with request status, blood group, component, hospital name and response state. Patient identity is never included.',
      agent: 'donor',
      requiredPermission: TOOL_PERMISSIONS.get_my_donor_matches!,
      timeoutMs,
      inputSchema: z.object({ limit: limitSchema(25, 10) }).strict(),
      handler: async (actor, input: { limit: number }) => {
        const result = await listDonorMatches(client, actor)
        return {
          items: result.items.slice(0, input.limit).map(match => ({
            id: match.id,
            status: match.status,
            wave: match.wave,
            compatibilityNote: match.compatibilityNote,
            distanceBand: match.distanceBand,
            expiresAt: match.expiresAt,
            notifiedAt: match.notifiedAt,
            respondedAt: match.respondedAt,
            response: match.response ? { type: match.response.type, createdAt: match.response.createdAt } : null,
            request: {
              id: match.request.id,
              code: match.request.code,
              status: match.request.status,
              priority: match.request.priority,
              bloodGroup: match.request.bloodGroup,
              component: match.request.component,
              unitsRequired: match.request.unitsRequired,
              hospitalName: match.request.hospitalName,
              state: match.request.state,
              district: match.request.district,
              city: match.request.city,
              neededBy: match.request.neededBy,
              createdAt: match.request.createdAt,
            },
          })),
          totalReturned: Math.min(result.items.length, input.limit),
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_donor_profile',
      description: 'Return the signed-in donor profile summary, availability, matching readiness and consent state. No exact address or contact details.',
      agent: 'donor',
      requiredPermission: TOOL_PERMISSIONS.get_my_donor_profile!,
      timeoutMs,
      inputSchema: emptyInput,
      handler: async (actor) => {
        const { donor } = await getDonorProfile(client, actor)
        return {
          donor: {
            fullName: donor.fullName,
            bloodGroup: donor.bloodGroup,
            availability: donor.availability,
            verificationStatus: donor.verificationStatus,
            matchingReady: donor.matchingReady,
            state: donor.state,
            district: donor.district,
            approxArea: donor.approxArea,
            lastDonationDate: donor.lastDonationDate,
            consents: donor.consents.map(consent => ({ type: consent.type, granted: consent.granted, version: consent.version })),
          },
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_verified_hospitals',
      description: 'Search the verified hospital directory by optional state or district. Returns minimal public fields only.',
      agent: 'hospital',
      requiredPermission: null,
      timeoutMs,
      inputSchema: z
        .object({
          state: z.string().trim().min(1).max(80).optional(),
          district: z.string().trim().min(1).max(80).optional(),
          limit: limitSchema(25, 10),
        })
        .strict(),
      handler: async (_actor, input: { state?: string; district?: string; limit: number }) => {
        const result = await listVerifiedHospitals(client, {
          ...(input.state ? { state: input.state } : {}),
          ...(input.district ? { district: input.district } : {}),
          limit: input.limit,
        })
        return {
          items: result.items.map(hospital => ({
            id: hospital.id,
            name: hospital.name,
            type: hospital.type,
            state: hospital.state,
            district: hospital.district,
            city: hospital.city,
          })),
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_hospital_dashboard',
      description: 'Return the authorized hospital dashboard: hospital profile summary, request counts by status, recent requests (minimal fields), staff counts and linked blood banks.',
      agent: 'hospital',
      requiredPermission: TOOL_PERMISSIONS.get_my_hospital_dashboard!,
      timeoutMs,
      inputSchema: z.object({ hospitalId: z.string().uuid('Invalid hospital id.').optional() }).strict(),
      handler: async (actor, input: { hospitalId?: string }) => {
        const hospital = await resolveHospital(client, actor, input.hospitalId)
        const dashboard = await getHospitalDashboard(client, actor, hospital.id)
        return {
          hospital: {
            id: dashboard.hospital.id,
            name: dashboard.hospital.name,
            type: dashboard.hospital.type,
            verificationStatus: dashboard.hospital.verificationStatus,
            state: dashboard.hospital.state,
            district: dashboard.hospital.district,
            city: dashboard.hospital.city,
          },
          requests: {
            total: dashboard.requests.total,
            open: dashboard.requests.open,
            byStatus: dashboard.requests.byStatus,
            recent: dashboard.requests.recent.slice(0, 5).map(requestSummary),
          },
          staff: dashboard.staff,
          bloodBanks: dashboard.bloodBanks,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_blood_bank_inventory',
      description: 'Return the authorized blood bank stock summary: totals, component and blood-group rows, low-stock alerts and near-expiry counts. Stock records only, never a guarantee of availability or clinical compatibility.',
      agent: 'blood_bank',
      requiredPermission: TOOL_PERMISSIONS.get_my_blood_bank_inventory!,
      timeoutMs,
      inputSchema: z.object({ bankId: z.string().uuid('Invalid blood bank id.').optional() }).strict(),
      handler: async (actor, input: { bankId?: string }, context) => {
        const bank = await resolveBank(client, actor, input.bankId)
        const summary = await getInventorySummary(client, actor, bank.id, context.meta)
        return {
          bankId: bank.id,
          bankName: bank.name,
          totals: summary.totals,
          items: summary.items.slice(0, 25),
          lowStock: summary.lowStock.slice(0, 10),
          nearExpiryCount: summary.nearExpiry.length,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_inventory_alerts',
      description: 'Return authorized low-stock and near-expiry alerts for the caller’s blood bank, including thresholds and withinDays.',
      agent: 'blood_bank',
      requiredPermission: TOOL_PERMISSIONS.get_inventory_alerts!,
      timeoutMs,
      inputSchema: z
        .object({
          bankId: z.string().uuid('Invalid blood bank id.').optional(),
          withinDays: z.number().int().min(1).max(30).default(3),
        })
        .strict(),
      handler: async (actor, input: { bankId?: string; withinDays: number }, context) => {
        const bank = await resolveBank(client, actor, input.bankId)
        const alerts = await getInventoryAlerts(client, actor, bank.id, { withinDays: input.withinDays }, context.meta)
        return {
          bankId: bank.id,
          bankName: bank.name,
          withinDays: alerts.withinDays,
          thresholds: alerts.thresholds,
          lowStock: alerts.lowStock,
          nearExpiry: alerts.nearExpiry.slice(0, 15).map(alert => ({
            unitCode: alert.unitCode,
            component: alert.component,
            bloodGroup: alert.bloodGroup,
            expiryDate: alert.expiryDate,
            daysLeft: alert.daysLeft,
          })),
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_transfers',
      description: 'List blood component transfers visible to the caller’s hospital or blood bank scope, with status and facility names.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_my_transfers!,
      timeoutMs,
      inputSchema: z
        .object({
          status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED']).optional(),
          limit: limitSchema(25, 10),
        })
        .strict(),
      handler: async (actor, input: { status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'DISPATCHED' | 'RECEIVED' | 'CANCELLED'; limit: number }) => {
        const result = await listTransfers(client, actor, {
          ...(input.status ? { status: input.status } : {}),
          limit: input.limit,
        })
        return {
          items: result.items.map(transfer => ({
            id: transfer.id,
            code: transfer.code,
            status: transfer.status,
            fromBloodBank: { id: transfer.fromBloodBank.id, name: transfer.fromBloodBank.name, city: transfer.fromBloodBank.city },
            toHospital: transfer.toHospital ? { id: transfer.toHospital.id, name: transfer.toHospital.name, city: transfer.toHospital.city } : null,
            toBloodBank: transfer.toBloodBank ? { id: transfer.toBloodBank.id, name: transfer.toBloodBank.name, city: transfer.toBloodBank.city } : null,
            rejectedReason: transfer.rejectedReason,
            dispatchNote: transfer.dispatchNote,
            dispatchedAt: transfer.dispatchedAt,
            receivedAt: transfer.receivedAt,
            itemCount: transfer.items.length,
            createdAt: transfer.createdAt,
            updatedAt: transfer.updatedAt,
          })),
          hasMore: result.nextCursor !== null,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_pending_facility_verifications',
      description: 'Return facilities waiting for verification (hospital and/or blood bank): name, kind, status and coarse location. Requires verifications.review.',
      agent: 'admin',
      requiredPermission: TOOL_PERMISSIONS.get_pending_facility_verifications!,
      timeoutMs,
      inputSchema: z
        .object({
          kind: z.enum(['ALL', 'HOSPITAL', 'BLOOD_BANK']).default('ALL'),
          limit: limitSchema(25, 20),
        })
        .strict(),
      handler: async (_actor, input: { kind: 'ALL' | 'HOSPITAL' | 'BLOOD_BANK'; limit: number }) => {
        const kinds: Array<'HOSPITAL' | 'BLOOD_BANK'> = input.kind === 'ALL' ? ['HOSPITAL', 'BLOOD_BANK'] : [input.kind]
        const batches = await Promise.all(
          kinds.map(async kind => {
            const result = await listAdminFacilities(client, kind, { verificationStatus: 'PENDING', limit: input.limit })
            return {
              kind,
              hasMore: result.nextCursor !== null,
              items: result.items.map(item => ({
                id: item.id,
                kind,
                name: item.name,
                facilityType: kind === 'HOSPITAL' && 'type' in item ? item.type : kind === 'BLOOD_BANK' ? 'BLOOD_BANK' : null,
                verificationStatus: item.verificationStatus,
                state: item.state,
                district: item.district,
                city: item.city,
                submittedAt: item.createdAt,
              })),
            }
          }),
        )
        const items = batches.flatMap(batch => batch.items).slice(0, input.limit * kinds.length)
        return { items, hasMore: batches.some(batch => batch.hasMore) }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_authorized_user_summary',
      description: 'Return a bounded sample of platform accounts for administrators: name, status, roles and creation date. Never returns email, phone or password data. Requires users.manage.',
      agent: 'admin',
      requiredPermission: TOOL_PERMISSIONS.get_authorized_user_summary!,
      timeoutMs,
      inputSchema: z.object({ limit: limitSchema(25, 10) }).strict(),
      handler: async (_actor, input: { limit: number }) => {
        const result = await listUsers(client, { limit: input.limit })
        return {
          sampled: result.items.length,
          hasMore: result.nextCursor !== null,
          items: result.items.map(user => ({
            id: user.id,
            fullName: user.fullName,
            status: user.status,
            roles: user.roles,
            createdAt: user.createdAt,
          })),
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_trustguard_summary',
      description: 'Return aggregate TrustGuard advisory flag counts by status, severity and rule. Requires flags.review. Read-only summary only: no account, patient, donor, evidence or review-note details. PULSE AI cannot review flags, ban accounts or reject SOS requests.',
      agent: 'admin',
      requiredPermission: TOOL_PERMISSIONS.get_trustguard_summary!,
      timeoutMs,
      inputSchema: emptyInput,
      handler: async () => getTrustGuardSummary(client),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_predictive_overview',
      description:
        'Return the authorized facility-scoped predictive overview: advisory shortages, inventory depletion attention, increasing-demand facilities, emergency trend and aggregate donor availability. Requires analytics.read. All forecasts are unvalidated, statistical and advisory only; no operational changes and no donor/patient details. PULSE AI cannot buy, reserve, discard, issue or transfer stock or change hospital operations.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_predictive_overview!,
      timeoutMs,
      inputSchema: z
        .object({
          horizonDays: numberSchema(30, DEFAULT_HORIZON_DAYS),
        })
        .strict(),
      handler: async (actor, input) => getAnalyticsOverview(client, actor, { horizonDays: input.horizonDays }, options.now?.()),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_blood_demand_forecast',
      description:
        'Return an authorized blood-component demand forecast with observed history separated from forecast points, confidence, trend and advisory shortage signals. Requires analytics.read. Admins must supply hospitalId or bloodBankId; facility users are scoped to their own linked facility. Unvalidated statistical estimate only; not a guarantee of blood availability and not clinical advice.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_blood_demand_forecast!,
      timeoutMs,
      inputSchema: z
        .object({
          horizonDays: numberSchema(30, DEFAULT_HORIZON_DAYS),
          component: componentEnum.optional(),
          bloodGroup: bloodGroupEnum.optional(),
          hospitalId: z.string().uuid().optional(),
          bloodBankId: z.string().uuid().optional(),
        })
        .strict(),
      handler: async (actor, input) => getBloodDemandForecast(client, actor, input, options.now?.()),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_inventory_forecast',
      description:
        'Return an authorized blood-bank inventory depletion and expiry forecast with replenishment urgency, confidence and advisory review levels. Requires analytics.read. Admins must supply bloodBankId; blood bank users are scoped to their own linked bank. Unvalidated statistical estimate only; no automatic purchase, reservation, discard, issue or transfer.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_inventory_forecast!,
      timeoutMs,
      inputSchema: z
        .object({
          horizonDays: numberSchema(30, DEFAULT_HORIZON_DAYS),
          bloodBankId: z.string().uuid().optional(),
        })
        .strict(),
      handler: async (actor, input) => getInventoryForecast(client, actor, input, options.now?.()),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_my_documents',
      description:
        'List the signed-in account own uploaded healthcare documents with metadata only: title, type, status, version, processing error and retention date. Requires documents.manage.own. Never returns file bytes, OCR text or summaries. PULSE AI cannot upload, share, retry or delete documents.',
      agent: 'general',
      requiredPermission: TOOL_PERMISSIONS.get_my_documents!,
      timeoutMs,
      inputSchema: z.object({ limit: limitSchema(25, 10) }).strict(),
      handler: async (actor, input: { limit: number }) => {
        const result = await listOwnDocuments(client, actor, { limit: input.limit }, defaultDocumentServiceDeps())
        return {
          items: result.items.map(doc => ({
            id: doc.id,
            type: doc.type,
            title: doc.title,
            status: doc.status,
            version: doc.version,
            mimeType: doc.mimeType,
            sizeBytes: doc.sizeBytes,
            classification: doc.classification,
            error: doc.error,
            retentionUntil: doc.retentionUntil,
            createdAt: doc.createdAt,
          })),
          count: result.count,
          notice: 'Metadata only. Raw files, OCR text and generated summaries are not listed here. Use a document id for its status and summary. PULSE AI cannot upload, share, retry or delete documents.',
          limitations: DOCUMENT_LIMITATIONS,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_shared_documents',
      description:
        'List healthcare documents explicitly shared with the signed-in account or an active linked facility by patient consent. Requires documents.read. Metadata only: no file bytes, OCR text or summaries. Expired and revoked shares are excluded.',
      agent: 'general',
      requiredPermission: TOOL_PERMISSIONS.get_shared_documents!,
      timeoutMs,
      inputSchema: z.object({ limit: limitSchema(25, 10) }).strict(),
      handler: async (actor, input: { limit: number }) => {
        const result = await listSharedDocuments(client, actor, { limit: input.limit }, defaultDocumentServiceDeps())
        return {
          items: result.items.map(doc => ({
            id: doc.id,
            type: doc.type,
            title: doc.title,
            status: doc.status,
            version: doc.version,
            mimeType: doc.mimeType,
            classification: doc.classification,
            access: doc.access,
            retentionUntil: doc.retentionUntil,
            createdAt: doc.createdAt,
          })),
          count: result.count,
          notice: 'Only documents with an active owner consent share are listed. Patient identity and file contents are not included here.',
          limitations: DOCUMENT_LIMITATIONS,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_document_summary',
      description:
        'Return the stored processing status, OCR availability, generated summary, structured field suggestions and limitations for one authorized document id. Works for the owner or for staff with documents.read and an active consent share. Never returns raw file bytes or full OCR text. Summaries are rule-based or AI-labelled, may be wrong and are not medical advice; PULSE AI never diagnoses, prescribes or changes documents.',
      agent: 'general',
      requiredPermission: TOOL_PERMISSIONS.get_document_summary ?? null,
      timeoutMs,
      inputSchema: z.object({ documentId: z.string().uuid('Invalid document id.') }).strict(),
      handler: async (actor, input: { documentId: string }, context) => {
        if (!actor.permissions.includes('documents.manage.own') && !actor.permissions.includes('documents.read')) {
          throw new AppError(403, 'FORBIDDEN', 'Document access permission is required.')
        }
        const detail = await getDocumentDetail(
          client,
          actor,
          input.documentId,
          defaultDocumentServiceDeps(),
          context.meta,
          { includeText: false },
        )
        return {
          document: {
            id: detail.document.id,
            type: detail.document.type,
            title: detail.document.title,
            status: detail.document.status,
            version: detail.document.version,
            classification: detail.document.classification,
            error: detail.document.error,
            retentionUntil: detail.document.retentionUntil,
            createdAt: detail.document.createdAt,
          },
          extraction: {
            ocrStatus: detail.extraction.ocrStatus,
            ocrProvider: detail.extraction.ocrProvider,
            ocrError: detail.extraction.ocrError,
            textAvailable: detail.extraction.textLength > 0,
            textLength: detail.extraction.textLength,
            ocrConfidence: detail.extraction.ocrConfidence,
            summary: detail.extraction.summary,
            structuredFields: detail.extraction.structuredFields,
            missingFields: (detail.extraction.structuredFields as { missingFields?: unknown } | null)?.missingFields ?? [],
            uncertainFields: (detail.extraction.structuredFields as { uncertainFields?: unknown } | null)?.uncertainFields ?? [],
            limitations: detail.extraction.limitations,
          },
          notice:
            'Stored summary and field suggestions only. Raw OCR text and file bytes are not returned. Missing and uncertain fields are listed from pattern extraction; never treat them as confirmed values. Summaries may be incomplete or wrong and are not medical advice. PULSE AI cannot upload, share, retry or delete documents.',
          limitations: DOCUMENT_LIMITATIONS,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_document_status',
      description:
        'Return the processing status, attempt count, safe error code, retryable flag and processing history (version, OCR status, time) for one authorized document id. Works for the owner or for staff with documents.read and an active consent share. Never returns file bytes, OCR text or summary content. PULSE AI cannot retry, upload, share or delete documents.',
      agent: 'general',
      requiredPermission: TOOL_PERMISSIONS.get_document_status ?? null,
      timeoutMs,
      inputSchema: z.object({ documentId: z.string().uuid('Invalid document id.') }).strict(),
      handler: async (actor, input: { documentId: string }, context) => {
        if (!actor.permissions.includes('documents.manage.own') && !actor.permissions.includes('documents.read')) {
          throw new AppError(403, 'FORBIDDEN', 'Document access permission is required.')
        }
        const status = await getDocumentStatus(
          client,
          actor,
          input.documentId,
          defaultDocumentServiceDeps(),
          context.meta,
        )
        return {
          document: {
            id: status.document.id,
            type: status.document.type,
            title: status.document.title,
            status: status.document.status,
            version: status.document.version,
            classification: status.document.classification,
            error: status.document.error,
            retentionUntil: status.document.retentionUntil,
            createdAt: status.document.createdAt,
          },
          access: status.access,
          processing: status.processing,
          notice:
            'Processing status and metadata only. No OCR text, file bytes or summary content are returned. Retry, upload, share and delete are owner actions in the Documents screen; PULSE AI cannot perform them.',
          limitations: status.limitations,
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_operational_status',
      description:
        'Return a read-only operational snapshot for the signed-in account: realtime transport state, scoped SOS request status counts and own unread notification count. Each section is labelled LIVE, CACHED, STALE or UNAVAILABLE. Never returns patient or donor details, never writes, never dispatches help and never triggers emergency actions.',
      agent: 'general',
      requiredPermission: TOOL_PERMISSIONS.get_operational_status ?? null,
      timeoutMs,
      inputSchema: emptyInput,
      handler: async (actor: AssistantActor) => buildOperationalStatus(client, actor, { now: new Date() }),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_network_availability',
      description: 'Return verified network facilities with aggregate cleared available units by component and blood group. Aggregates only; never a guarantee of availability or clinical suitability.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_network_availability!,
      timeoutMs,
      inputSchema: z
        .object({
          state: z.string().trim().min(1).max(80).optional(),
          district: z.string().trim().min(1).max(80).optional(),
          kind: z.enum(['HOSPITAL', 'BLOOD_BANK']).optional(),
          component: componentEnum.optional(),
          bloodGroup: bloodGroupEnum.optional(),
          limit: limitSchema(25, 20),
        })
        .strict(),
      handler: async (_actor, input: { state?: string; district?: string; kind?: 'HOSPITAL' | 'BLOOD_BANK'; component?: z.infer<typeof componentEnum>; bloodGroup?: z.infer<typeof bloodGroupEnum>; limit: number }) => {
        const result = await getNetworkAvailability(client, {
          ...(input.state ? { state: input.state } : {}),
          ...(input.district ? { district: input.district } : {}),
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.component ? { component: input.component } : {}),
          ...(input.bloodGroup ? { bloodGroup: input.bloodGroup } : {}),
          limit: input.limit,
        })
        return {
          generatedAt: result.generatedAt,
          items: result.items.map(facility => ({
            id: facility.id,
            kind: facility.kind,
            name: facility.name,
            state: facility.state,
            district: facility.district,
            city: facility.city,
            availableUnits: facility.availableUnits,
            availability: facility.availability.slice(0, 12),
          })),
        }
      },
    }),
  )

  registry.register(
    defineTool({
      name: 'get_digital_twin_summary',
      description:
        'Return the authorized facility Digital Twin baseline and recent saved simulation summaries. Requires analytics.read. Simulations are clearly labelled SIMULATED and deterministic; never presented as live hospital conditions. PULSE AI cannot modify live inventory or dispatch resources.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_digital_twin_summary!,
      timeoutMs,
      inputSchema: z
        .object({
          facilityKind: z.enum(['HOSPITAL', 'BLOOD_BANK']).optional(),
          hospitalId: z.string().uuid().optional(),
          bloodBankId: z.string().uuid().optional(),
        })
        .strict(),
      handler: async (actor, input) => getDigitalTwinOverview(client, actor, input, options.now?.()),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_resource_recommendations',
      description:
        'Return advisory Resource Router recommendations comparing verified blood banks for a requested blood group/component and quantity. Requires transfers.manage. Distance is shown only when reliable coordinates exist. Never transfers inventory, reserves blood or dispatches ambulances.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_resource_recommendations!,
      timeoutMs,
      inputSchema: z
        .object({
          bloodGroup: bloodGroupEnum.optional(),
          component: componentEnum.optional(),
          requiredUnits: z.number().int().min(1).max(500).default(4),
          maxResults: z.number().int().min(1).max(10).default(5),
        })
        .strict(),
      handler: async (actor, input) => getResourceRecommendations(client, actor, input, options.now?.()),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_community_campaigns',
      description:
        'List community blood donation campaigns with aggregate registration and confirmed ATTENDED counts only (no donor personal information). Confirmed donation counts are never fabricated.',
      agent: 'general',
      requiredPermission: null,
      timeoutMs,
      inputSchema: z
        .object({
          state: z.string().trim().min(1).max(80).optional(),
          district: z.string().trim().min(1).max(80).optional(),
          status: z.enum(['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED']).optional(),
          limit: limitSchema(20, 10),
        })
        .strict(),
      handler: async (_actor, input) => listCampaigns(client, input),
    }),
  )

  registry.register(
    defineTool({
      name: 'get_command_center_summary',
      description:
        'Return the authorized aggregate Healthcare Command Center overview: facility counts, inventory totals, SOS status counts, transfers, campaigns, predictive snapshot and realtime freshness. Requires analytics.read. TrustGuard counts are included only if caller has flags.review. No patient or donor PII.',
      agent: 'network',
      requiredPermission: TOOL_PERMISSIONS.get_command_center_summary!,
      timeoutMs,
      inputSchema: z.object({ horizonDays: numberSchema(30, DEFAULT_HORIZON_DAYS) }).strict(),
      handler: async (actor, input) => getCommandCenterSummary(client, actor, input, options.now?.()),
    }),
  )

  return registry
}

/** Metadata-only catalogue usable in tests without a database client. */
export function defaultToolMetadata(): ToolMetadata[] {
  return Object.entries(TOOL_PERMISSIONS).map(([name, permission]) => ({
    name,
    description: name,
    agent: (name.includes('document') || name.includes('campaign')
      ? 'general'
      : name.includes('donor')
      ? 'donor'
      : name.includes('inventory') || name.includes('blood_bank')
        ? name.includes('forecast')
          ? 'network'
          : 'blood_bank'
        : name.includes('hospital')
          ? name.includes('demand')
            ? 'network'
            : 'hospital'
          : name.includes('facility') || name.includes('user_summary') || name.includes('trustguard')
            ? 'admin'
            : name.includes('network') || name.includes('transfers') || name.includes('predictive') || name.includes('demand_forecast') || name.includes('digital_twin') || name.includes('resource_recommendations') || name.includes('command_center')
              ? 'network'
              : name.includes('sos')
                ? 'emergency'
                : 'general') as AgentId,
    requiredPermission: permission,
    readOnly: true,
    timeoutMs: env.AI_TOOL_TIMEOUT_MS,
  }))
}
