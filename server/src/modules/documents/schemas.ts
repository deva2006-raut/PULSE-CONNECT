import { z } from 'zod'
import { DOCUMENT_CONSENT_VERSION, DOCUMENT_STATUSES, DOCUMENT_TYPES } from './constants.ts'

const limitSchema = (max: number, fallback: number) =>
  z.coerce.number().int().min(1).max(max).default(fallback)

const documentType = z.enum(DOCUMENT_TYPES)
const documentStatus = z.enum(DOCUMENT_STATUSES)

export const documentUploadQuerySchema = z
  .object({
    type: documentType.optional(),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(500).optional(),
    patientId: z.string().uuid().optional(),
    facilityKind: z.enum(['HOSPITAL', 'BLOOD_BANK']).optional(),
    facilityId: z.string().uuid().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (Boolean(value.facilityKind) !== Boolean(value.facilityId)) {
      ctx.addIssue({ code: 'custom', message: 'facilityKind and facilityId must be provided together.' })
    }
  })

export const documentVersionQuerySchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict()

export const documentIdParamSchema = z.object({ id: z.string().uuid() }).strict()

export const documentShareParamSchema = z
  .object({ id: z.string().uuid(), shareId: z.string().uuid() })
  .strict()

export const documentListQuerySchema = z
  .object({
    limit: limitSchema(50, 20),
    type: documentType.optional(),
    status: documentStatus.optional(),
  })
  .strict()

export const documentSharedListQuerySchema = z
  .object({
    limit: limitSchema(50, 20),
    type: documentType.optional(),
  })
  .strict()

export const documentShareSchema = z
  .object({
    sharedWithUserId: z.string().uuid().optional(),
    sharedWithFacilityKind: z.enum(['HOSPITAL', 'BLOOD_BANK']).optional(),
    sharedWithFacilityId: z.string().uuid().optional(),
    consent: z.boolean(),
    consentVersion: z.string().trim().min(1).max(40).default(DOCUMENT_CONSENT_VERSION),
    expiresInDays: z.coerce.number().int().min(1).max(365).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasUser = Boolean(value.sharedWithUserId)
    const hasFacility = Boolean(value.sharedWithFacilityId) || Boolean(value.sharedWithFacilityKind)
    if (hasUser === hasFacility) {
      ctx.addIssue({ code: 'custom', message: 'Provide exactly one share target: sharedWithUserId or a facility.' })
    }
    if (hasFacility && (!value.sharedWithFacilityKind || !value.sharedWithFacilityId)) {
      ctx.addIssue({ code: 'custom', message: 'sharedWithFacilityKind and sharedWithFacilityId must be provided together.' })
    }
  })

export const documentDeleteSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict()

export const documentAccessLogQuerySchema = z
  .object({
    limit: limitSchema(100, 50),
  })
  .strict()
