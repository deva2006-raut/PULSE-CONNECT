import { describe, expect, it, vi } from 'vitest'
import { redactLogFields } from '../src/lib/logger.ts'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { defaultToolMetadata, TOOL_PERMISSIONS } from '../src/modules/assistant/tools.ts'
import { isAdminActor } from '../src/modules/ecosystem/access.ts'
import { createCampaign, updateRegistrationStatus } from '../src/modules/ecosystem/campaigns.ts'
import { compareSimulations } from '../src/modules/ecosystem/digitalTwin.ts'

describe('Milestone K — Logger sensitive-field redaction', () => {
  it('redacts credentials, tokens, headers and encrypted medical content recursively', () => {
    const out = redactLogFields({
      requestId: 'req-123',
      action: 'auth.login',
      password: 'super-secret-password',
      accessToken: 'eyJ.abc.def',
      refreshToken: 'refresh-xyz',
      authorization: 'Bearer token',
      nested: {
        cookie: 'session=abc',
        ocrText: 'private patient lab value',
        summaryText: 'private medical summary',
        safeCount: 3,
      },
    }) as Record<string, unknown>

    expect(out.requestId).toBe('req-123')
    expect(out.action).toBe('auth.login')
    expect(out.password).toBe('[REDACTED]')
    expect(out.accessToken).toBe('[REDACTED]')
    expect(out.refreshToken).toBe('[REDACTED]')
    expect(out.authorization).toBe('[REDACTED]')

    const nested = out.nested as Record<string, unknown>
    expect(nested.cookie).toBe('[REDACTED]')
    expect(nested.ocrText).toBe('[REDACTED]')
    expect(nested.summaryText).toBe('[REDACTED]')
    expect(nested.safeCount).toBe(3)
  })
})

describe('Milestone K — Authorization and tenant isolation hardening', () => {
  it('does not treat users.manage alone as global facility-isolation bypass', () => {
    expect(
      isAdminActor({ userId: 'u1', roles: ['STAFF'], permissions: ['users.manage'] }),
    ).toBe(false)
    expect(
      isAdminActor({ userId: 'u2', roles: ['ADMIN'], permissions: [] }),
    ).toBe(true)
    expect(
      isAdminActor({ userId: 'u3', roles: ['COORDINATOR'], permissions: ['requests.read.any'] }),
    ).toBe(true)
  })

  it('rejects duplicate IDs in compareSimulations and masks cross-tenant IDs as 404', async () => {
    const mockClient = {
      digitalTwinSimulation: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: '01900000-0000-7000-8000-000000000001',
            hospitalId: '01900000-0000-7000-8000-000000000101',
            bloodBankId: null,
            createdById: 'other-user',
            name: 'Sim A',
            facilityKind: 'HOSPITAL',
            dataMode: 'SYNTHETIC',
            horizonDays: 7,
            parameters: {},
            summary: {},
            createdAt: new Date(),
            hospital: { name: 'Hosp A' },
            bloodBank: null,
          },
          {
            id: '01900000-0000-7000-8000-000000000002',
            hospitalId: '01900000-0000-7000-8000-000000000999',
            bloodBankId: null,
            createdById: 'another-user',
            name: 'Sim B',
            facilityKind: 'HOSPITAL',
            dataMode: 'SYNTHETIC',
            horizonDays: 7,
            parameters: {},
            summary: {},
            createdAt: new Date(),
            hospital: { name: 'Other Hosp' },
            bloodBank: null,
          },
        ]),
      },
      hospitalStaff: {
        findMany: vi.fn().mockResolvedValue([{ hospitalId: '01900000-0000-7000-8000-000000000101' }]),
      },
      bloodBankStaff: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaClient

    const actor = { userId: 'staff-1', roles: ['HOSPITAL_STAFF'], permissions: ['analytics.read'] }

    await expect(
      compareSimulations(mockClient, actor, [
        '01900000-0000-7000-8000-000000000001',
        '01900000-0000-7000-8000-000000000001',
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' })

    await expect(
      compareSimulations(mockClient, actor, [
        '01900000-0000-7000-8000-000000000001',
        '01900000-0000-7000-8000-000000000002',
      ]),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' })
  })

  it('rejects campaigns specifying both hospital and blood bank organizers', async () => {
    const mockClient = {} as PrismaClient
    const actor = { userId: 'admin-1', roles: ['ADMIN'], permissions: ['donations.manage'] }

    await expect(
      createCampaign(
        mockClient,
        actor,
        {
          title: 'Dual organizer test',
          organizerHospitalId: '01900000-0000-7000-8000-000000000101',
          organizerBloodBankId: '01900000-0000-7000-8000-000000000202',
          state: 'Maharashtra',
          district: 'Nagpur',
          city: 'Nagpur',
          venue: 'Main Hall',
          startsAt: '2026-12-30T09:00:00.000Z',
          endsAt: '2026-12-30T15:00:00.000Z',
          targetUnits: 20,
        },
        { ipHash: null, userAgent: null, traceId: null },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' })
  })

  it('blocks confirming attendance on a CANCELLED campaign', async () => {
    const mockClient = {
      donationCampaign: {
        findUnique: vi.fn().mockResolvedValue({
          id: '01900000-0000-7000-8000-000000000301',
          status: 'CANCELLED',
          organizerHospitalId: '01900000-0000-7000-8000-000000000101',
          organizerBloodBankId: null,
          createdById: 'admin-1',
        }),
      },
    } as unknown as PrismaClient

    const actor = { userId: 'admin-1', roles: ['ADMIN'], permissions: ['donations.manage'] }

    await expect(
      updateRegistrationStatus(
        mockClient,
        actor,
        '01900000-0000-7000-8000-000000000301',
        '01900000-0000-7000-8000-000000000401',
        { status: 'ATTENDED' },
        { ipHash: null, userAgent: null, traceId: null },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' })
  })
})

describe('Milestone K — PULSE AI 26-tool read-only audit', () => {
  it('ensures all 26 registered tools are strictly read-only', () => {
    const tools = defaultToolMetadata()
    expect(tools).toHaveLength(26)
    expect(Object.keys(TOOL_PERMISSIONS)).toHaveLength(26)
    for (const tool of tools) {
      expect(tool.readOnly).toBe(true)
    }
  })
})
