import type { ErrorRequestHandler, RequestHandler } from 'express'
import { AppError } from '../lib/errors.ts'
import { logger } from '../lib/logger.ts'

type BodyParserError = { type?: string; status?: number }

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`))
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof AppError) {
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details },
      requestId: req.id,
    })
    return
  }

  // Errors raised by express.json() before a route runs.
  const bodyError = error as BodyParserError | undefined
  if (bodyError?.type === 'entity.parse.failed') {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON.' },
      requestId: req.id,
    })
    return
  }
  if (bodyError?.type === 'entity.too.large') {
    res.status(413).json({
      error: { code: 'VALIDATION_ERROR', message: 'Request body is too large.' },
      requestId: req.id,
    })
    return
  }

  // Do not leak internal error details or stack traces to clients.
  logger.error({ err: error, requestId: req.id }, 'Unhandled error')
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    requestId: req.id,
  })
}
