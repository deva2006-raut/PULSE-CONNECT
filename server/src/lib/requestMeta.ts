import type { Request } from 'express'
import { hashIp } from './tokens.ts'

export interface RequestMeta {
  ipHash: string | null
  userAgent: string | null
  traceId: string | null
}

/** Safe request metadata for audit rows: hashed IP, truncated user agent, trace ID. */
export function requestMeta(req: Request): RequestMeta {
  return {
    ipHash: hashIp(req.ip),
    userAgent: req.header('user-agent')?.slice(0, 255) ?? null,
    traceId: req.id,
  }
}
