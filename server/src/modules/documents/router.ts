import { Router, type Request, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import {
  DOCUMENT_CONSENT_VERSION,
  DOCUMENT_LIMITATIONS,
  DOCUMENT_TYPES,
  DOCUMENT_CLASSIFIER_VERSION,
  DOCUMENT_STRUCTURED_VERSION,
  DOCUMENT_SUMMARY_VERSION,
  ALLOWED_DOCUMENT_MIME_TYPES,
} from './constants.ts'
import { defaultDocumentServiceDeps } from './deps.ts'
import type { ClassificationProvider, ExtractionProvider, OcrProvider, SummaryProvider } from './providers.ts'
import type { DocumentStorage } from './storage.ts'
import {
  documentAccessLogQuerySchema,
  documentDeleteSchema,
  documentIdParamSchema,
  documentListQuerySchema,
  documentShareParamSchema,
  documentShareSchema,
  documentSharedListQuerySchema,
  documentUploadQuerySchema,
  documentVersionQuerySchema,
} from './schemas.ts'
import {
  addDocumentVersion,
  deleteDocument,
  getDocumentContent,
  getDocumentDetail,
  getDocumentExtraction,
  getDocumentStatus,
  getDocumentSummary,
  grantDocumentShare,
  listDocumentAccessLog,
  listDocumentShares,
  listDocumentVersions,
  listOwnDocuments,
  listSharedDocuments,
  retryDocumentProcessing,
  revokeDocumentShare,
  uploadDocument,
  type DocumentActor,
  type DocumentAccessMeta,
  type DocumentServiceDeps,
} from './service.ts'

export interface DocumentsRouterDeps {
  client: PrismaClient
  authenticate?: RequestHandler
  storage?: DocumentStorage
  ocr?: OcrProvider
  summaryProvider?: SummaryProvider
  classifier?: ClassificationProvider
  extractor?: ExtractionProvider
  maxUploadBytes?: number
  retentionDays?: number
  shareMaxDays?: number
  now?: () => Date
}

function currentActor(req: Request): DocumentActor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return { userId: req.auth.userId, roles: req.auth.roles, permissions: req.auth.permissions }
}

function headerFileName(req: Request): string | undefined {
  const raw = req.header('x-file-name')
  if (!raw) return undefined
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function accessMeta(req: Request): DocumentAccessMeta {
  const auth = req.auth
  return { ...requestMeta(req), actorRole: auth?.roles[0] ?? null }
}

/** Reads the raw upload body with a strict size cap. No multipart or temp file is created. */
async function readRawBody(req: Request, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(req.header('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', `The uploaded file exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB limit.`)
  }
  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let exceeded = false
    req.on('data', (chunk: Buffer | string) => {
      if (exceeded) return
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      total += buffer.length
      if (total > maxBytes) {
        exceeded = true
        reject(new AppError(413, 'PAYLOAD_TOO_LARGE', `The uploaded file exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB limit.`))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (!exceeded) resolve(Buffer.concat(chunks))
    })
    req.on('error', () => reject(new AppError(400, 'VALIDATION_ERROR', 'The upload stream could not be read.')))
  })
}

/**
 * Document Intelligence API (Milestone H). Every route requires authentication.
 * Own documents need documents.manage.own; shared documents need documents.read
 * plus an active consent share to the user or an active staff facility link.
 * Documents are never exposed through a public URL.
 */
export function createDocumentsRouter(deps: DocumentsRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const serviceDeps: DocumentServiceDeps = defaultDocumentServiceDeps({
    ...(deps.storage ? { storage: deps.storage } : {}),
    ...(deps.ocr ? { ocr: deps.ocr } : {}),
    ...(deps.summaryProvider ? { summaryProvider: deps.summaryProvider } : {}),
    ...(deps.classifier ? { classifier: deps.classifier } : {}),
    ...(deps.extractor ? { extractor: deps.extractor } : {}),
    ...(deps.maxUploadBytes !== undefined ? { maxUploadBytes: deps.maxUploadBytes } : {}),
    ...(deps.retentionDays !== undefined ? { retentionDays: deps.retentionDays } : {}),
    ...(deps.shareMaxDays !== undefined ? { shareMaxDays: deps.shareMaxDays } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  })

  router.use(authenticate)

  router.get('/status', (_req, res) => {
    const ocr = serviceDeps.ocr.getStatus()
    const summary = serviceDeps.summaryProvider.getStatus()
    res.json({
      status: {
        ocr: {
          status: ocr.status,
          configured: ocr.configured,
          provider: ocr.provider,
          message: ocr.message,
        },
        summary: {
          status: summary.status,
          provider: summary.provider,
          message: summary.message,
          version: DOCUMENT_SUMMARY_VERSION,
        },
        storage: {
          provider: serviceDeps.storage.provider,
          encryptedAtRest: serviceDeps.storage.encryptedAtRest,
          publicUrls: false,
          message: 'Documents are stored in private encrypted storage and served only through authenticated, authorized endpoints.',
        },
        classifier: {
          version: DOCUMENT_CLASSIFIER_VERSION,
          ...serviceDeps.classifier.getStatus(),
        },
        structuredExtraction: {
          version: DOCUMENT_STRUCTURED_VERSION,
          ...serviceDeps.extractor.getStatus(),
        },
        consent: { version: DOCUMENT_CONSENT_VERSION },
        allowedMimeTypes: ALLOWED_DOCUMENT_MIME_TYPES,
        documentTypes: DOCUMENT_TYPES,
        maxUploadBytes: serviceDeps.maxUploadBytes,
        retentionDays: serviceDeps.retentionDays,
        shareMaxDays: serviceDeps.shareMaxDays,
        limitations: DOCUMENT_LIMITATIONS,
      },
    })
  })

  router.post('/', async (req, res) => {
    const query = parseInput(documentUploadQuerySchema, { ...req.query })
    const data = await readRawBody(req, serviceDeps.maxUploadBytes)
    const result = await uploadDocument(
      client,
      currentActor(req),
      {
        data,
        mimeType: req.header('content-type'),
        ...(headerFileName(req) ? { fileName: headerFileName(req) } : {}),
      },
      query,
      serviceDeps,
      accessMeta(req),
    )
    res.status(201).json(result)
  })

  router.get('/', async (req, res) => {
    const query = parseInput(documentListQuerySchema, { ...req.query })
    res.json(await listOwnDocuments(client, currentActor(req), query, serviceDeps))
  })

  router.get('/shared', async (req, res) => {
    const query = parseInput(documentSharedListQuerySchema, { ...req.query })
    res.json(await listSharedDocuments(client, currentActor(req), query, serviceDeps))
  })

  router.get('/:id', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await getDocumentDetail(client, currentActor(req), id, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/status', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await getDocumentStatus(client, currentActor(req), id, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/extraction', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await getDocumentExtraction(client, currentActor(req), id, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/summary', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await getDocumentSummary(client, currentActor(req), id, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/content', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    const content = await getDocumentContent(client, currentActor(req), id, serviceDeps, accessMeta(req))
    res.setHeader('Content-Type', content.mimeType)
    res.setHeader('Content-Disposition', `attachment; filename="${content.fileName}"`)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.send(content.data)
  })

  router.post('/:id/retry', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await retryDocumentProcessing(client, currentActor(req), id, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/versions', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await listDocumentVersions(client, currentActor(req), id, serviceDeps))
  })

  router.post('/:id/versions', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    const query = parseInput(documentVersionQuerySchema, { ...req.query })
    const data = await readRawBody(req, serviceDeps.maxUploadBytes)
    const result = await addDocumentVersion(
      client,
      currentActor(req),
      id,
      {
        data,
        mimeType: req.header('content-type'),
        ...(headerFileName(req) ? { fileName: headerFileName(req) } : {}),
      },
      query,
      serviceDeps,
      accessMeta(req),
    )
    res.status(201).json(result)
  })

  router.post('/:id/share', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    const body = parseInput(documentShareSchema, req.body)
    res.status(201).json(await grantDocumentShare(client, currentActor(req), id, body, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/shares', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    res.json(await listDocumentShares(client, currentActor(req), id, serviceDeps))
  })

  router.delete('/:id/shares/:shareId', async (req, res) => {
    const { id, shareId } = parseInput(documentShareParamSchema, req.params)
    res.json(await revokeDocumentShare(client, currentActor(req), id, shareId, serviceDeps, accessMeta(req)))
  })

  router.delete('/:id', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    const body = parseInput(documentDeleteSchema, req.body ?? {})
    res.json(await deleteDocument(client, currentActor(req), id, body.reason, serviceDeps, accessMeta(req)))
  })

  router.get('/:id/access-log', async (req, res) => {
    const { id } = parseInput(documentIdParamSchema, req.params)
    const query = parseInput(documentAccessLogQuerySchema, { ...req.query })
    res.json(await listDocumentAccessLog(client, currentActor(req), id, query, serviceDeps))
  })

  return router
}
