import { Router } from 'express'
import { openApiDocument } from '../docs/openapi.ts'

export const docsRouter = Router()

docsRouter.get('/', (_req, res) => {
  res.json(openApiDocument)
})
