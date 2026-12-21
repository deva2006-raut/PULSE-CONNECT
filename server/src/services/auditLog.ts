import type { Prisma, PrismaClient } from '../generated/prisma/client.ts'
import { prisma } from '../lib/prisma.ts'

export interface AuditLogInput {
  actorId?: string | null
  actorRole?: string | null
  action: string
  entityType: string
  entityId?: string | null
  ipHash?: string | null
  userAgent?: string | null
  traceId?: string | null
  metadata?: Prisma.InputJsonValue
}

export type AuditLogClient = Pick<PrismaClient, 'auditLog'>

/**
 * Appends one row to the audit log. Pass a transaction client as `client` when
 * the audited change must commit or roll back together with the log entry.
 */
export async function writeAuditLog(input: AuditLogInput, client: AuditLogClient = prisma) {
  const data: Prisma.AuditLogUncheckedCreateInput = {
    actorId: input.actorId ?? null,
    actorRole: input.actorRole ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    ipHash: input.ipHash ?? null,
    userAgent: input.userAgent ?? null,
    traceId: input.traceId ?? null,
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
  }
  return client.auditLog.create({ data, select: { id: true, action: true, createdAt: true } })
}
