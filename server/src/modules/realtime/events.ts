import { z } from 'zod'

/**
 * Safe real-time event catalogue. Every payload is validated with a strict Zod
 * schema before it can be published. Payloads carry identifiers and status
 * labels only. They never carry patient names, contacts, locations, donor
 * identities, documents, OCR text, clinical notes or secrets.
 */
const uuid = z.string().uuid()
const code = z.string().trim().min(1).max(40)
const status = z.string().trim().min(1).max(40)

const sosBase = {
  requestId: uuid,
  code,
}

export const EVENT_DATA_SCHEMAS = {
  'sos.created': z
    .object({
      ...sosBase,
      status: z.literal('SUBMITTED'),
      priority: z.enum(['NORMAL', 'URGENT', 'CRITICAL']),
      bloodGroup: z.string().trim().min(1).max(40),
      component: z.string().trim().min(1).max(40),
      unitsRequired: z.number().int().min(1).max(50),
    })
    .strict(),
  'sos.status_changed': z
    .object({
      ...sosBase,
      status,
      reason: z.string().trim().min(1).max(60).optional(),
    })
    .strict(),
  'sos.donor_responded': z
    .object({
      ...sosBase,
      status,
      response: z.enum(['ACCEPTED', 'DECLINED']),
    })
    .strict(),
  'sos.hospital_acknowledged': z
    .object({
      ...sosBase,
      status: z.literal('HOSPITAL_CONFIRMED'),
    })
    .strict(),
  'sos.escalated': z
    .object({
      ...sosBase,
      status: z.literal('ESCALATED'),
      automatic: z.boolean(),
    })
    .strict(),
  'sos.cancelled': z
    .object({
      ...sosBase,
      status: z.literal('CANCELLED'),
    })
    .strict(),
  'sos.fulfilled': z
    .object({
      ...sosBase,
      status: z.literal('FULFILLED'),
      unitsFulfilled: z.number().int().min(0).max(50),
      unitsRequired: z.number().int().min(1).max(50),
    })
    .strict(),
  'inventory.changed': z
    .object({
      bankId: uuid,
      change: z.enum(['ADDED', 'SCREENING', 'QUARANTINED', 'DISCARDED', 'ADJUSTED', 'RESERVED', 'RELEASED', 'FULFILLED', 'EXPIRED']),
      unitId: uuid.optional(),
      component: z.string().trim().min(1).max(40).optional(),
      bloodGroup: z.string().trim().min(1).max(40).optional(),
    })
    .strict(),
  'reservation.updated': z
    .object({
      bankId: uuid,
      reservationId: uuid,
      status: z.enum(['ACTIVE', 'FULFILLED', 'RELEASED', 'CANCELLED', 'EXPIRED']),
    })
    .strict(),
  'transfer.updated': z
    .object({
      transferId: uuid,
      code,
      status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED']),
      unitCount: z.number().int().min(0).max(500).optional(),
    })
    .strict(),
  'facility.verification_changed': z
    .object({
      facilityKind: z.enum(['HOSPITAL', 'BLOOD_BANK']),
      facilityId: uuid,
      verificationStatus: z.enum(['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED']),
    })
    .strict(),
  'operational.alert': z
    .object({
      kind: z.enum(['LOW_STOCK', 'NEAR_EXPIRY', 'SYSTEM']),
      scope: z.enum(['BLOOD_BANK', 'HOSPITAL', 'PLATFORM']),
      facilityId: uuid.optional(),
      summary: z.string().trim().min(1).max(200),
      severity: z.enum(['INFO', 'WARNING']),
    })
    .strict(),
  'notification.created': z
    .object({
      notificationId: uuid,
      notificationType: z.string().trim().min(1).max(60),
    })
    .strict(),
} as const

export type RealtimeEventType = keyof typeof EVENT_DATA_SCHEMAS
export const REALTIME_EVENT_TYPES = Object.keys(EVENT_DATA_SCHEMAS) as RealtimeEventType[]

export interface RealtimeEvent {
  id: string
  v: 1
  type: RealtimeEventType
  issuedAt: string
  data: Record<string, unknown>
}

export function isRealtimeEventType(value: unknown): value is RealtimeEventType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EVENT_DATA_SCHEMAS, value)
}

/** Validates a full envelope, for example one received from a Redis channel. */
export const realtimeEventSchema = z
  .object({
    id: z.string().uuid(),
    v: z.literal(1),
    type: z.string().min(1).max(60),
    issuedAt: z.string().datetime(),
    data: z.record(z.string(), z.unknown()),
  })
  .strict()

export function validateEvent(type: unknown, data: unknown): { type: RealtimeEventType; data: Record<string, unknown> } {
  if (!isRealtimeEventType(type)) throw new Error('Unsupported realtime event type.')
  const schema = EVENT_DATA_SCHEMAS[type]
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new Error(`Invalid payload for ${type}.`)
  return { type, data: parsed.data as Record<string, unknown> }
}
