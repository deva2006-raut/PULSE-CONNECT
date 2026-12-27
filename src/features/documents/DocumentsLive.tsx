import { useCallback, useEffect, useState } from 'react'
import { API_BASE_URL, ApiError, apiFetch, getAccessToken, type UserPublic } from '../../api/client.ts'
import { errorText, formatDate, label } from '../../api/format.ts'

interface DocumentDto {
  id: string
  ownerId: string
  type: string
  title: string
  description: string | null
  status: string
  version: number
  mimeType: string
  sizeBytes: number
  encryptedAtRest: boolean
  storageProvider: string
  classification: { type: string; source: string | null; confidence: number | null }
  retentionUntil: string
  retentionExpired: boolean
  error: { code: string; message: string } | null
  attemptCount: number
  lastProcessedAt: string | null
  deletedAt: string | null
  createdAt: string
  updatedAt: string
  access?: { role: string; canManage: boolean; sharedVia?: unknown; shareExpiresAt?: string | null }
}

interface ExtractionDto {
  available: boolean
  version: number
  ocrStatus: string
  ocrProvider: string
  ocrError: string | null
  textLength: number
  text: string | null
  textLabel: string | null
  structuredFields: StructuredFields | null
  summary: { text: string; generatedBy: string; providerStatus: string; label: string; limitations: string[] } | null
  limitations: string[]
}

interface DocumentStatus {
  ocr: { status: string; configured: boolean; provider: string; message: string }
  summary: { status: string; provider: string; message: string; version: string }
  storage: { provider: string; encryptedAtRest: boolean; publicUrls: boolean; message: string }
  maxUploadBytes: number
  retentionDays: number
  shareMaxDays: number
  allowedMimeTypes: string[]
  documentTypes: string[]
  limitations: string[]
}

interface DetailResponse {
  document: DocumentDto
  extraction: ExtractionDto
  access: { role: string; canManage: boolean }
  limitations: string[]
}

interface ShareDto {
  id: string
  target: { kind: 'USER'; userId?: string } | { kind: 'FACILITY'; facilityKind?: string | null; facilityId?: string | null }
  consentVersion: string
  expiresAt: string
  revokedAt: string | null
  active: boolean
  createdAt: string
}

interface AccessLogItem {
  id: string
  action: string
  outcome: string
  actorRole: string | null
  createdAt: string
}

interface StructuredFieldState {
  value: string | null
  present: boolean
  uncertain: boolean
}

interface StructuredTest {
  name: string
  value: string
  unit: string | null
  referenceRange: string | null
  uncertain: boolean
}

interface StructuredFields {
  version?: string
  documentDate?: StructuredFieldState
  issuingFacility?: StructuredFieldState
  reportType?: StructuredFieldState
  tests?: StructuredTest[]
  fields?: Array<{ label: string; value: string; unit?: string | null; referenceRange?: string | null; uncertain?: boolean }>
  missingFields?: string[]
  uncertainFields?: string[]
  disclaimer?: string
}

interface ProcessingEntry {
  version: number
  ocrStatus: string
  ocrProvider: string
  ocrError: string | null
  textLength: number
  createdAt: string
}

interface ProcessingData {
  status: string
  version: number
  attemptCount: number
  error: { code: string; message: string } | null
  retryable: boolean
  lastProcessedAt: string | null
  history: ProcessingEntry[]
}

function StructuredFieldsView({ data }: { data: StructuredFields }) {
  const top = (name: string, state: StructuredFieldState | undefined) => (
    <span style={{ marginRight: 14, display: 'inline-block' }}>
      <strong>{name}:</strong> {state && state.present && state.value ? state.value : 'not found'}
      {state?.uncertain ? ' (uncertain)' : ''}
    </span>
  )
  const tests = data.tests ?? []
  const fields = data.fields ?? []
  return (
    <div style={{ marginTop: 10 }}>
      <p className="live-muted" style={{ marginBottom: 4 }}>Structured fields (pattern-based suggestions from extracted text, not clinical decisions):</p>
      <div style={{ fontSize: 13 }}>
        {top('Document date', data.documentDate)}
        {top('Issuing facility', data.issuingFacility)}
        {top('Report type', data.reportType)}
      </div>
      {tests.length > 0 && (
        <div className="live-table-wrap" style={{ marginTop: 8 }}>
          <table className="live-table">
            <thead><tr><th>Test</th><th>Reported value</th><th>Unit</th><th>Reference range</th><th>Quality</th></tr></thead>
            <tbody>
              {tests.map((test, index) => (
                <tr key={`${test.name}-${index}`}>
                  <td>{test.name}</td>
                  <td>{test.value}</td>
                  <td>{test.unit ?? 'not stated'}</td>
                  <td>{test.referenceRange ?? 'not stated'}</td>
                  <td><span className={`live-chip ${test.uncertain ? 'warn' : 'ok'}`}>{test.uncertain ? 'VERIFY' : 'EXPLICIT'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fields.length > 0 && (
        <div className="live-table-wrap" style={{ marginTop: 8 }}>
          <table className="live-table">
            <thead><tr><th>Field</th><th>Value</th><th>Unit</th><th>Reference range</th><th>Quality</th></tr></thead>
            <tbody>
              {fields.map((field, index) => (
                <tr key={`${field.label}-${index}`}>
                  <td>{field.label}</td>
                  <td>{field.value}</td>
                  <td>{field.unit ?? 'not stated'}</td>
                  <td>{field.referenceRange ?? 'not stated'}</td>
                  <td><span className={`live-chip ${field.uncertain ? 'warn' : 'ok'}`}>{field.uncertain ? 'VERIFY' : 'EXPLICIT'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(data.missingFields?.length ?? 0) > 0 && (
        <p className="live-note" style={{ marginTop: 6 }}>Missing fields: {data.missingFields?.join(', ')}</p>
      )}
      {(data.uncertainFields?.length ?? 0) > 0 && (
        <p className="live-note" style={{ marginTop: 4 }}>Uncertain fields (verify against the original): {data.uncertainFields?.join(', ')}</p>
      )}
      {data.disclaimer && <p className="live-note" style={{ marginTop: 4 }}>{data.disclaimer}</p>}
    </div>
  )
}

const STATUS_LABEL: Record<string, string> = {
  UPLOADED: 'Uploaded',
  PROCESSING: 'Processing',
  PROCESSED: 'Processed',
  PROCESSED_NO_OCR: 'Processed · OCR not configured',
  FAILED: 'Processing failed',
  QUARANTINED: 'Quarantined',
  DELETED: 'Deleted',
}

async function uploadRequest(path: string, file: File, headers: Record<string, string>): Promise<{ document: DocumentDto; extraction: ExtractionDto }> {
  const token = getAccessToken()
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': file.type,
      'X-File-Name': encodeURIComponent(file.name),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: file,
  })
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok) {
    const body = payload as { error?: { code?: string; message?: string; details?: unknown } } | null
    throw new ApiError(response.status, body?.error?.code ?? 'REQUEST_FAILED', body?.error?.message ?? `Upload failed with status ${response.status}.`, body?.error?.details)
  }
  return payload as { document: DocumentDto; extraction: ExtractionDto }
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function chipClass(status: string): string {
  if (status === 'PROCESSED') return 'ok'
  if (status === 'FAILED' || status === 'QUARANTINED') return 'bad'
  if (status === 'PROCESSED_NO_OCR' || status === 'DELETED') return 'warn'
  return ''
}

export default function DocumentsLive({ user }: { user: UserPublic }) {
  const canManage = user.permissions.includes('documents.manage.own')
  const canRead = user.permissions.includes('documents.read')

  const [status, setStatus] = useState<DocumentStatus | null>(null)
  const [own, setOwn] = useState<DocumentDto[]>([])
  const [shared, setShared] = useState<DocumentDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filterType, setFilterType] = useState('')
  const [filterStatus, setFilterStatus] = useState('')

  const [file, setFile] = useState<File | null>(null)
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadType, setUploadType] = useState('OTHER')
  const [uploadDescription, setUploadDescription] = useState('')

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<DetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [shares, setShares] = useState<ShareDto[]>([])
  const [logs, setLogs] = useState<AccessLogItem[]>([])
  const [versions, setVersions] = useState<Array<{ id: string; version: number; mimeType: string; sizeBytes: number; createdAt: string; note: string | null }>>([])
  const [processing, setProcessing] = useState<ProcessingData | null>(null)
  const [versionFile, setVersionFile] = useState<File | null>(null)
  const [versionNote, setVersionNote] = useState('')

  const [shareKind, setShareKind] = useState<'USER' | 'FACILITY'>('USER')
  const [shareTargetId, setShareTargetId] = useState('')
  const [shareTargetFacilityKind, setShareTargetFacilityKind] = useState('HOSPITAL')
  const [shareExpiresInDays, setShareExpiresInDays] = useState('7')
  const [shareConsent, setShareConsent] = useState(false)

  const loadLists = useCallback(async () => {
    if (!canManage && !canRead) return
    setLoading(true)
    setError(null)
    try {
      const ownParams = new URLSearchParams({ limit: '25' })
      if (filterType) ownParams.set('type', filterType)
      if (filterStatus) ownParams.set('status', filterStatus)
      const sharedParams = new URLSearchParams({ limit: '25' })
      if (filterType) sharedParams.set('type', filterType)
      const [statusResult, ownResult, sharedResult] = await Promise.all([
        apiFetch<{ status: DocumentStatus }>('/documents/status'),
        canManage ? apiFetch<{ items: DocumentDto[] }>(`/documents?${ownParams.toString()}`) : Promise.resolve({ items: [] as DocumentDto[] }),
        canRead ? apiFetch<{ items: DocumentDto[] }>(`/documents/shared?${sharedParams.toString()}`) : Promise.resolve({ items: [] as DocumentDto[] }),
      ])
      setStatus(statusResult.status)
      setOwn(ownResult.items)
      setShared(sharedResult.items)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [canManage, canRead, filterType, filterStatus])

  useEffect(() => {
    void loadLists()
  }, [loadLists])

  const openDetail = useCallback(async (id: string) => {
    setSelectedId(id)
    setDetailLoading(true)
    setDetailError(null)
    setActionError(null)
    setNotice(null)
    setShares([])
    setLogs([])
    setVersions([])
    setProcessing(null)
    setVersionFile(null)
    setVersionNote('')
    try {
      const result = await apiFetch<DetailResponse>(`/documents/${id}`)
      setDetail(result)
      const statusResult = await apiFetch<{ processing: ProcessingData }>(`/documents/${id}/status`)
      setProcessing(statusResult.processing)
      if (result.access.canManage) {
        const [shareResult, logResult, versionResult] = await Promise.all([
          apiFetch<{ items: ShareDto[] }>(`/documents/${id}/shares`),
          apiFetch<{ items: AccessLogItem[] }>(`/documents/${id}/access-log?limit=20`),
          apiFetch<{ items: Array<{ id: string; version: number; mimeType: string; sizeBytes: number; createdAt: string; note: string | null }> }>(`/documents/${id}/versions`),
        ])
        setShares(shareResult.items)
        setLogs(logResult.items)
        setVersions(versionResult.items)
      }
    } catch (err) {
      setDetail(null)
      setDetailError(errorText(err))
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const refreshAll = async () => {
    await loadLists()
    if (selectedId) await openDetail(selectedId)
  }

  const submitUpload = async () => {
    setActionError(null)
    setNotice(null)
    if (!file) {
      setActionError('Choose a PDF, PNG or JPEG file first.')
      return
    }
    const params = new URLSearchParams()
    if (uploadTitle.trim()) params.set('title', uploadTitle.trim())
    if (uploadType) params.set('type', uploadType)
    if (uploadDescription.trim()) params.set('description', uploadDescription.trim())
    setBusy(true)
    try {
      const result = await uploadRequest(`/documents?${params.toString()}`, file, {})
      setNotice(
        result.document.status === 'PROCESSED_NO_OCR'
          ? 'File stored encrypted. OCR is NOT_CONFIGURED, so no text was extracted. You can retry later when a provider is configured.'
          : result.document.status === 'FAILED'
            ? `File stored encrypted, but processing failed: ${result.document.error?.message ?? 'unknown error'}`
            : 'File stored encrypted, classified and processed. Verify every extracted value against the original document.',
      )
      setFile(null)
      setUploadTitle('')
      setUploadDescription('')
      await loadLists()
      await openDetail(result.document.id)
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const submitVersion = async () => {
    if (!selectedId) return
    setActionError(null)
    setNotice(null)
    if (!versionFile) {
      setActionError('Choose a PDF, PNG or JPEG file for the new version.')
      return
    }
    const params = new URLSearchParams()
    if (versionNote.trim()) params.set('note', versionNote.trim())
    setBusy(true)
    try {
      const result = await uploadRequest(`/documents/${selectedId}/versions?${params.toString()}`, versionFile, {})
      setNotice(
        result.document.status === 'PROCESSED_NO_OCR'
          ? 'New version stored encrypted. OCR is NOT_CONFIGURED, so no text was extracted. Earlier versions are kept in history.'
          : result.document.status === 'FAILED'
            ? `New version stored encrypted, but processing failed: ${result.document.error?.message ?? 'unknown error'}`
            : 'New version stored encrypted and processed. Earlier versions are kept in history.',
      )
      setVersionFile(null)
      setVersionNote('')
      await refreshAll()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const retrySelected = async () => {
    if (!selectedId) return
    setBusy(true)
    setActionError(null)
    setNotice(null)
    try {
      await apiFetch(`/documents/${selectedId}/retry`, { method: 'POST' })
      setNotice('Processing retried. Attempt count increased and the status reflects the latest provider result.')
      await refreshAll()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const deleteSelected = async () => {
    if (!selectedId || !detail) return
    if (!window.confirm('Delete this document? Encrypted file bytes and active shares are removed. Metadata and audit logs are kept.')) return
    setBusy(true)
    setActionError(null)
    setNotice(null)
    try {
      const result = await apiFetch<{ versionsRemoved: number; sharesRevoked: number }>(`/documents/${selectedId}`, { method: 'DELETE', body: {} })
      setNotice(`Document deleted. ${result.versionsRemoved} stored file version(s) removed; ${result.sharesRevoked} active share(s) revoked. Metadata and audit records kept.`)
      setSelectedId(null)
      setDetail(null)
      await loadLists()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const downloadSelected = async () => {
    if (!selectedId) return
    setActionError(null)
    try {
      const token = getAccessToken()
      const response = await fetch(`${API_BASE_URL}/documents/${selectedId}/content`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!response.ok) throw new Error(`Download failed with status ${response.status}.`)
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = detail?.document.title ?? 'document'
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Download failed.')
    }
  }

  const createShare = async () => {
    if (!selectedId) return
    setActionError(null)
    setNotice(null)
    if (!shareConsent) {
      setActionError('Explicit owner consent is required before sharing a document.')
      return
    }
    if (!shareTargetId.trim()) {
      setActionError('Enter the target user ID or facility ID.')
      return
    }
    setBusy(true)
    try {
      const body: Record<string, unknown> = {
        consent: true,
        expiresInDays: Number(shareExpiresInDays) || 7,
      }
      if (shareKind === 'USER') body.sharedWithUserId = shareTargetId.trim()
      else {
        body.sharedWithFacilityKind = shareTargetFacilityKind
        body.sharedWithFacilityId = shareTargetId.trim()
      }
      await apiFetch(`/documents/${selectedId}/share`, { method: 'POST', body })
      setNotice('Share granted. Access is limited to the target for the chosen period and can be revoked at any time.')
      setShareTargetId('')
      setShareConsent(false)
      await refreshAll()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const revokeShare = async (shareId: string) => {
    if (!selectedId) return
    setBusy(true)
    setActionError(null)
    try {
      await apiFetch(`/documents/${selectedId}/shares/${shareId}`, { method: 'DELETE' })
      setNotice('Share revoked. The target can no longer access this document.')
      await refreshAll()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (!canManage && !canRead) {
    return (
      <div className="state-box">
        <strong>Document intelligence is not available for this account</strong>
        Your role needs the documents.manage.own or documents.read permission.
      </div>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="live-card">
        <div className="live-card-head">
          <div>
            <small style={{ fontSize: 10, letterSpacing: 1.3, fontWeight: 700, color: 'var(--pc-text-muted)' }}>MILESTONE H · DOCUMENT INTELLIGENCE</small>
            <h2 style={{ marginTop: 6 }}>Secure medical documents</h2>
            <p className="live-muted" style={{ marginBottom: 0 }}>
              Private, encrypted document storage with consent-based sharing. Documents are served only through authenticated endpoints, never through public URLs. Summaries and structured fields are labelled and never diagnose, prescribe or make clinical decisions.
            </p>
          </div>
          <div className="live-head-actions">
            <span className="live-chip">ENCRYPTED AT REST</span>
            {status && <span className={`live-chip ${status.ocr.status === 'CONFIGURED' ? 'ok' : 'warn'}`}>OCR · {status.ocr.status}</span>}
            <button className="outline" type="button" onClick={() => void refreshAll()} disabled={loading}>Refresh</button>
          </div>
        </div>
        {status && (
          <div className="live-grid three" style={{ marginTop: 10 }}>
            <div className="live-stat"><small>OCR provider</small><strong style={{ fontSize: 18 }}>{status.ocr.status}</strong><em>{status.ocr.message}</em></div>
            <div className="live-stat"><small>Summary provider</small><strong style={{ fontSize: 18 }}>{status.summary.status}</strong><em>{status.summary.message}</em></div>
            <div className="live-stat"><small>Storage</small><strong style={{ fontSize: 18 }}>{status.storage.encryptedAtRest ? 'Encrypted' : 'Not encrypted'}</strong><em>Max upload {sizeText(status.maxUploadBytes)} · retention {status.retentionDays} days · share max {status.shareMaxDays} days</em></div>
          </div>
        )}
        {status && <p className="live-note">{status.limitations.slice(0, 3).join(' ')}</p>}
      </div>

      {error && <div className="state-box error"><strong>Could not load documents</strong>{error}</div>}
      {actionError && <div className="state-box error" role="alert"><strong>Action not completed</strong>{actionError}</div>}
      {notice && <div className="state-box" role="status"><strong>Document update</strong>{notice}</div>}
      {loading && own.length === 0 && shared.length === 0 && <div className="state-box" role="status"><strong>Loading documents</strong>Reading authorized document metadata...</div>}

      <div className="live-card">
        <div className="live-card-head">
          <div>
            <h3>Document library</h3>
            <p className="live-muted" style={{ marginBottom: 0 }}>Filter by category and processing status. Lists come only from authorized endpoints: your own documents and active consent shares.</p>
          </div>
          <button className="outline" type="button" onClick={() => void refreshAll()} disabled={busy}>Refresh</button>
        </div>
        <div className="live-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginTop: 10 }}>
          <label>
            <small className="live-muted">Category</small>
            <select className="select" value={filterType} onChange={event => setFilterType(event.target.value)} aria-label="Filter by category">
              <option value="">All categories</option>
              {(status?.documentTypes ?? ['LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER']).map(type => (
                <option key={type} value={type}>{label(type)}</option>
              ))}
            </select>
          </label>
          <label>
            <small className="live-muted">Processing status</small>
            <select className="select" value={filterStatus} onChange={event => setFilterStatus(event.target.value)} aria-label="Filter by processing status">
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
        </div>
      </div>

      {canManage && (
        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h3>Upload a document</h3>
              <p className="live-muted" style={{ marginBottom: 0 }}>PDF, PNG or JPEG only. File type and size are validated; malicious content and double extensions are rejected. Contents are never logged.</p>
            </div>
            <span className="live-chip">PRIVATE STORAGE</span>
          </div>
          <div className="live-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginTop: 10 }}>
            <label>
              <small className="live-muted">File</small>
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={event => setFile(event.target.files?.[0] ?? null)} aria-label="Document file" />
            </label>
            <label>
              <small className="live-muted">Document type</small>
              <select className="select" value={uploadType} onChange={event => setUploadType(event.target.value)} aria-label="Document type">
                {(status?.documentTypes ?? ['LAB_REPORT', 'PRESCRIPTION', 'DISCHARGE_SUMMARY', 'MEDICAL_CERTIFICATE', 'BLOOD_REPORT', 'OTHER']).map(type => (
                  <option key={type} value={type}>{type === 'OTHER' ? 'Auto-classify (Other)' : label(type)}</option>
                ))}
              </select>
            </label>
            <label>
              <small className="live-muted">Title (optional)</small>
              <input className="input" type="text" maxLength={160} value={uploadTitle} onChange={event => setUploadTitle(event.target.value)} placeholder="Example: Blood report December" aria-label="Document title" />
            </label>
            <label>
              <small className="live-muted">Description (optional)</small>
              <input className="input" type="text" maxLength={500} value={uploadDescription} onChange={event => setUploadDescription(event.target.value)} placeholder="Short note for your records" aria-label="Document description" />
            </label>
          </div>
          <div className="live-head-actions" style={{ marginTop: 10 }}>
            <button className="outline" type="button" onClick={() => void submitUpload()} disabled={busy || !file}>{busy ? 'Uploading...' : 'Upload document'}</button>
            <span className="live-note" style={{ margin: 0 }}>No document is shared until you create an explicit consent share.</span>
          </div>
        </div>
      )}

      <div className="live-grid two">
        {canManage && (
          <div className="live-card">
            <div className="live-card-head"><h3>My documents</h3><span className="live-chip">{own.length}</span></div>
            {own.length === 0 ? <p className="live-muted">No uploaded documents yet.</p> : (
              <div className="live-table-wrap">
                <table className="live-table" style={{ minWidth: 420 }}>
                  <thead><tr><th>Document</th><th>Type</th><th>Status</th><th>Updated</th></tr></thead>
                  <tbody>
                    {own.map(doc => (
                      <tr key={doc.id} onClick={() => void openDetail(doc.id)} style={{ cursor: 'pointer' }}>
                        <td><strong>{doc.title}</strong><small>{sizeText(doc.sizeBytes)} · v{doc.version}</small></td>
                        <td>{label(doc.type)}</td>
                        <td><span className={`live-chip ${chipClass(doc.status)}`}>{STATUS_LABEL[doc.status] ?? doc.status}</span></td>
                        <td>{formatDate(doc.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {canRead && (
          <div className="live-card">
            <div className="live-card-head"><h3>Shared with me</h3><span className="live-chip">{shared.length}</span></div>
            {shared.length === 0 ? <p className="live-muted">No documents are currently shared with you or your active facility.</p> : (
              <div className="live-table-wrap">
                <table className="live-table" style={{ minWidth: 420 }}>
                  <thead><tr><th>Document</th><th>Type</th><th>Status</th><th>Share expires</th></tr></thead>
                  <tbody>
                    {shared.map(doc => (
                      <tr key={doc.id} onClick={() => void openDetail(doc.id)} style={{ cursor: 'pointer' }}>
                        <td><strong>{doc.title}</strong><small>Shared by consent · read-only</small></td>
                        <td>{label(doc.type)}</td>
                        <td><span className={`live-chip ${chipClass(doc.status)}`}>{STATUS_LABEL[doc.status] ?? doc.status}</span></td>
                        <td>{doc.access?.shareExpiresAt ? formatDate(doc.access.shareExpiresAt) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {selectedId && (
        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h3>{detail?.document.title ?? 'Document detail'}</h3>
              {detail && (
                <p className="live-muted" style={{ marginBottom: 0 }}>
                  {label(detail.document.type)} · v{detail.document.version} · {sizeText(detail.document.sizeBytes)} · {detail.document.mimeType} · access {detail.access.role}
                </p>
              )}
            </div>
            <div className="live-head-actions">
              {detail && <span className={`live-chip ${chipClass(detail.document.status)}`}>{STATUS_LABEL[detail.document.status] ?? detail.document.status}</span>}
              {detail && <span className="live-chip">{detail.document.encryptedAtRest ? 'ENCRYPTED AT REST' : 'NOT ENCRYPTED'}</span>}
              {detail && !detail.document.deletedAt && <button className="outline" type="button" onClick={() => void downloadSelected()}>Download (audited)</button>}
              {detail?.access.canManage && (detail.document.status === 'FAILED' || detail.document.status === 'PROCESSED_NO_OCR') && (
                <button className="outline" type="button" onClick={() => void retrySelected()} disabled={busy}>Retry processing</button>
              )}
              {detail?.access.canManage && (
                <button className="outline" type="button" onClick={() => void deleteSelected()} disabled={busy}>Delete document</button>
              )}
              <button className="outline" type="button" onClick={() => { setSelectedId(null); setDetail(null); setDetailError(null) }}>Close</button>
            </div>
          </div>
          {detailLoading && <div className="state-box" role="status"><strong>Loading document</strong>Checking consent, permission and processing state...</div>}
          {detailError && <div className="state-box error"><strong>Document not available</strong>{detailError}</div>}
          {detail && !detailLoading && (
            <>
              {detail.document.error && (
                <div className="state-box warn" style={{ marginTop: 8 }}>
                  <strong>Processing notice · {detail.document.error.code}</strong>
                  {detail.document.error.message}
                  {detail.document.status === 'PROCESSED_NO_OCR' ? ' The file is stored safely; OCR was not run because no provider is configured.' : ' The stored file is safe. Retry processing when the provider is available.'}
                </div>
              )}
              <div className="live-grid three" style={{ marginTop: 10 }}>
                <div className="live-stat"><small>Classification</small><strong style={{ fontSize: 18 }}>{label(detail.document.type)}</strong><em>{detail.document.classification.source ?? '—'} · confidence {detail.document.classification.confidence ?? '—'}</em></div>
                <div className="live-stat"><small>OCR</small><strong style={{ fontSize: 18 }}>{detail.extraction.ocrStatus}</strong><em>Provider {detail.extraction.ocrProvider} · {detail.extraction.textLength} character(s)</em></div>
                <div className="live-stat"><small>Retention</small><strong style={{ fontSize: 18 }}>{detail.document.retentionExpired ? 'Expired' : formatDate(detail.document.retentionUntil)}</strong><em>Attempts {detail.document.attemptCount} · last processed {detail.document.lastProcessedAt ? formatDate(detail.document.lastProcessedAt) : '—'}</em></div>
              </div>

              {detail.extraction.summary && (
                <div className="live-grid two" style={{ marginTop: 10 }}>
                  <div className="live-stat">
                    <small>{detail.extraction.summary.generatedBy === 'DETERMINISTIC' ? 'RULE-BASED SUMMARY · NOT AI MODEL' : 'AI-GENERATED SUMMARY · VERIFY'}</small>
                    <p style={{ margin: '6px 0' }}>{detail.extraction.summary.text}</p>
                    <em>{detail.extraction.summary.label}</em>
                    {detail.extraction.summary.limitations.length > 0 && (
                      <ul className="live-note" style={{ marginTop: 8 }}>
                        {detail.extraction.summary.limitations.map((item, index) => <li key={index}>{item}</li>)}
                      </ul>
                    )}
                  </div>
                  <div className="live-stat">
                    <small>OCR text {detail.extraction.text !== null ? '(may contain recognition errors)' : ''}</small>
                    {detail.extraction.text !== null ? (
                      <>
                        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, margin: '6px 0', maxHeight: 220, overflow: 'auto' }}>{detail.extraction.text}</pre>
                        <em>{detail.extraction.textLabel}</em>
                      </>
                    ) : (
                      <em>{detail.extraction.textLabel ?? 'No OCR text is stored for this version.'}</em>
                    )}
                  </div>
                </div>
              )}

              {processing && (
                <div style={{ marginTop: 10 }}>
                  <p className="live-muted" style={{ marginBottom: 4 }}>Processing status and history (metadata only):</p>
                  <div className="live-head-actions">
                    <span className={`live-chip ${chipClass(processing.status)}`}>{STATUS_LABEL[processing.status] ?? processing.status}</span>
                    <span className="live-chip">ATTEMPTS {processing.attemptCount}</span>
                    <span className={`live-chip ${processing.retryable ? 'warn' : ''}`}>{processing.retryable ? 'RETRY ALLOWED (OWNER)' : 'NOT RETRYABLE'}</span>
                    {processing.error && <span className="live-chip bad">{processing.error.code}</span>}
                  </div>
                  {processing.history.length > 0 && (
                    <div className="live-table-wrap" style={{ marginTop: 8 }}>
                      <table className="live-table">
                        <thead><tr><th>Version</th><th>OCR status</th><th>Provider</th><th>Characters</th><th>Processed</th></tr></thead>
                        <tbody>
                          {processing.history.map((entry, index) => (
                            <tr key={`${entry.version}-${entry.createdAt}-${index}`}>
                              <td>v{entry.version}</td>
                              <td><span className={`live-chip ${entry.ocrStatus === 'SUCCEEDED' ? 'ok' : entry.ocrStatus === 'FAILED' ? 'bad' : 'warn'}`}>{entry.ocrStatus}</span>{entry.ocrError ? <small>{entry.ocrError}</small> : null}</td>
                              <td>{entry.ocrProvider || 'none'}</td>
                              <td>{entry.textLength}</td>
                              <td>{formatDate(entry.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {detail.extraction.structuredFields && (
                <StructuredFieldsView data={detail.extraction.structuredFields} />
              )}

              {detail.extraction.limitations.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <p className="live-muted" style={{ marginBottom: 4 }}>Limitations</p>
                  <ul className="live-note" style={{ margin: 0 }}>
                    {detail.extraction.limitations.map((item, index) => <li key={index}>{item}</li>)}
                  </ul>
                </div>
              )}

              {detail.access.canManage && (
                <>
                  <div style={{ marginTop: 14 }}>
                    <div className="live-card-head"><h3>Upload new version</h3><span className="live-chip">HISTORY KEPT</span></div>
                    <p className="live-note">Adds a new encrypted version and reprocesses it. Older versions stay in history; only the latest version is shown as current.</p>
                    <div className="live-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
                      <label>
                        <small className="live-muted">New version file (PDF, PNG, JPEG)</small>
                        <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={event => setVersionFile(event.target.files?.[0] ?? null)} aria-label="New version file" />
                      </label>
                      <label>
                        <small className="live-muted">Version note (optional)</small>
                        <input className="input" type="text" maxLength={300} value={versionNote} onChange={event => setVersionNote(event.target.value)} placeholder="Example: corrected report" aria-label="Version note" />
                      </label>
                    </div>
                    <div className="live-head-actions" style={{ marginTop: 8 }}>
                      <button className="outline" type="button" onClick={() => void submitVersion()} disabled={busy || !versionFile}>{busy ? 'Uploading...' : 'Upload version'}</button>
                    </div>
                  </div>

                  <div style={{ marginTop: 14 }}>
                    <div className="live-card-head"><h3>Consent-based sharing</h3><span className="live-chip">EXPLICIT CONSENT REQUIRED</span></div>
                    <p className="live-note">Share with a specific user ID or an active facility. The target also needs the documents.read permission; every access is logged. Apply the minimum access needed and revoke when no longer required.</p>
                    <div className="live-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                      <label>
                        <small className="live-muted">Share with</small>
                        <select className="select" value={shareKind} onChange={event => setShareKind(event.target.value as 'USER' | 'FACILITY')} aria-label="Share target kind">
                          <option value="USER">Specific user</option>
                          <option value="FACILITY">Facility (staff with access)</option>
                        </select>
                      </label>
                      {shareKind === 'FACILITY' && (
                        <label>
                          <small className="live-muted">Facility kind</small>
                          <select className="select" value={shareTargetFacilityKind} onChange={event => setShareTargetFacilityKind(event.target.value)} aria-label="Facility kind">
                            <option value="HOSPITAL">Hospital</option>
                            <option value="BLOOD_BANK">Blood bank</option>
                          </select>
                        </label>
                      )}
                      <label>
                        <small className="live-muted">{shareKind === 'USER' ? 'User ID (UUID)' : 'Facility ID (UUID)'}</small>
                        <input className="input" type="text" value={shareTargetId} onChange={event => setShareTargetId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
                      </label>
                      <label>
                        <small className="live-muted">Expires in days</small>
                        <input className="input" type="number" min={1} max={status?.shareMaxDays ?? 365} value={shareExpiresInDays} onChange={event => setShareExpiresInDays(event.target.value)} />
                      </label>
                    </div>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                      <input type="checkbox" checked={shareConsent} onChange={event => setShareConsent(event.target.checked)} />
                      <span className="live-note" style={{ margin: 0 }}>I consent to sharing this document with the selected target for the chosen period. I can revoke this consent at any time.</span>
                    </label>
                    <div className="live-head-actions" style={{ marginTop: 8 }}>
                      <button className="outline" type="button" onClick={() => void createShare()} disabled={busy || !shareConsent}>Grant share</button>
                    </div>
                    {shares.length > 0 && (
                      <div className="live-table-wrap" style={{ marginTop: 10 }}>
                        <table className="live-table">
                          <thead><tr><th>Target</th><th>Expires</th><th>Status</th><th>Action</th></tr></thead>
                          <tbody>
                            {shares.map(share => (
                              <tr key={share.id}>
                                <td>{share.target.kind === 'USER' ? `User ${share.target.userId ?? ''}` : `${label(String(share.target.facilityKind ?? ''))} ${share.target.facilityId ?? ''}`}<small>Consent {share.consentVersion}</small></td>
                                <td>{formatDate(share.expiresAt)}</td>
                                <td><span className={`live-chip ${share.active ? 'ok' : 'warn'}`}>{share.active ? 'ACTIVE' : 'REVOKED/EXPIRED'}</span></td>
                                <td>{share.active && <button className="outline" type="button" onClick={() => void revokeShare(share.id)} disabled={busy}>Revoke</button>}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="live-grid two" style={{ marginTop: 14 }}>
                    <div>
                      <p className="live-muted" style={{ marginBottom: 4 }}>Version history</p>
                      {versions.length === 0 ? <p className="live-note">No version rows available.</p> : (
                        <div className="live-table-wrap">
                          <table className="live-table">
                            <thead><tr><th>Version</th><th>File</th><th>Uploaded</th></tr></thead>
                            <tbody>
                              {versions.map(version => (
                                <tr key={version.id}><td>v{version.version}</td><td>{version.mimeType}<small>{sizeText(version.sizeBytes)}</small></td><td>{formatDate(version.createdAt)}</td></tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="live-muted" style={{ marginBottom: 4 }}>Access and audit log (metadata only; contents never logged)</p>
                      {logs.length === 0 ? <p className="live-note">No access entries available.</p> : (
                        <div className="live-table-wrap">
                          <table className="live-table">
                            <thead><tr><th>Action</th><th>Outcome</th><th>Actor role</th><th>Time</th></tr></thead>
                            <tbody>
                              {logs.map(entry => (
                                <tr key={entry.id}>
                                  <td>{label(entry.action)}</td>
                                  <td><span className={`live-chip ${entry.outcome === 'ALLOWED' ? 'ok' : 'bad'}`}>{entry.outcome}</span></td>
                                  <td>{entry.actorRole ? label(entry.actorRole) : '—'}</td>
                                  <td>{formatDate(entry.createdAt)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
