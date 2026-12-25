import { z } from 'zod'
import { BLOOD_GROUPS, COMPONENT_CODES, DEFAULT_HORIZON_DAYS, FORECAST_TYPES, MAX_HORIZON_DAYS } from './constants.ts'

const horizonDays = z.coerce.number().int().min(1).max(MAX_HORIZON_DAYS).default(DEFAULT_HORIZON_DAYS)
const component = z.enum(COMPONENT_CODES).optional()
const bloodGroup = z.enum(BLOOD_GROUPS).optional()
const facilityTarget = {
  hospitalId: z.string().uuid().optional(),
  bloodBankId: z.string().uuid().optional(),
}

export const analyticsForecastQuerySchema = z
  .object({
    horizonDays,
    component,
    bloodGroup,
    ...facilityTarget,
  })
  .strict()

export const analyticsOverviewQuerySchema = z.object({ horizonDays }).strict()

export const analyticsHistoryQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    forecastType: z.enum(FORECAST_TYPES).optional(),
  })
  .strict()

export const analyticsForecastIdParamSchema = z.object({ id: z.string().uuid() }).strict()

export const analyticsSnapshotSchema = z
  .object({
    forecastType: z.enum(FORECAST_TYPES),
    horizonDays,
    component,
    bloodGroup,
    ...facilityTarget,
  })
  .strict()
