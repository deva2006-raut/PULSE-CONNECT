import type { Request, Response } from 'express'
import { env } from '../config/env.ts'

export const REFRESH_COOKIE_NAME = 'pulse_refresh'
const REFRESH_COOKIE_PATH = '/api/v1/auth'

function cookieOptions() {
  return {
    httpOnly: true,
    // Secure cookies need HTTPS. Local development and tests run on plain HTTP.
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: REFRESH_COOKIE_PATH,
  }
}

/** Reads one cookie value from the raw Cookie header without extra dependencies. */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    if (part.slice(0, index).trim() === name) {
      const raw = part.slice(index + 1).trim()
      try {
        return decodeURIComponent(raw)
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE_NAME, token, { ...cookieOptions(), expires: expiresAt })
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions())
}
