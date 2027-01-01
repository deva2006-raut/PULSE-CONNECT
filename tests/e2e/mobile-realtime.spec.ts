import { test, expect, type Page, type Route } from '@playwright/test'

const API_BASE = 'http://127.0.0.1:4010/api/v1'
const WS_PATTERN = /^ws:\/\/127\.0\.0\.1:4010\/api\/v1\/realtime\/ws/
const WEB_ORIGIN = 'http://127.0.0.1:4173'
const MOBILE_WIDTHS = [320, 360, 390, 430] as const
const HEIGHT = 844

const CORS_HEADERS = {
  'access-control-allow-origin': WEB_ORIGIN,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'Authorization, Content-Type',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'content-type': 'application/json',
}

const MOCK_USER = {
  id: 'mock-patient',
  fullName: '[DEMO] Synthetic Patient',
  email: 'patient@demo.pulse-connect.example',
  phone: null,
  status: 'ACTIVE',
  roles: ['PATIENT'],
  permissions: [],
  createdAt: '2026-01-01T00:00:00.000Z',
}

const PREFERENCES = {
  preferences: {
    inAppEnabled: true,
    pushEnabled: false,
    emailEnabled: false,
    smsEnabled: false,
    operationalAlerts: true,
    supported: { inApp: true, operationalAlerts: true, push: false, email: false, sms: false },
    pushProvider: { status: 'NOT_CONFIGURED', provider: 'none', message: 'Push delivery is not configured.' },
    updatedAt: null,
  },
}

type TicketMode = 'live' | 'reconnecting' | 'unavailable'

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, headers: CORS_HEADERS, body: JSON.stringify(body) })
}

async function mockApi(
  page: Page,
  options: { ticket: TicketMode; heartbeatMs?: number },
): Promise<void> {
  let ticketRequests = 0
  await page.route(`${API_BASE}/**`, async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS_HEADERS })
      return
    }
    const path = new URL(request.url()).pathname.replace('/api/v1', '')
    if (path === '/auth/refresh') {
      await fulfillJson(route, { accessToken: 'mock-access-token' })
      return
    }
    if (path === '/auth/me') {
      await fulfillJson(route, { user: MOCK_USER })
      return
    }
    if (path === '/notifications') {
      await fulfillJson(route, { items: [], unreadCount: 0 })
      return
    }
    if (path === '/notifications/preferences') {
      await fulfillJson(route, PREFERENCES)
      return
    }
    if (path === '/realtime/ticket') {
      ticketRequests += 1
      if (options.ticket === 'unavailable') {
        await fulfillJson(
          route,
          { error: { code: 'REALTIME_UNAVAILABLE', message: 'Realtime is unavailable.' } },
          503,
        )
        return
      }
      if (options.ticket === 'reconnecting' && ticketRequests > 1) {
        await fulfillJson(
          route,
          { error: { code: 'REALTIME_RETRY_FAILED', message: 'Realtime retry failed.' } },
          500,
        )
        return
      }
      await fulfillJson(route, {
        ticket: `mock-ticket-${ticketRequests}`,
        path: '/api/v1/realtime/ws',
        heartbeatMs: options.heartbeatMs ?? 30_000,
      })
      return
    }
    await fulfillJson(route, {})
  })
}

async function mockLiveSocket(page: Page): Promise<void> {
  await page.routeWebSocket(WS_PATTERN, ws => {
    // Ignore client pings so a fast-forwarded clock can reach the stale timeout without a pong resetting lastSyncAt.
    ws.onMessage(() => undefined)
    ws.send(JSON.stringify({ type: 'ready', heartbeatMs: 300_000 }))
  })
}

async function openWorkspace(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: HEIGHT })
  await page.goto('/')
  const open = page.getByRole('button', { name: 'Open workspace' })
  await expect(open).toBeVisible()
  await open.click()
  await expect(page.getByRole('heading', { level: 1, name: /Welcome/ })).toBeVisible()
}

async function expectMobileTopbar(
  page: Page,
  options: { compactText: string; accessibleLabel: string },
): Promise<void> {
  const indicator = page.locator('.topbar .mobile-realtime-status')
  const status = page.getByRole('status', { name: options.accessibleLabel, exact: true })

  for (const width of MOBILE_WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT })
    await expect(status, `Realtime status at ${width}px should be accessible`).toBeVisible()
    await expect(indicator).toHaveText(options.compactText)
    const title = await indicator.getAttribute('title')
    expect(title, `Full status text should stay in the title attribute at ${width}px`).toContain(
      options.accessibleLabel,
    )

    const metrics = await page.evaluate(() => {
      const doc = document.documentElement
      const body = document.body
      const indicatorElement = document.querySelector('.topbar .mobile-realtime-status')
      const rect = indicatorElement?.getBoundingClientRect()
      return {
        innerWidth: window.innerWidth,
        docScrollWidth: doc.scrollWidth,
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        indicator: rect
          ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
          : null,
      }
    })

    expect(metrics.docScrollWidth, `Document scrollWidth at ${width}px`).toBeLessThanOrEqual(
      metrics.innerWidth + 1,
    )
    expect(metrics.bodyScrollWidth, `Body scrollWidth at ${width}px`).toBeLessThanOrEqual(
      metrics.innerWidth + 1,
    )
    expect(metrics.bodyScrollWidth, `Body client width at ${width}px`).toBeLessThanOrEqual(
      metrics.bodyClientWidth + 1,
    )
    expect(metrics.indicator, `Status indicator bounds at ${width}px`).not.toBeNull()
    expect(metrics.indicator!.width).toBeGreaterThan(0)
    expect(metrics.indicator!.height).toBeGreaterThan(0)
    expect(metrics.indicator!.left).toBeGreaterThanOrEqual(0)
    expect(metrics.indicator!.right).toBeLessThanOrEqual(width + 0.5)
    expect(metrics.indicator!.top).toBeGreaterThanOrEqual(0)
    expect(metrics.indicator!.bottom).toBeLessThanOrEqual(HEIGHT)

    await expect(page.locator('.topbar .data-pill')).toBeHidden()
    await expect(page.locator('.topbar .stale-note')).toBeHidden()
    await expect(page.locator('.topbar .crumbs-prefix')).toBeHidden()
  }
}

test.describe('mobile realtime status topbar', () => {
  test('normal live state fits 320, 360, 390 and 430px and keeps the desktop pill', async ({ page }) => {
    await mockApi(page, { ticket: 'live' })
    await mockLiveSocket(page)
    await openWorkspace(page)

    const indicator = page.locator('.topbar .mobile-realtime-status')
    await expect(indicator).toHaveText('Live')
    await expectMobileTopbar(page, {
      compactText: 'Live',
      accessibleLabel: 'Live updates connected',
    })

    await page.setViewportSize({ width: 1024, height: 900 })
    await expect(page.locator('.topbar .data-pill')).toBeVisible()
    await expect(page.locator('.topbar .data-pill')).toHaveText('Live updates connected')
    await expect(page.locator('.topbar .stale-note')).toBeHidden()
    await expect(indicator).toBeHidden()
    await expect(page.locator('.topbar .crumbs')).toContainText('Workspace')
  })

  test('offline state fits mobile widths and preserves the full explanation', async ({ page }) => {
    await mockApi(page, { ticket: 'live' })
    await mockLiveSocket(page)
    await openWorkspace(page)
    await expect(page.locator('.topbar .mobile-realtime-status')).toHaveText('Live')

    await page.context().setOffline(true)

    const label = 'Offline · showing last data. Data may be out of date. Refreshing after reconnect.'
    await expectMobileTopbar(page, { compactText: 'Offline', accessibleLabel: label })
  })

  test('reconnecting state fits mobile widths and preserves the full explanation', async ({ page }) => {
    await mockApi(page, { ticket: 'reconnecting' })
    await page.routeWebSocket(WS_PATTERN, ws => {
      ws.onMessage(() => undefined)
      ws.close()
    })
    await openWorkspace(page)

    const label = 'Reconnecting… showing last data. Data may be out of date. Refreshing after reconnect.'
    await expectMobileTopbar(page, { compactText: 'Reconnecting', accessibleLabel: label })
  })

  test('unavailable state fits mobile widths and preserves the full explanation', async ({ page }) => {
    await mockApi(page, { ticket: 'unavailable' })
    await openWorkspace(page)

    const label = 'Live updates unavailable. Data may be out of date. Refreshing after reconnect.'
    await expectMobileTopbar(page, { compactText: 'Unavailable', accessibleLabel: label })
  })

  test('stale timeout state fits mobile widths and returns to the full desktop layout', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T12:00:00.000Z') })
    await mockApi(page, { ticket: 'live', heartbeatMs: 300_000 })
    await mockLiveSocket(page)
    await openWorkspace(page)
    await expect(page.locator('.topbar .mobile-realtime-status')).toHaveText('Live')

    await page.clock.fastForward(106_000)

    const label = 'Live · stale data. Data may be out of date. Refreshing after reconnect.'
    await expectMobileTopbar(page, { compactText: 'Stale', accessibleLabel: label })

    await page.setViewportSize({ width: 1024, height: 900 })
    await expect(page.locator('.topbar .data-pill')).toBeVisible()
    await expect(page.locator('.topbar .data-pill')).toHaveText('Live · stale data')
    await expect(page.locator('.topbar .stale-note')).toBeVisible()
    await expect(page.locator('.topbar .stale-note')).toHaveText(
      'Data may be out of date. Refreshing after reconnect.',
    )
    await expect(page.locator('.topbar .mobile-realtime-status')).toBeHidden()
  })
})
