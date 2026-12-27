import type { BloodGroup, ComponentCode, PrismaClient } from '../../generated/prisma/client.ts'
import { writeAuditLog } from '../../services/auditLog.ts'
import { channelName } from '../realtime/channels.ts'
import type { RealtimeHub } from '../realtime/hub.ts'
import { publishRealtimeTo } from '../realtime/publisher.ts'
import { isExpired } from '../inventory/rules.ts'
import {
  computeLowStockAlerts,
  computeNearExpiryAlerts,
  LOW_STOCK_THRESHOLDS,
  NEAR_EXPIRY_DAYS,
} from '../inventory/rules.ts'
import { enqueueJob } from './queue.ts'
import { JOB_PAYLOAD_SCHEMAS, NonRetryableJobError, type JobContext, type JobDefinitions } from './types.ts'

const CLOSED_SOS_STATUSES = ['FULFILLED', 'CANCELLED', 'EXPIRED'] as const
const EXPIRABLE_STOCK_STATUSES = ['AVAILABLE', 'RESERVED', 'QUARANTINED'] as const
const OPEN_MATCH_STATUSES = ['NOTIFIED', 'CANDIDATE', 'BACKUP_QUEUED'] as const

async function auditSafe(input: Parameters<typeof writeAuditLog>[0], client?: PrismaClient): Promise<void> {
  try {
    await writeAuditLog(input, client)
  } catch {
    // Audit failures must not stop job processing.
  }
}

export function createJobDefinitions(_options: { getHub?: () => RealtimeHub | null; now?: () => Date } = {}): JobDefinitions {

  const notificationDeliver: JobDefinitions['notification.deliver'] = {
    async run(ctx: JobContext) {
      const { notificationId } = JOB_PAYLOAD_SCHEMAS['notification.deliver'].parse(ctx.job.payload)
      const notification = await ctx.client.notification.findUnique({ where: { id: notificationId } })
      if (!notification) return { skipped: 'NOT_FOUND' }
      // Idempotency: a delivered notification is never sent again.
      if (notification.status === 'SENT' || notification.status === 'DELIVERED' || notification.status === 'READ') {
        return { skipped: 'ALREADY_SENT' }
      }
      if (notification.channel !== 'IN_APP') {
        const code = `${notification.channel}_NOT_CONFIGURED`
        await ctx.client.notification.update({
          where: { id: notification.id },
          data: { status: 'FAILED', lastError: code, attemptCount: { increment: 1 }, nextAttemptAt: null },
        })
        await auditSafe(
          {
            actorId: null,
            actorRole: 'SYSTEM',
            action: 'NOTIFICATION_DELIVERY_NOT_CONFIGURED',
            entityType: 'Notification',
            entityId: notification.id,
            metadata: { notificationId: notification.id, channel: notification.channel, errorCode: code },
          },
          ctx.client,
        )
        throw new NonRetryableJobError(code)
      }
      const preference = await ctx.client.notificationPreference.findUnique({ where: { userId: notification.userId } })
      if (preference && !preference.inAppEnabled) {
        await ctx.client.notification.update({
          where: { id: notification.id },
          data: { status: 'FAILED', lastError: 'PREFERENCE_DISABLED', attemptCount: { increment: 1 }, nextAttemptAt: null },
        })
        throw new NonRetryableJobError('PREFERENCE_DISABLED')
      }
      const nowDate = ctx.now()
      let realtime = 'NOT_RUNNING'
      if (ctx.hub?.enabled) {
        ctx.hub.publish({
          type: 'notification.created',
          data: { notificationId: notification.id, notificationType: notification.type },
          channels: [channelName({ kind: 'user', id: notification.userId }, ctx.hub.tenantId)],
          dedupeKey: `notification:${notification.id}:created`,
        })
        realtime = 'PUBLISHED'
      }
      await ctx.client.notification.update({
        where: { id: notification.id },
        data: {
          status: 'SENT',
          sentAt: notification.sentAt ?? nowDate,
          attemptCount: { increment: 1 },
          lastError: null,
          nextAttemptAt: null,
        },
      })
      await auditSafe(
        {
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'NOTIFICATION_DELIVERY_SENT',
          entityType: 'Notification',
          entityId: notification.id,
          metadata: { notificationId: notification.id, channel: 'IN_APP', attempt: notification.attemptCount + 1, realtime },
        },
        ctx.client,
      )
      return { sent: true, channel: 'IN_APP', realtime }
    },
    async onDeadLetter(ctx: JobContext, errorCode: string) {
      const { notificationId } = JOB_PAYLOAD_SCHEMAS['notification.deliver'].parse(ctx.job.payload)
      const notification = await ctx.client.notification.findUnique({ where: { id: notificationId } })
      if (!notification || notification.status === 'FAILED') return
      if (notification.status === 'SENT' || notification.status === 'DELIVERED' || notification.status === 'READ') return
      await ctx.client.notification.update({
        where: { id: notification.id },
        data: { status: 'FAILED', lastError: errorCode.slice(0, 500), attemptCount: { increment: 1 }, nextAttemptAt: null },
      })
      await auditSafe(
        {
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'NOTIFICATION_DELIVERY_FAILED',
          entityType: 'Notification',
          entityId: notification.id,
          metadata: { notificationId: notification.id, channel: notification.channel, errorCode },
        },
        ctx.client,
      )
    },
  }

  const sosExpire: JobDefinitions['sos.expire'] = {
    async run(ctx: JobContext) {
      const { requestId } = JOB_PAYLOAD_SCHEMAS['sos.expire'].parse(ctx.job.payload)
      const request = await ctx.client.bloodRequest.findUnique({
        where: { id: requestId },
        select: { id: true, code: true, status: true, neededBy: true, hospitalId: true, requestedById: true },
      })
      if (!request) return { skipped: 'NOT_FOUND' }
      if ((CLOSED_SOS_STATUSES as readonly string[]).includes(request.status)) return { skipped: 'CLOSED' }
      const nowDate = ctx.now()
      if (!request.neededBy || request.neededBy.getTime() > nowDate.getTime()) return { skipped: 'NOT_DUE' }
      let changed = false
      await ctx.client.$transaction(async tx => {
        // Safe state transition only: never deletes data and never claims a dispatch.
        const result = await tx.bloodRequest.updateMany({
          where: { id: request.id, status: { notIn: [...CLOSED_SOS_STATUSES] } },
          data: { status: 'EXPIRED', closedAt: nowDate },
        })
        if (result.count !== 1) return
        changed = true
        await tx.donorMatch.updateMany({
          where: { requestId: request.id, status: { in: [...OPEN_MATCH_STATUSES] } },
          data: { status: 'EXPIRED' },
        })
        await tx.requestTimelineEntry.create({
          data: {
            requestId: request.id,
            type: 'CANCELLED',
            message: 'Request expired after its needed-by time passed (automatic expiry). No fulfillment was recorded.',
            actorId: null,
            actorRole: 'SYSTEM',
            metadata: { automatic: true },
          },
        })
      })
      if (!changed) return { skipped: 'ALREADY_CLOSED' }
      await auditSafe(
        {
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'SOS_EXPIRED',
          entityType: 'BloodRequest',
          entityId: request.id,
          metadata: { automatic: true, code: request.code, jobId: ctx.job.id },
        },
        ctx.client,
      )
      publishRealtimeTo(ctx.hub, {
        type: 'sos.status_changed',
        data: { requestId: request.id, code: request.code, status: 'EXPIRED', reason: 'AUTOMATIC_EXPIRY' },
        scopes: [
          { kind: 'user', id: request.requestedById },
          ...(request.hospitalId ? [{ kind: 'hospital' as const, id: request.hospitalId }] : []),
          { kind: 'admin' },
        ],
        dedupeKey: `sos:${request.id}:expired`,
      })
      return { expired: true }
    },
  }

  const inventoryExpiryCheck: JobDefinitions['inventory.expiry_check'] = {
    async run(ctx: JobContext) {
      const { bankId } = JOB_PAYLOAD_SCHEMAS['inventory.expiry_check'].parse(ctx.job.payload)
      const nowDate = ctx.now()
      const today = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate()))
      const overdue = await ctx.client.inventoryUnit.findMany({
        where: { bloodBankId: bankId, status: { in: [...EXPIRABLE_STOCK_STATUSES] }, expiryDate: { lt: today } },
        select: { id: true },
      })
      if (overdue.length === 0) return { expiredUnits: 0, expiredReservations: 0 }
      const ids = overdue.map(unit => unit.id)
      const counts = { units: 0, reservations: 0 }
      await ctx.client.$transaction(async tx => {
        const reservations = await tx.reservation.updateMany({
          where: { inventoryUnitId: { in: ids }, status: 'ACTIVE' },
          data: { status: 'EXPIRED' },
        })
        const units = await tx.inventoryUnit.updateMany({
          where: { id: { in: ids }, status: { in: [...EXPIRABLE_STOCK_STATUSES] } },
          data: { status: 'EXPIRED', reservedForRequestId: null },
        })
        // Counts inside the transaction reflect the conditional updates.
        counts.reservations = reservations.count
        counts.units = units.count
      })
      if (counts.units === 0) return { expiredUnits: 0, expiredReservations: counts.reservations }
      await auditSafe(
        {
          actorId: null,
          actorRole: 'SYSTEM',
          action: 'INVENTORY_EXPIRED',
          entityType: 'BloodBank',
          entityId: bankId,
          metadata: { automatic: true, expiredUnits: counts.units, expiredReservations: counts.reservations, jobId: ctx.job.id },
        },
        ctx.client,
      )
      publishRealtimeTo(ctx.hub, {
        type: 'inventory.changed',
        data: { bankId, change: 'EXPIRED' },
        scopes: [{ kind: 'blood_bank', id: bankId }],
        dedupeKey: `inventory:${bankId}:expired:${ctx.job.id}`,
      })
      return { expiredUnits: counts.units, expiredReservations: counts.reservations }
    },
  }

  const operationalAlerts: JobDefinitions['operational.alerts'] = {
    async run(ctx: JobContext) {
      const { bankId } = JOB_PAYLOAD_SCHEMAS['operational.alerts'].parse(ctx.job.payload)
      const bank = await ctx.client.bloodBank.findUnique({
        where: { id: bankId },
        select: { id: true, name: true },
      })
      if (!bank) return { skipped: 'BANK_NOT_FOUND' }
      const nowDate = ctx.now()
      const units = await ctx.client.inventoryUnit.findMany({
        where: { bloodBankId: bankId, status: { in: ['AVAILABLE', 'RESERVED'] } },
        select: {
          id: true,
          unitCode: true,
          bloodGroup: true,
          status: true,
          expiryDate: true,
          screeningStatus: true,
          component: { select: { code: true } },
        },
      })
      const availableCounts: Partial<Record<ComponentCode, number>> = {}
      for (const unit of units) {
        if (unit.status !== 'AVAILABLE') continue
        if (unit.screeningStatus !== 'PASSED' && unit.screeningStatus !== 'NOT_REQUIRED') continue
        if (isExpired(unit.expiryDate, nowDate)) continue
        const code = unit.component.code as ComponentCode
        availableCounts[code] = (availableCounts[code] ?? 0) + 1
      }
      const lowStock = computeLowStockAlerts(availableCounts, LOW_STOCK_THRESHOLDS)
      const nearExpiry = computeNearExpiryAlerts(
        units.map(unit => ({
          id: unit.id,
          unitCode: unit.unitCode,
          component: unit.component.code as ComponentCode,
          bloodGroup: unit.bloodGroup as BloodGroup,
          status: unit.status,
          expiryDate: unit.expiryDate,
        })),
        nowDate,
        NEAR_EXPIRY_DAYS,
      )
      if (lowStock.length === 0 && nearExpiry.length === 0) {
        return { notified: 0, lowStock: 0, nearExpiry: 0 }
      }
      const staff = await ctx.client.bloodBankStaff.findMany({
        where: { bloodBankId: bankId, isActive: true },
        select: { userId: true },
      })
      if (staff.length === 0) return { notified: 0, lowStock: lowStock.length, nearExpiry: nearExpiry.length }
      const preferences = await ctx.client.notificationPreference.findMany({
        where: { userId: { in: staff.map(member => member.userId) } },
      })
      const disabled = new Set(preferences.filter(pref => !pref.operationalAlerts).map(pref => pref.userId))
      const dateKey = nowDate.toISOString().slice(0, 10)
      let notified = 0
      for (const member of staff) {
        if (disabled.has(member.userId)) continue
        const dedupeKey = `ops-alert:${bankId}:${dateKey}:${member.userId}`
        const notification = await ctx.client.notification.upsert({
          where: { dedupeKey },
          update: {},
          create: {
            userId: member.userId,
            channel: 'IN_APP',
            type: 'OPERATIONAL_ALERT',
            title: `Inventory attention needed at ${bank.name}`.slice(0, 140),
            body: `${lowStock.length} low-stock component(s) and ${nearExpiry.length} near-expiry unit(s) need review. Open PULSE CONNECT to review inventory. This is an operational alert, not a clinical decision.`,
            data: { bankId, category: 'OPERATIONAL_ALERT' },
            status: 'QUEUED',
            dedupeKey,
          },
        })
        const delivery = await enqueueJob(
          ctx.client,
          {
            type: 'notification.deliver',
            payload: { notificationId: notification.id },
            dedupeKey: `notification:${notification.id}:deliver`,
            entityId: notification.id,
          },
          { maxAttempts: 3, now: nowDate },
        )
        if (delivery.created) notified += 1
      }
      publishRealtimeTo(ctx.hub, {
        type: 'operational.alert',
        data: {
          kind: lowStock.length > 0 ? 'LOW_STOCK' : 'NEAR_EXPIRY',
          scope: 'BLOOD_BANK',
          facilityId: bankId,
          summary: `${bank.name.slice(0, 120)}: ${lowStock.length} low-stock, ${nearExpiry.length} near-expiry`,
          severity: 'WARNING',
        },
        scopes: [{ kind: 'blood_bank', id: bankId }, { kind: 'admin' }],
        dedupeKey: `ops-alert:${bankId}:${dateKey}:realtime`,
      })
      return { notified, lowStock: lowStock.length, nearExpiry: nearExpiry.length }
    },
  }

  return {
    'notification.deliver': notificationDeliver,
    'sos.expire': sosExpire,
    'inventory.expiry_check': inventoryExpiryCheck,
    'operational.alerts': operationalAlerts,
  }
}
