import { useState } from 'react'
import { Alert, Switch, TextInput, View } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi, useNetworkStatus } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader, SectionHeader } from '../../components/ui/Screen'
import { errorText, formatDate, label } from '../../utils/format'

// Android view of Document Intelligence (Milestone H).
// All data comes from authenticated document endpoints; no public URL exists.
// Secure upload uses the system document picker and validates type and size
// before sending raw bytes to the private upload endpoint.

interface DocumentDto {
  id: string
  type: string
  title: string
  status: string
  version: number
  mimeType: string
  sizeBytes: number
  encryptedAtRest: boolean
  error: { code: string; message: string } | null
  attemptCount: number
  retentionUntil: string
  retentionExpired: boolean
  createdAt: string
  updatedAt: string
  access?: { role: string; canManage: boolean; shareExpiresAt?: string | null }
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

interface DetailResponse {
  document: DocumentDto
  extraction: ExtractionDto
  access: { role: string; canManage: boolean }
  limitations: string[]
}

interface ShareDto {
  id: string
  target: { kind: 'USER'; userId?: string } | { kind: 'FACILITY'; facilityKind?: string | null; facilityId?: string | null }
  expiresAt: string
  active: boolean
}

interface StructuredFieldState {
  value: string | null
  present: boolean
  uncertain: boolean
}

interface StructuredFields {
  documentDate?: StructuredFieldState
  issuingFacility?: StructuredFieldState
  reportType?: StructuredFieldState
  tests?: Array<{ name: string; value: string; unit: string | null; referenceRange: string | null; uncertain: boolean }>
  fields?: Array<{ label: string; value: string; unit?: string | null; referenceRange?: string | null; uncertain?: boolean }>
  missingFields?: string[]
  uncertainFields?: string[]
  disclaimer?: string
}

interface ProcessingData {
  status: string
  version: number
  attemptCount: number
  error: { code: string; message: string } | null
  retryable: boolean
  lastProcessedAt: string | null
  history: Array<{ version: number; ocrStatus: string; ocrProvider: string; ocrError: string | null; textLength: number; createdAt: string }>
}

interface StatusResponse {
  status: {
    ocr: { status: string; message: string }
    classifier?: { status: string; message: string }
    extractor?: { status: string; message: string }
    summary: { status: string; message: string }
    storage: { encryptedAtRest: boolean; publicUrls: boolean }
    maxUploadBytes: number
    retentionDays: number
    shareMaxDays: number
    documentTypes?: string[]
    limitations: string[]
  }
}

function statusTone(status: string): 'success' | 'warning' | 'critical' | 'info' {
  if (status === 'PROCESSED') return 'success'
  if (status === 'FAILED' || status === 'QUARANTINED') return 'critical'
  if (status === 'PROCESSED_NO_OCR') return 'warning'
  return 'info'
}

export default function DocumentsScreen() {
  const { user, hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const canManage = hasPermission('documents.manage.own')
  const canRead = hasPermission('documents.read')
  const online = useNetworkStatus()

  const [filterType, setFilterType] = useState('')
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadType, setUploadType] = useState('OTHER')
  const [uploading, setUploading] = useState(false)
  const [processing, setProcessing] = useState<ProcessingData | null>(null)

  const statusApi = useApi(() => apiFetch<StatusResponse>('/documents/status'), [])
  const ownApi = useApi(() => apiFetch<{ items: DocumentDto[] }>(`/documents?limit=25${filterType ? `&type=${filterType}` : ''}`), [filterType], canManage)
  const sharedApi = useApi(() => apiFetch<{ items: DocumentDto[] }>(`/documents/shared?limit=25${filterType ? `&type=${filterType}` : ''}`), [filterType], canRead)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<DetailResponse | null>(null)
  const [shares, setShares] = useState<ShareDto[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const [shareKind, setShareKind] = useState<'USER' | 'FACILITY'>('USER')
  const [facilityKind, setFacilityKind] = useState('HOSPITAL')
  const [targetId, setTargetId] = useState('')
  const [expiresInDays, setExpiresInDays] = useState('7')
  const [consent, setConsent] = useState(false)

  const own = ownApi.data?.items ?? []
  const shared = sharedApi.data?.items ?? []
  const status = statusApi.data?.status

  async function openDetail(id: string) {
    setSelectedId(id)
    setDetail(null)
    setDetailError(null)
    setNotice('')
    setActionError('')
    setShares([])
    setProcessing(null)
    setDetailLoading(true)
    try {
      const result = await apiFetch<DetailResponse>(`/documents/${id}`)
      setDetail(result)
      const statusResult = await apiFetch<{ processing: ProcessingData }>(`/documents/${id}/status`)
      setProcessing(statusResult.processing)
      if (result.access.canManage) {
        const shareResult = await apiFetch<{ items: ShareDto[] }>(`/documents/${id}/shares`)
        setShares(shareResult.items)
      }
    } catch (error) {
      setDetailError(errorText(error))
    } finally {
      setDetailLoading(false)
    }
  }

  async function reloadLists() {
    await Promise.all([ownApi.refresh(), sharedApi.refresh()])
  }

  async function uploadDocument() {
    if (uploading) return
    if (!online) {
      setActionError('You are offline. Connect to the internet to upload a document.')
      return
    }
    setActionError('')
    setNotice('')
    setUploading(true)
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/png', 'image/jpeg'],
        copyToCacheDirectory: true,
        multiple: false,
      })
      const asset = picked.canceled ? undefined : picked.assets?.[0]
      if (!asset) return
      const name = asset.name || 'document'
      const lower = name.toLowerCase()
      const mime = asset.mimeType ?? (lower.endsWith('.pdf') ? 'application/pdf' : lower.endsWith('.png') ? 'image/png' : lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg' : '')
      if (!['application/pdf', 'image/png', 'image/jpeg'].includes(mime)) {
        setActionError('Choose a PDF, PNG or JPEG file. Other file types are rejected.')
        return
      }
      const maxBytes = status?.maxUploadBytes ?? 10 * 1024 * 1024
      if (asset.size && asset.size > maxBytes) {
        setActionError(`File is too large. Maximum size is ${Math.round(maxBytes / 1024)} KB.`)
        return
      }
      const fileResponse = await fetch(asset.uri)
      const buffer = await fileResponse.arrayBuffer()
      if (buffer.byteLength === 0) {
        setActionError('The selected file is empty.')
        return
      }
      if (buffer.byteLength > maxBytes) {
        setActionError(`File is too large. Maximum size is ${Math.round(maxBytes / 1024)} KB.`)
        return
      }
      const params = new URLSearchParams()
      if (uploadTitle.trim()) params.set('title', uploadTitle.trim())
      if (uploadType) params.set('type', uploadType)
      const result = await apiFetch<{ document: DocumentDto }>(`/documents?${params.toString()}`, {
        method: 'POST',
        rawBody: buffer,
        headers: { 'Content-Type': mime, 'X-File-Name': encodeURIComponent(name) },
      })
      setNotice(
        result.document.status === 'PROCESSED_NO_OCR'
          ? 'File stored encrypted. OCR is NOT_CONFIGURED, so no text was extracted. You can retry later when a provider is configured.'
          : result.document.status === 'FAILED'
            ? `File stored encrypted, but processing failed: ${result.document.error?.message ?? 'unknown error'}`
            : 'File stored encrypted and processed. Verify every extracted value against the original document.',
      )
      setUploadTitle('')
      await reloadLists()
      await openDetail(result.document.id)
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setUploading(false)
    }
  }

  async function retrySelected() {
    if (!selectedId) return
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`/documents/${selectedId}/retry`, { method: 'POST' })
      setNotice('Processing retried. The status reflects the latest provider result.')
      await reloadLists()
      await openDetail(selectedId)
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  function confirmDelete() {
    if (!selectedId || !detail || busy) return
    Alert.alert(
      'Delete document?',
      'Encrypted file bytes and active shares are removed. Metadata and audit logs are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true)
              setActionError('')
              setNotice('')
              try {
                await apiFetch(`/documents/${selectedId}`, { method: 'DELETE', body: {} })
                setNotice('Document deleted. File bytes removed and shares revoked; metadata and audit records kept.')
                setSelectedId(null)
                setDetail(null)
                await reloadLists()
              } catch (error) {
                setActionError(errorText(error))
              } finally {
                setBusy(false)
              }
            })()
          },
        },
      ],
    )
  }

  async function createShare() {
    if (!selectedId) return
    setActionError('')
    setNotice('')
    if (!consent) {
      setActionError('Explicit owner consent is required before sharing a document.')
      return
    }
    if (!targetId.trim()) {
      setActionError('Enter the target user ID or facility ID.')
      return
    }
    setBusy(true)
    try {
      const body: Record<string, unknown> = { consent: true, expiresInDays: Number(expiresInDays) || 7 }
      if (shareKind === 'USER') body.sharedWithUserId = targetId.trim()
      else {
        body.sharedWithFacilityKind = facilityKind
        body.sharedWithFacilityId = targetId.trim()
      }
      await apiFetch(`/documents/${selectedId}/share`, { method: 'POST', body })
      setNotice('Share granted for the chosen period. You can revoke it at any time.')
      setTargetId('')
      setConsent(false)
      await openDetail(selectedId)
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  async function revokeShare(shareId: string) {
    if (!selectedId) return
    setBusy(true)
    setActionError('')
    try {
      await apiFetch(`/documents/${selectedId}/shares/${shareId}`, { method: 'DELETE' })
      setNotice('Share revoked immediately.')
      await openDetail(selectedId)
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  if (!user || (!canManage && !canRead)) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Document Intelligence" title="Documents" />
        <EmptyState icon="lock-closed-outline" title="Documents not available" message="Your role needs the documents.manage.own or documents.read permission." />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Milestone H · Document Intelligence"
        title="Medical documents"
        subtitle="Private encrypted storage with consent-based sharing. Documents are never exposed through public URLs."
        right={<AppText variant="caption" color="muted">Encrypted at rest</AppText>}
      />

      {!online ? (
        <Banner tone="warning" title="You are offline">
          Document lists and actions need a connection. You can still read the last loaded metadata. Upload, retry, share and delete are disabled until you reconnect.
        </Banner>
      ) : null}

      {statusApi.loading && !status ? <LoadingState labelText="Checking document capabilities..." /> : null}
      {statusApi.error && !status ? <ErrorState message={errorText(statusApi.error)} onRetry={statusApi.reload} /> : null}
      {status ? (
        <Card padding={14}>
          <SectionHeader title="Capabilities" subtitle="Reported honestly by the server." />
          <AppText variant="small" color="secondary" style={{ marginTop: 8 }}>
            OCR provider: {status.ocr.status} · Classifier: {status.classifier?.status ?? 'RULE_BASED'} · Extractor: {status.extractor?.status ?? 'RULE_BASED'} · Summary provider: {status.summary.status}
          </AppText>
          <AppText variant="caption" color="muted" style={{ marginTop: 4 }}>
            {status.ocr.message}
          </AppText>
          <AppText variant="caption" color="muted" style={{ marginTop: 4 }}>
            Storage: {status.storage.encryptedAtRest ? 'encrypted at rest' : 'not encrypted'} · max upload {Math.round(status.maxUploadBytes / 1024)} KB · retention {status.retentionDays} days · share max {status.shareMaxDays} days
          </AppText>
        </Card>
      ) : null}

      {canManage ? (
        <Card padding={14}>
          <SectionHeader title="Upload a document" subtitle="PDF, PNG or JPEG only. File type and size are checked before upload; the server validates the file signature again." />
          <View style={{ gap: 8, marginTop: 10 }}>
            <SelectChips
              label="Document type"
              options={[
                { label: 'Auto-classify', value: 'OTHER' },
                { label: 'Lab report', value: 'LAB_REPORT' },
                { label: 'Prescription', value: 'PRESCRIPTION' },
                { label: 'Discharge summary', value: 'DISCHARGE_SUMMARY' },
                { label: 'Blood report', value: 'BLOOD_REPORT' },
                { label: 'Medical certificate', value: 'MEDICAL_CERTIFICATE' },
              ]}
              value={uploadType}
              onChange={setUploadType}
            />
            <TextInput
              value={uploadTitle}
              onChangeText={setUploadTitle}
              placeholder="Title (optional)"
              placeholderTextColor={c.textMuted}
              maxLength={160}
              accessibilityLabel="Document title"
              style={{ borderWidth: 1, borderColor: c.borderStrong, borderRadius: theme.radius.sm, paddingHorizontal: 10, paddingVertical: 8, color: c.text, backgroundColor: c.surface }}
            />
            <View style={{ flexDirection: 'row' }}>
              <Button label={uploading ? 'Uploading...' : 'Choose file and upload'} icon="cloud-upload-outline" variant="secondary" size="sm" loading={uploading} disabled={uploading || !online} onPress={() => void uploadDocument()} />
            </View>
            <AppText variant="caption" color="muted">
              Files stay private and encrypted. No document is shared until you create an explicit consent share.
            </AppText>
          </View>
        </Card>
      ) : null}

      {canRead || canManage ? (
        <Card padding={14}>
          <SectionHeader title="Document library" subtitle="Filter by category. Only authorized documents are shown." />
          <View style={{ marginTop: 8 }}>
            <SelectChips
              label="Category filter"
              options={[
                { label: 'All', value: '' },
                { label: 'Lab report', value: 'LAB_REPORT' },
                { label: 'Prescription', value: 'PRESCRIPTION' },
                { label: 'Discharge summary', value: 'DISCHARGE_SUMMARY' },
                { label: 'Blood report', value: 'BLOOD_REPORT' },
                { label: 'Medical certificate', value: 'MEDICAL_CERTIFICATE' },
                { label: 'Other', value: 'OTHER' },
              ]}
              value={filterType}
              onChange={setFilterType}
            />
          </View>
        </Card>
      ) : null}

      {notice ? <Banner tone="success" title="Document update">{notice}</Banner> : null}
      {actionError ? <Banner tone="error">{actionError}</Banner> : null}

      {canManage ? (
        <Card padding={14}>
          <SectionHeader title="My documents" subtitle="Owned documents. Tap to open." actionLabel={ownApi.refreshing ? 'Refreshing...' : 'Refresh'} onAction={() => void reloadLists()} />
          {ownApi.loading && own.length === 0 ? <View style={{ marginTop: 10 }}><LoadingState labelText="Loading your documents..." /></View> : null}
          {ownApi.error && own.length === 0 ? <View style={{ marginTop: 10 }}><ErrorState message={errorText(ownApi.error)} onRetry={ownApi.reload} /></View> : null}
          {!ownApi.loading && own.length === 0 ? (
            <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>No uploaded documents yet. Use the upload card above to add one.</AppText>
          ) : null}
          <View style={{ gap: 9, marginTop: 10 }}>
            {own.map(doc => (
              <Card key={doc.id} onPress={() => void openDetail(doc.id)} padding={12} variant={selectedId === doc.id ? 'surface' : 'muted'} shadow="none">
                <AppText variant="smallStrong">{doc.title}</AppText>
                <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                  {label(doc.type)} · v{doc.version} · {formatDate(doc.updatedAt)}
                </AppText>
                <AppText variant="caption" color={statusTone(doc.status) === 'critical' ? 'critical' : statusTone(doc.status) === 'warning' ? 'warning' : 'muted'} style={{ marginTop: 2 }}>
                  {doc.status === 'PROCESSED_NO_OCR' ? 'Processed · OCR not configured' : label(doc.status)}
                </AppText>
              </Card>
            ))}
          </View>
        </Card>
      ) : null}

      {canRead ? (
        <Card padding={14}>
          <SectionHeader title="Shared with me" subtitle="Only active owner consent shares for you or your active facility." actionLabel={sharedApi.refreshing ? 'Refreshing...' : 'Refresh'} onAction={() => void reloadLists()} />
          {sharedApi.loading && shared.length === 0 ? <View style={{ marginTop: 10 }}><LoadingState labelText="Loading shared documents..." /></View> : null}
          {sharedApi.error && shared.length === 0 ? <View style={{ marginTop: 10 }}><ErrorState message={errorText(sharedApi.error)} onRetry={sharedApi.reload} /></View> : null}
          {!sharedApi.loading && shared.length === 0 ? (
            <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>No document is currently shared with you or your active facility.</AppText>
          ) : null}
          <View style={{ gap: 9, marginTop: 10 }}>
            {shared.map(doc => (
              <Card key={doc.id} onPress={() => void openDetail(doc.id)} padding={12} variant="muted" shadow="none">
                <AppText variant="smallStrong">{doc.title}</AppText>
                <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                  {label(doc.type)} · read-only · expires {doc.access?.shareExpiresAt ? formatDate(doc.access.shareExpiresAt) : '—'}
                </AppText>
              </Card>
            ))}
          </View>
        </Card>
      ) : null}

      {selectedId ? (
        <Card padding={16}>
          <SectionHeader
            title={detail?.document.title ?? 'Document detail'}
            subtitle={detail ? `${label(detail.document.type)} · v${detail.document.version} · access ${detail.access.role}` : 'Checking access and consent...'}
            actionLabel="Close"
            onAction={() => { setSelectedId(null); setDetail(null); setDetailError(null) }}
          />
          {detailLoading ? <View style={{ marginTop: 10 }}><LoadingState labelText="Loading document..." /></View> : null}
          {detailError ? <View style={{ marginTop: 10 }}><Banner tone="error" title="Document not available">{detailError}</Banner></View> : null}
          {detail ? (
            <View style={{ gap: 10, marginTop: 10 }}>
              {detail.document.error ? (
                <Banner tone="warning" title={`Processing notice · ${detail.document.error.code}`}>
                  {detail.document.error.message}
                  {detail.document.status === 'PROCESSED_NO_OCR' ? ' The file is stored safely; OCR was not run because no provider is configured.' : ' The stored file is safe. Retry when the provider is available.'}
                </Banner>
              ) : null}
              <AppText variant="small" color="secondary">
                OCR: {detail.extraction.ocrStatus} · {detail.extraction.textLength} character(s) · attempts {detail.document.attemptCount} · retention {detail.document.retentionExpired ? 'expired' : formatDate(detail.document.retentionUntil)}
              </AppText>
              {processing ? (
                <View style={{ gap: 3 }}>
                  <AppText variant="smallStrong">Processing status and history</AppText>
                  <AppText variant="caption" color="secondary">
                    Status {label(processing.status)} · attempts {processing.attemptCount} · {processing.retryable ? 'retry allowed for owner' : 'retry not available'}{processing.error ? ` · ${processing.error.code}` : ''}
                  </AppText>
                  {processing.history.map((entry, index) => (
                    <AppText key={`${entry.version}-${index}`} variant="caption" color="muted">
                      v{entry.version} · OCR {entry.ocrStatus} · {entry.ocrProvider || 'none'} · {entry.textLength} chars · {formatDate(entry.createdAt)}{entry.ocrError ? ` · ${entry.ocrError}` : ''}
                    </AppText>
                  ))}
                </View>
              ) : null}
              {detail.extraction.summary ? (
                <View style={{ gap: 4 }}>
                  <AppText variant="smallStrong">
                    {detail.extraction.summary.generatedBy === 'DETERMINISTIC' ? 'Rule-based summary (no AI model configured)' : 'AI-generated summary — verify'}
                  </AppText>
                  <AppText variant="small" color="secondary">{detail.extraction.summary.text}</AppText>
                  <AppText variant="caption" color="muted">{detail.extraction.summary.label}</AppText>
                </View>
              ) : null}
              {detail.extraction.text ? (
                <View style={{ gap: 4 }}>
                  <AppText variant="smallStrong">OCR text (may contain recognition errors)</AppText>
                  <AppText variant="small" color="secondary">{detail.extraction.text.slice(0, 2000)}</AppText>
                  <AppText variant="caption" color="muted">{detail.extraction.textLabel}</AppText>
                </View>
              ) : (
                <AppText variant="caption" color="muted">{detail.extraction.textLabel ?? 'No OCR text is stored for this version.'}</AppText>
              )}
              {detail.extraction.structuredFields ? (
                <View style={{ gap: 3 }}>
                  <AppText variant="smallStrong">Structured fields (pattern-based suggestions, not clinical decisions)</AppText>
                  <AppText variant="caption" color="secondary">
                    Document date: {detail.extraction.structuredFields.documentDate?.present ? `${detail.extraction.structuredFields.documentDate.value ?? ''}${detail.extraction.structuredFields.documentDate.uncertain ? ' (uncertain)' : ''}` : 'not found'}
                  </AppText>
                  <AppText variant="caption" color="secondary">
                    Issuing facility: {detail.extraction.structuredFields.issuingFacility?.present ? detail.extraction.structuredFields.issuingFacility.value ?? 'not found' : 'not found'}
                  </AppText>
                  <AppText variant="caption" color="secondary">
                    Report type: {detail.extraction.structuredFields.reportType?.present ? detail.extraction.structuredFields.reportType.value ?? 'not found' : 'not found'}
                  </AppText>
                  {(detail.extraction.structuredFields.tests ?? []).map((test, index) => (
                    <AppText key={`${test.name}-${index}`} variant="caption" color="secondary">
                      {test.name}: {test.value}{test.unit ? ` ${test.unit}` : ''}{test.referenceRange ? ` (reference ${test.referenceRange})` : ''}{test.uncertain ? ' — verify against original' : ''}
                    </AppText>
                  ))}
                  {(detail.extraction.structuredFields.fields ?? []).map((field, index) => (
                    <AppText key={`${field.label}-${index}`} variant="caption" color="secondary">
                      {field.label}: {field.value}{field.unit ? ` ${field.unit}` : ''}{field.referenceRange ? ` (reference ${field.referenceRange})` : ''}{field.uncertain ? ' — verify against original' : ''}
                    </AppText>
                  ))}
                  {(detail.extraction.structuredFields.missingFields?.length ?? 0) > 0 ? (
                    <AppText variant="caption" color="warning">Missing fields: {detail.extraction.structuredFields.missingFields?.join(', ')}</AppText>
                  ) : null}
                  {(detail.extraction.structuredFields.uncertainFields?.length ?? 0) > 0 ? (
                    <AppText variant="caption" color="warning">Uncertain fields: {detail.extraction.structuredFields.uncertainFields?.join(', ')}</AppText>
                  ) : null}
                </View>
              ) : null}
              {detail.extraction.limitations.map((item, index) => (
                <AppText key={index} variant="caption" color="muted">• {item}</AppText>
              ))}

              {detail.access.canManage ? (
                <View style={{ gap: 8 }}>
                  {detail.document.status === 'FAILED' || detail.document.status === 'PROCESSED_NO_OCR' ? (
                    <Button label="Retry processing" icon="refresh-outline" variant="secondary" size="sm" loading={busy} disabled={!online} onPress={() => void retrySelected()} />
                  ) : null}
                  <Button label="Delete document" icon="trash-outline" variant="dangerOutline" size="sm" loading={busy} disabled={!online} onPress={confirmDelete} />

                  <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 10 }}>
                    <AppText variant="smallStrong">Consent-based sharing</AppText>
                    <SelectChips
                      label="Share target"
                      options={[
                        { label: 'Specific user', value: 'USER' },
                        { label: 'Facility', value: 'FACILITY' },
                      ]}
                      value={shareKind}
                      onChange={value => setShareKind(value as 'USER' | 'FACILITY')}
                    />
                    {shareKind === 'FACILITY' ? (
                      <SelectChips
                        label="Facility kind"
                        options={[
                          { label: 'Hospital', value: 'HOSPITAL' },
                          { label: 'Blood bank', value: 'BLOOD_BANK' },
                        ]}
                        value={facilityKind}
                        onChange={setFacilityKind}
                      />
                    ) : null}
                    <TextInput
                      value={targetId}
                      onChangeText={setTargetId}
                      placeholder={shareKind === 'USER' ? 'User ID (UUID)' : 'Facility ID (UUID)'}
                      placeholderTextColor={c.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      accessibilityLabel="Share target ID"
                      style={{ borderWidth: 1, borderColor: c.borderStrong, borderRadius: theme.radius.sm, paddingHorizontal: 10, paddingVertical: 8, color: c.text, backgroundColor: c.surface }}
                    />
                    <TextInput
                      value={expiresInDays}
                      onChangeText={setExpiresInDays}
                      placeholder="Expires in days"
                      placeholderTextColor={c.textMuted}
                      keyboardType="number-pad"
                      accessibilityLabel="Share expiry in days"
                      style={{ borderWidth: 1, borderColor: c.borderStrong, borderRadius: theme.radius.sm, paddingHorizontal: 10, paddingVertical: 8, color: c.text, backgroundColor: c.surface }}
                    />
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Switch
                        value={consent}
                        onValueChange={setConsent}
                        trackColor={{ false: c.borderStrong, true: theme.palette.teal[500] }}
                        accessibilityLabel="Consent to share this document"
                      />
                      <AppText variant="caption" color="secondary" style={{ flex: 1 }}>
                        I consent to sharing this document with the selected target for the chosen period. I can revoke it at any time.
                      </AppText>
                    </View>
                    <View style={{ flexDirection: 'row' }}>
                      <Button label="Grant share" icon="share-outline" variant="secondary" size="sm" loading={busy} disabled={!consent || !online} onPress={() => void createShare()} />
                    </View>
                    {shares.map(share => (
                      <View key={share.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <AppText variant="caption" color="secondary">
                            {share.target.kind === 'USER' ? `User ${share.target.userId ?? ''}` : `${label(String(share.target.facilityKind ?? ''))} ${share.target.facilityId ?? ''}`}
                          </AppText>
                          <AppText variant="caption" color="muted">
                            {share.active ? `Active until ${formatDate(share.expiresAt)}` : 'Revoked or expired'}
                          </AppText>
                        </View>
                        {share.active ? (
                          <Button label="Revoke" variant="dangerOutline" size="sm" disabled={busy || !online} onPress={() => void revokeShare(share.id)} />
                        ) : null}
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : null}

      <SafetyNote>
        Document summaries, classifications and extracted fields may be incomplete or wrong. They never diagnose, prescribe or make clinical decisions. Verify every value against the original document with a qualified professional.
      </SafetyNote>
    </View>
  )
}
