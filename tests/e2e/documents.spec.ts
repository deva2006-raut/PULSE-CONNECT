import { test, expect } from './support/fixtures.ts'
import { E2E_API_BASE, roleStorageState } from './support/config.ts'
import { enterWorkspace, getAccessToken, gotoNav } from './support/helpers.ts'

const SYNTHETIC_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
)

test.describe('document access restrictions', () => {
  test.use({ storageState: roleStorageState('donor'), roleSession: 'donor' })

  test('owner can see an uploaded document while another role and anonymous callers are denied', async ({
    page,
    browser,
    playwright,
  }) => {
    await enterWorkspace(page)
    const donorToken = await getAccessToken(page)
    const title = 'Synthetic E2E lab report'

    const upload = await page.request.post(
      `${E2E_API_BASE}/documents?title=${encodeURIComponent(title)}&type=OTHER`,
      {
        headers: {
          Authorization: `Bearer ${donorToken}`,
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent('synthetic-e2e-lab-report.pdf'),
        },
        data: SYNTHETIC_PDF,
      },
    )
    expect(upload.status()).toBe(201)
    const uploaded = (await upload.json()) as { document: { id: string; title: string } }
    const documentId = uploaded.document.id
    const displayTitle = uploaded.document.title
    expect(documentId).toBeTruthy()

    await gotoNav(page, 'Documents')
    await expect(page.getByRole('heading', { name: 'Secure medical documents' })).toBeVisible()
    await expect(page.getByText(displayTitle).first()).toBeVisible()

    const patientContext = await browser.newContext({ storageState: roleStorageState('patient') })
    try {
      const patientPage = await patientContext.newPage()
      await enterWorkspace(patientPage)
      await gotoNav(patientPage, 'Documents')
      await expect(patientPage.getByRole('heading', { name: 'Secure medical documents' })).toBeVisible()
      await expect(
        patientPage.getByText('No documents are currently shared with you or your active facility.'),
      ).toBeVisible()
      await expect(patientPage.getByText(displayTitle)).toHaveCount(0)

      const patientToken = await getAccessToken(patientPage)
      const detail = await patientPage.request.get(`${E2E_API_BASE}/documents/${documentId}`, {
        headers: { Authorization: `Bearer ${patientToken}` },
      })
      expect(detail.status()).toBe(404)
      const content = await patientPage.request.get(`${E2E_API_BASE}/documents/${documentId}/content`, {
        headers: { Authorization: `Bearer ${patientToken}` },
      })
      expect(content.status()).toBe(404)
    } finally {
      // Preserve the rotated patient refresh cookie for later tests in this run.
      await patientContext.storageState({ path: roleStorageState('patient') })
      await patientContext.close()
    }

    const anonymous = await playwright.request.newContext()
    try {
      const denied = await anonymous.get(`${E2E_API_BASE}/documents/${documentId}`)
      expect(denied.status()).toBe(401)
    } finally {
      await anonymous.dispose()
    }
  })
})
