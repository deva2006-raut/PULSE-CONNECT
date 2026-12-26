import { useState } from 'react'
import { Alert, Switch, TextInput, View } from 'react-native'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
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
// Upload needs a document picker that is not part of this app build, so this
// screen shows an honest note and supports review, sharing, retry and deletion.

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
  structuredFields: Record<string, unknown> | null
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

interface StatusResponse {
  status: {
    ocr: { status: string; message: string }
    summary: { status: string; message: string }
    storage: { encryptedAtRest: boolean; publicUrls: boolean }
    maxUploadBytes: number
    retentionDays: number
    shareMaxDays: number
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

  const statusApi = useApi(() => apiFetch<StatusResponse>('/documents/status'), [])
  const ownApi = useApi(() => apiFetch<{ items: DocumentDto[] }>('/documents?limit=25'), [], canManage)
  const sharedApi = useApi(() => apiFetch<{ items: DocumentDto[] }>('/documents/shared?limit=25'), [], canRead)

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
    setDetailLoading(true)
    try {
      const result = await apiFetch<DetailResponse>(`/documents/${id}`)
      setDetail(result)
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

      {statusApi.loading && !status ? <LoadingState labelText="Checking document capabilities..." /> : null}
      {statusApi.error && !status ? <ErrorState message={errorText(statusApi.error)} onRetry={statusApi.reload} /> : null}
      {status ? (
        <Card padding={14}>
          <SectionHeader title="Capabilities" subtitle="Reported honestly by the server." />
          <AppText variant="small" color="secondary" style={{ marginTop: 8 }}>
            OCR provider: {status.ocr.status} · Summary provider: {status.summary.status}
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
        <Banner tone="info" title="Upload from the web console">
          File selection is not part of this Android build. Upload PDF, PNG or JPEG documents in the PULSE CONNECT web console; they appear here for review, sharing and retry.
        </Banner>
      ) : null}

      {notice ? <Banner tone="success" title="Document update">{notice}</Banner> : null}
      {actionError ? <Banner tone="error">{actionError}</Banner> : null}

      {canManage ? (
        <Card padding={14}>
          <SectionHeader title="My documents" subtitle="Owned documents. Tap to open." actionLabel={ownApi.refreshing ? 'Refreshing...' : 'Refresh'} onAction={() => void reloadLists()} />
          {ownApi.loading && own.length === 0 ? <View style={{ marginTop: 10 }}><LoadingState labelText="Loading your documents..." /></View> : null}
          {ownApi.error && own.length === 0 ? <View style={{ marginTop: 10 }}><ErrorState message={errorText(ownApi.error)} onRetry={ownApi.reload} /></View> : null}
          {!ownApi.loading && own.length === 0 ? (
            <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>No uploaded documents yet. Upload one from the web console to get started.</AppText>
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
              {detail.extraction.structuredFields && Object.keys(detail.extraction.structuredFields).length > 0 ? (
                <View style={{ gap: 4 }}>
                  <AppText variant="smallStrong">Structured fields (pattern-based suggestions)</AppText>
                  <AppText variant="caption" color="muted">{JSON.stringify(detail.extraction.structuredFields)}</AppText>
                </View>
              ) : null}
              {detail.extraction.limitations.map((item, index) => (
                <AppText key={index} variant="caption" color="muted">• {item}</AppText>
              ))}

              {detail.access.canManage ? (
                <View style={{ gap: 8 }}>
                  {detail.document.status === 'FAILED' || detail.document.status === 'PROCESSED_NO_OCR' ? (
                    <Button label="Retry processing" icon="refresh-outline" variant="secondary" size="sm" loading={busy} onPress={() => void retrySelected()} />
                  ) : null}
                  <Button label="Delete document" icon="trash-outline" variant="dangerOutline" size="sm" loading={busy} onPress={confirmDelete} />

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
                      <Button label="Grant share" icon="share-outline" variant="secondary" size="sm" loading={busy} disabled={!consent} onPress={() => void createShare()} />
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
                          <Button label="Revoke" variant="dangerOutline" size="sm" disabled={busy} onPress={() => void revokeShare(share.id)} />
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
