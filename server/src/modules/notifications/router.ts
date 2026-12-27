import { Router, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import type { Actor } from '../facilities/service.ts'
import {
  deviceIdParamSchema,
  notificationIdParamSchema,
  notificationListQuerySchema,
  notificationPreferencesSchema,
  pushDeviceSchema,
} from './schemas.ts'
import {
  getNotification,
  getNotificationHistory,
  getNotificationPreferences,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  registerPushDevice,
  unregisterPushDevice,
  updateNotificationPreferences,
} from './service.ts'

export interface NotificationsRouterDeps {
  client: PrismaClient
  authenticate?: RequestHandler
}

export function createNotificationsRouter(deps: NotificationsRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)

  const currentActor = (req: Parameters<RequestHandler>[0]): Actor => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    return { userId: req.auth.userId, roles: req.auth.roles, permissions: req.auth.permissions }
  }

  router.use(authenticate)

  router.get('/', async (req, res) => {
    const actor = currentActor(req)
    const query = parseInput(notificationListQuerySchema, { ...req.query })
    const result = await listNotifications(client, actor, query)
    res.json(result)
  })

  router.get('/unread-count', async (req, res) => {
    const actor = currentActor(req)
    res.json(await getUnreadCount(client, actor))
  })

  router.get('/preferences', async (req, res) => {
    const actor = currentActor(req)
    res.json(await getNotificationPreferences(client, actor))
  })

  router.put('/preferences', async (req, res) => {
    const actor = currentActor(req)
    const input = parseInput(notificationPreferencesSchema, req.body)
    res.json(await updateNotificationPreferences(client, actor, input, requestMeta(req)))
  })

  router.post('/devices', async (req, res) => {
    const actor = currentActor(req)
    const input = parseInput(pushDeviceSchema, req.body)
    res.status(201).json(await registerPushDevice(client, actor, input, requestMeta(req)))
  })

  router.delete('/devices/:id', async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(deviceIdParamSchema, req.params)
    res.json(await unregisterPushDevice(client, actor, id, requestMeta(req)))
  })

  router.post('/read-all', async (req, res) => {
    const actor = currentActor(req)
    res.json(await markAllNotificationsRead(client, actor))
  })

  router.get('/:id', async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(notificationIdParamSchema, req.params)
    res.json(await getNotification(client, actor, id))
  })

  router.get('/:id/history', async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(notificationIdParamSchema, req.params)
    res.json(await getNotificationHistory(client, actor, id))
  })

  router.post('/:id/read', async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(notificationIdParamSchema, req.params)
    res.json(await markNotificationRead(client, actor, id))
  })

  router.post('/:id/unread', async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(notificationIdParamSchema, req.params)
    res.json(await markNotificationUnread(client, actor, id))
  })

  return router
}
