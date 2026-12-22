import { z } from 'zod'

const phoneNumber = z
  .string()
  .trim()
  .refine(value => /^\+[1-9]\d{7,14}$/.test(value), 'Enter a phone number in international format, for example +919876543210.')

const optionalEmail = z.string().trim().email('Enter a valid email address.').max(254)

const facilityType = z.enum(['HOSPITAL', 'CLINIC', 'NURSING_HOME', 'MEDICAL_COLLEGE', 'TRAUMA_CENTRE', 'BLOOD_BANK'])

const stateField = z.string().trim().min(2, 'State is required.').max(80)
const districtField = z.string().trim().min(2, 'District is required.').max(80)
const cityField = z.string().trim().min(1, 'City is required.').max(80)

const latitudeField = z.number().min(-90).max(90)
const longitudeField = z.number().min(-180).max(180)

const registrationNumberField = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9/_-]{3,80}$/, 'Use 3-80 letters, digits, /, _ or - for the registration number.')

const staffRoleField = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_ -]{2,40}$/, 'Use 2-40 letters, digits, spaces, _ or - for the staff role.')

export const registerHospitalSchema = z
  .object({
    name: z.string().trim().min(2, 'Hospital name is required.').max(160),
    registrationNumber: registrationNumberField,
    type: facilityType.default('HOSPITAL'),
    phone: phoneNumber,
    email: optionalEmail.optional(),
    state: stateField,
    district: districtField,
    city: cityField,
    area: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().min(5).max(500).optional(),
    latitude: latitudeField.optional(),
    longitude: longitudeField.optional(),
    documentType: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .refine(data => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Provide both latitude and longitude, or neither.',
    path: ['latitude'],
  })

export const updateHospitalSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    type: facilityType.optional(),
    phone: phoneNumber.optional(),
    email: optionalEmail.optional(),
    state: stateField.optional(),
    district: districtField.optional(),
    city: cityField.optional(),
    area: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().min(5).max(500).optional(),
    latitude: latitudeField.optional(),
    longitude: longitudeField.optional(),
  })
  .strict()
  .refine(data => Object.keys(data).length > 0, { message: 'Provide at least one field to update.' })
  .refine(data => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Provide both latitude and longitude, or neither.',
    path: ['latitude'],
  })

export const registerBloodBankSchema = z
  .object({
    name: z.string().trim().min(2, 'Blood bank name is required.').max(160),
    licenseNumber: registrationNumberField,
    hospitalId: z.string().uuid('Invalid hospital id.').optional(),
    phone: phoneNumber,
    email: optionalEmail.optional(),
    state: stateField,
    district: districtField,
    city: cityField,
    area: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().min(5).max(500).optional(),
    latitude: latitudeField.optional(),
    longitude: longitudeField.optional(),
    documentType: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .refine(data => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Provide both latitude and longitude, or neither.',
    path: ['latitude'],
  })

export const updateBloodBankSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    hospitalId: z.string().uuid('Invalid hospital id.').optional(),
    phone: phoneNumber.optional(),
    email: optionalEmail.optional(),
    state: stateField.optional(),
    district: districtField.optional(),
    city: cityField.optional(),
    area: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().min(5).max(500).optional(),
    latitude: latitudeField.optional(),
    longitude: longitudeField.optional(),
  })
  .strict()
  .refine(data => Object.keys(data).length > 0, { message: 'Provide at least one field to update.' })
  .refine(data => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Provide both latitude and longitude, or neither.',
    path: ['latitude'],
  })

export const verifyFacilitySchema = z
  .object({
    decision: z.enum(['VERIFIED', 'REJECTED', 'EXPIRED']),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine(data => data.decision !== 'REJECTED' || (data.notes !== undefined && data.notes.length >= 2), {
    message: 'A short reason is required when rejecting.',
    path: ['notes'],
  })

export const linkOrgStaffSchema = z
  .object({
    userId: z.string().uuid('Invalid user id.'),
    staffRole: staffRoleField.default('COORDINATOR'),
  })
  .strict()

export const updateOrgStaffSchema = z
  .object({
    staffRole: staffRoleField.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(data => Object.keys(data).length > 0, { message: 'Provide staffRole or isActive.' })

export const staffParamsSchema = z.object({
  id: z.string().uuid('Invalid identifier.'),
  staffId: z.string().uuid('Invalid staff identifier.'),
})

export const lifecycleStatusQuery = z.enum([
  'PENDING', 'VERIFIED', 'MATCHING', 'MATCHED', 'IN_PROGRESS', 'FULFILLED', 'CANCELLED', 'EXPIRED',
])

export const hospitalRequestsQuerySchema = z
  .object({
    status: lifecycleStatusQuery.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().uuid('Cursor must be a request id.').optional(),
  })
  .strict()

export const adminFacilityListQuerySchema = z
  .object({
    verificationStatus: z.enum(['UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED']).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().uuid('Cursor must be a facility id.').optional(),
  })
  .strict()
