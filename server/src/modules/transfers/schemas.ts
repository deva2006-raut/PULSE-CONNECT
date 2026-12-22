import { z } from 'zod'
import { componentEnum, inventoryBloodGroupEnum } from '../inventory/schemas.ts'

export const createTransferSchema = z
  .object({
    fromBloodBankId: z.string().uuid('Invalid sending blood bank id.'),
    toHospitalId: z.string().uuid('Invalid receiving hospital id.').optional(),
    toBloodBankId: z.string().uuid('Invalid receiving blood bank id.').optional(),
    unitIds: z.array(z.string().uuid('Invalid inventory unit id.')).min(1, 'Select at least one inventory unit.').max(10, 'At most 10 units per transfer.'),
    note: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine(data => (data.toHospitalId === undefined) !== (data.toBloodBankId === undefined), {
    message: 'Provide exactly one of toHospitalId or toBloodBankId.',
    path: ['toHospitalId'],
  })
  .refine(data => new Set(data.unitIds).size === data.unitIds.length, {
    message: 'unitIds must not contain duplicates.',
    path: ['unitIds'],
  })
  .refine(data => data.toHospitalId !== data.fromBloodBankId && data.toBloodBankId !== data.fromBloodBankId, {
    message: 'Sending and receiving organisations must be different.',
    path: ['toBloodBankId'],
  })

export const rejectTransferSchema = z
  .object({
    reason: z.string().trim().min(2, 'A short reason is required.').max(300),
  })
  .strict()

export const dispatchTransferSchema = z
  .object({
    note: z.string().trim().max(300).optional(),
  })
  .strict()

export const cancelTransferSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict()

export const emptyTransferActionSchema = z.object({}).strict()

export const transferListQuerySchema = z
  .object({
    status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED']).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().uuid('Cursor must be a transfer id.').optional(),
  })
  .strict()

export const networkAvailabilityQuerySchema = z
  .object({
    state: z.string().trim().min(1).max(80).optional(),
    district: z.string().trim().min(1).max(80).optional(),
    kind: z.enum(['HOSPITAL', 'BLOOD_BANK']).optional(),
    component: componentEnum.optional(),
    bloodGroup: inventoryBloodGroupEnum.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
