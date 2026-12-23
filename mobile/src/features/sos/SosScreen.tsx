import { useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import type { HospitalPublic, SosRequest } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi, onlineOnly } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, SafetyNote, StatusBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Field } from '../../components/ui/Field'
import { SelectChips, Stepper } from '../../components/ui/SelectChips'
import { HoldToConfirmButton } from '../../components/ui/HoldToConfirmButton'
import { Divider, InfoRow, PageHeader, ProgressSteps } from '../../components/ui/Screen'
import {
  BLOOD_GROUPS,
  COMPONENTS,
  bloodGroupLabel,
  componentLabel,
  errorText,
  formatDateTime,
  newIdempotencyKey,
} from '../../utils/format'

const STEP_LABELS = ['Need', 'Hospital', 'Review']
const PRIORITY_OPTIONS = [
  { label: 'Urgent', value: 'URGENT', tone: 'warning' as const },
  { label: 'Critical', value: 'CRITICAL', tone: 'critical' as const },
  { label: 'Normal', value: 'NORMAL' },
]
const COMPONENT_OPTIONS = COMPONENTS.map(value => ({ label: componentLabel(value), value }))
const RADIUS_OPTIONS = ['5', '10', '25', '50'].map(value => ({ label: `${value} km`, value }))
const DEADLINE_OPTIONS = [
  { label: 'Next 2 hours', value: '2' },
  { label: 'Next 6 hours', value: '6' },
  { label: 'Next 24 hours', value: '24' },
  { label: 'No deadline', value: '' },
]
const GENDER_OPTIONS = [
  { label: 'Female', value: 'FEMALE' },
  { label: 'Male', value: 'MALE' },
  { label: 'Other', value: 'OTHER' },
  { label: 'Prefer not to say', value: 'UNDISCLOSED' },
]

export default function SosScreen() {
  const { user, hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const canCreate = hasPermission('requests.create')
  const hospitalsApi = useApi(() => apiFetch<{ items: HospitalPublic[] }>('/hospitals?limit=50'), [], canCreate)

  const [step, setStep] = useState(0)
  const [priority, setPriority] = useState('URGENT')
  const [bloodGroup, setBloodGroup] = useState('')
  const [component, setComponent] = useState('PACKED_RBC')
  const [unitsRequired, setUnitsRequired] = useState(1)
  const [patientName, setPatientName] = useState('')
  const [patientAge, setPatientAge] = useState('')
  const [patientGender, setPatientGender] = useState('')
  const [hospitalMode, setHospitalMode] = useState<'directory' | 'custom'>('directory')
  const [hospitalId, setHospitalId] = useState('')
  const [hospitalName, setHospitalName] = useState('')
  const [hospitalSearch, setHospitalSearch] = useState('')
  const [stateName, setStateName] = useState('')
  const [district, setDistrict] = useState('')
  const [city, setCity] = useState('')
  const [area, setArea] = useState('')
  const [searchRadiusKm, setSearchRadiusKm] = useState('10')
  const [deadlineHours, setDeadlineHours] = useState('6')
  const [contactPhone, setContactPhone] = useState('')
  const [ack, setAck] = useState(false)

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [created, setCreated] = useState<SosRequest | null>(null)
  const idemKey = useRef(newIdempotencyKey('sos'))

  const hospitals = hospitalsApi.data?.items ?? []
  const filteredHospitals = useMemo(() => {
    const term = hospitalSearch.trim().toLowerCase()
    if (!term) return hospitals
    return hospitals.filter(item =>
      [item.name, item.city, item.district, item.state].some(value => value.toLowerCase().includes(term)),
    )
  }, [hospitals, hospitalSearch])
  const selectedHospital = hospitals.find(item => item.id === hospitalId) ?? null
  const neededByIso = useMemo(() => {
    if (!deadlineHours) return null
    return new Date(Date.now() + Number(deadlineHours) * 60 * 60 * 1000).toISOString()
  }, [deadlineHours])

  function resetForm() {
    setStep(0)
    setPriority('URGENT')
    setBloodGroup('')
    setComponent('PACKED_RBC')
    setUnitsRequired(1)
    setPatientName('')
    setPatientAge('')
    setPatientGender('')
    setHospitalMode('directory')
    setHospitalId('')
    setHospitalName('')
    setHospitalSearch('')
    setStateName('')
    setDistrict('')
    setCity('')
    setArea('')
    setSearchRadiusKm('10')
    setDeadlineHours('6')
    setContactPhone('')
    setAck(false)
    setErrors({})
    setSubmitError('')
    setCreated(null)
    idemKey.current = newIdempotencyKey('sos')
  }

  function pickHospital(hospital: HospitalPublic) {
    setHospitalId(hospital.id)
    setStateName(hospital.state)
    setDistrict(hospital.district)
    setCity(hospital.city)
    setErrors(prev => ({ ...prev, hospitalId: '', stateName: '', district: '' }))
  }

  function validateNeed(): boolean {
    const next: Record<string, string> = {}
    if (!bloodGroup) next.bloodGroup = 'Select a blood group. Choose Unknown if you do not know it.'
    if (patientName.trim().length < 2) next.patientName = 'Enter the patient name (at least 2 characters).'
    if (unitsRequired < 1 || unitsRequired > 10) next.unitsRequired = 'Choose 1 to 10 units.'
    if (patientAge.trim()) {
      const age = Number(patientAge)
      if (!Number.isInteger(age) || age < 0 || age > 120) next.patientAge = 'Enter an age from 0 to 120, or leave it empty.'
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function validateLocation(): boolean {
    const next: Record<string, string> = {}
    if (hospitalMode === 'directory') {
      if (!hospitalId) next.hospitalId = 'Select a hospital from the verified directory, or choose "Not listed".'
    } else if (hospitalName.trim().length < 2) {
      next.hospitalName = 'Enter the hospital name (at least 2 characters).'
    }
    if (hospitalMode === 'custom' || !selectedHospital) {
      if (stateName.trim().length < 2) next.stateName = 'Enter the state.'
      if (district.trim().length < 2) next.district = 'Enter the district.'
    }
    if (contactPhone.trim() && !/^\+[1-9]\d{7,14}$/.test(contactPhone.trim())) {
      next.contactPhone = 'Use international format, for example +919876543210.'
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function goNext() {
    setSubmitError('')
    if (step === 0 && !validateNeed()) return
    if (step === 1 && !validateLocation()) return
    setStep(value => Math.min(2, value + 1))
  }

  async function submit() {
    if (!ack) {
      setSubmitError('Confirm that you reviewed the details before sending.')
      return
    }
    setBusy(true)
    setSubmitError('')
    try {
      const body: Record<string, unknown> = {
        type: 'SOS',
        priority,
        bloodGroup,
        component,
        unitsRequired,
        patientName: patientName.trim(),
        state: stateName.trim(),
        district: district.trim(),
        searchRadiusKm: Number(searchRadiusKm),
      }
      if (patientAge.trim()) body.patientAge = Number(patientAge)
      if (patientGender) body.patientGender = patientGender
      if (hospitalMode === 'directory' && hospitalId) body.hospitalId = hospitalId
      else body.hospitalName = hospitalName.trim()
      if (city.trim()) body.city = city.trim()
      if (area.trim()) body.area = area.trim()
      if (neededByIso) body.neededBy = neededByIso
      if (contactPhone.trim()) body.contactPhone = contactPhone.trim()
      const result = await onlineOnly(() =>
        apiFetch<{ request: SosRequest; idempotent: boolean }>('/requests', {
          method: 'POST',
          headers: { 'Idempotency-Key': idemKey.current },
          body,
        }),
      )
      setCreated(result.request)
    } catch (err) {
      setSubmitError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (!canCreate) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="PULSE SOS" title="Emergency blood request" />
        <EmptyState
          icon="lock-closed-outline"
          title="Not available for this account"
          message="This account does not have permission to create blood requests. Use a patient account, or switch workspace in Account."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  if (created) {
    const synthetic = created.patientName.includes('[DEMO]') || created.hospital.name.includes('[DEMO]') || created.code.startsWith('DEMO')
    return (
      <View style={{ gap: 16 }}>
        <PageHeader eyebrow="PULSE SOS" title="Request sent" subtitle="Hospital staff can now review and verify this request." />
        <Card variant="surface" padding={18}>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.successSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="checkmark-circle" size={30} color={c.success} />
            </View>
            <AppText variant="title" align="center">
              Your PULSE SOS was created
            </AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap', justifyContent: 'center' }}>
              <AppText variant="bodyStrong" color="primary">
                {created.code}
              </AppText>
              {synthetic ? <AppText variant="caption" color="warning">Synthetic demo record</AppText> : null}
              <StatusBadge status={created.status} />
            </View>
            <AppText variant="small" color="secondary" align="center" style={{ lineHeight: 19, maxWidth: 460 }}>
              A hospital coordinator will verify the details before matching starts. This request does not guarantee blood availability.
            </AppText>
          </View>
          <Divider />
          <View style={{ marginTop: 12 }}>
            <InfoRow label="Patient" value={created.patientName} />
            <InfoRow label="Need" value={`${bloodGroupLabel(created.bloodGroup)} · ${componentLabel(created.component)} · ${created.unitsRequired} unit(s)`} />
            <InfoRow label="Hospital" value={created.hospital.name} />
            <InfoRow label="Location" value={`${created.district}, ${created.state}`} />
            {created.neededBy ? <InfoRow label="Needed by" value={formatDateTime(created.neededBy)} /> : null}
          </View>
          {created.isDuplicateSuspect ? (
            <View style={{ marginTop: 12 }}>
              <Banner tone="warning" title="Similar request found">
                A similar active request from your account was found in the last 30 minutes. Staff will review both records. Cancel one if it was a mistake.
              </Banner>
            </View>
          ) : null}
          {created.hasContactPhone ? (
            <AppText variant="caption" color="muted" style={{ marginTop: 10 }}>
              Your contact number is stored encrypted and is not shown publicly. Only authorized staff can use it for coordination.
            </AppText>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
            <Button label="Track this request" icon="git-commit-outline" onPress={() => router.replace(`/app/request/${created.id}` as never)} style={{ flexGrow: 1 }} />
            <Button label="Create another" variant="secondary" icon="add-circle-outline" onPress={resetForm} style={{ flexGrow: 1 }} />
            <Button label="Go to home" variant="ghost" onPress={() => router.replace('/app' as never)} />
          </View>
        </Card>
        <SafetyNote>
          {user?.fullName ?? 'Your account'} created this request. Keep your phone reachable for hospital coordinators. Final compatibility, eligibility and transfusion decisions stay with qualified staff.
        </SafetyNote>
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="PULSE SOS"
        title="Emergency blood request"
        subtitle="Answer three short steps. Nothing is sent until you review the details and press-and-hold to confirm."
        right={<StatusBadge status={priority} labelText={`${priority} priority`} />}
      />

      <Card padding={14}>
        <ProgressSteps steps={STEP_LABELS} current={step} />
      </Card>

      {submitError ? <Banner tone="error" title="Could not send request">{submitError}</Banner> : null}

      {step === 0 ? (
        <Card padding={16}>
          <View style={{ gap: 14 }}>
            <AppText variant="section">1. Describe the need</AppText>
            <SelectChips
              label="Priority"
              options={PRIORITY_OPTIONS}
              value={priority}
              onChange={setPriority}
              helper="Use Critical only for a life-threatening emergency. Red labels are reserved for critical alerts."
            />
            <SelectChips
              label="Blood group"
              options={BLOOD_GROUPS.map(value => ({ label: bloodGroupLabel(value), value }))}
              value={bloodGroup}
              onChange={value => {
                setBloodGroup(value)
                setErrors(prev => ({ ...prev, bloodGroup: '' }))
              }}
              error={errors.bloodGroup}
            />
            <SelectChips label="Component" options={COMPONENT_OPTIONS} value={component} onChange={setComponent} />
            <Stepper label="Units required" value={unitsRequired} min={1} max={10} suffix="unit(s)" onChange={setUnitsRequired} />
            <Field
              label="Patient name"
              value={patientName}
              onChangeText={value => {
                setPatientName(value)
                if (errors.patientName) setErrors(prev => ({ ...prev, patientName: '' }))
              }}
              placeholder="Full name of the patient"
              autoCapitalize="words"
              error={errors.patientName}
              maxLength={120}
            />
            <Field
              label="Patient age"
              optional
              value={patientAge}
              onChangeText={setPatientAge}
              placeholder="For example 42"
              keyboardType="number-pad"
              error={errors.patientAge}
              maxLength={3}
            />
            <SelectChips label="Patient gender (optional)" options={GENDER_OPTIONS} value={patientGender} onChange={setPatientGender} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <Button label="Cancel" variant="secondary" onPress={() => router.replace('/app' as never)} style={{ flex: 1 }} />
              <Button label="Next: Hospital" iconRight="arrow-forward" onPress={goNext} style={{ flex: 1.3 }} />
            </View>
          </View>
        </Card>
      ) : null}

      {step === 1 ? (
        <Card padding={16}>
          <View style={{ gap: 14 }}>
            <AppText variant="section">2. Hospital and location</AppText>
            <SelectChips
              label="Hospital source"
              options={[
                { label: 'Verified directory', value: 'directory' },
                { label: 'Not listed', value: 'custom' },
              ]}
              value={hospitalMode}
              onChange={value => {
                setHospitalMode(value as 'directory' | 'custom')
                setErrors({})
              }}
              helper="Choosing a verified hospital helps staff route the request faster."
            />

            {hospitalMode === 'directory' ? (
              <View style={{ gap: 8 }}>
                <Field
                  label="Search verified hospitals"
                  value={hospitalSearch}
                  onChangeText={setHospitalSearch}
                  placeholder="Name, city or district"
                  icon="search-outline"
                  helper={`${filteredHospitals.length} verified hospital(s) listed. Only verified hospitals appear here.`}
                />
                {hospitalsApi.loading && !hospitalsApi.data ? (
                  <AppText variant="small" color="secondary">
                    Loading verified hospitals...
                  </AppText>
                ) : null}
                {hospitalsApi.error && !hospitalsApi.data ? (
                  <Banner tone="warning" title="Could not load the hospital directory" onRetry={hospitalsApi.reload}>
                    You can still choose "Not listed" and type the hospital name.
                  </Banner>
                ) : null}
                {hospitalsApi.data && filteredHospitals.length === 0 ? (
                  <Banner tone="info" title="No verified hospital matches">
                    Choose "Not listed" above and enter the hospital name and location.
                  </Banner>
                ) : null}
                <View style={{ gap: 8 }}>
                  {filteredHospitals.slice(0, 12).map(hospital => {
                    const selected = hospital.id === hospitalId
                    return (
                      <Pressable
                        key={hospital.id}
                        onPress={() => pickHospital(hospital)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        style={{
                          borderWidth: 1,
                          borderColor: selected ? c.primary : c.border,
                          backgroundColor: selected ? c.primarySoft : c.surface,
                          borderRadius: theme.radius.md,
                          padding: 12,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={19} color={selected ? c.primary : c.textMuted} />
                        <View style={{ flex: 1 }}>
                          <AppText variant="bodyStrong">{hospital.name}</AppText>
                          <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                            {hospital.city}, {hospital.district}, {hospital.state} · {hospital.type.replaceAll('_', ' ').toLowerCase()}
                          </AppText>
                        </View>
                      </Pressable>
                    )
                  })}
                  {filteredHospitals.length > 12 ? (
                    <AppText variant="caption" color="muted">
                      Showing the first 12 matches. Type in the search box to narrow the list.
                    </AppText>
                  ) : null}
                </View>
                {errors.hospitalId ? (
                  <AppText variant="caption" color="critical">
                    {errors.hospitalId}
                  </AppText>
                ) : null}
                {selectedHospital ? (
                  <AppText variant="caption" color="secondary">
                    Location from directory: {selectedHospital.city}, {selectedHospital.district}, {selectedHospital.state}
                  </AppText>
                ) : null}
              </View>
            ) : (
              <Field
                label="Hospital name"
                value={hospitalName}
                onChangeText={value => {
                  setHospitalName(value)
                  if (errors.hospitalName) setErrors(prev => ({ ...prev, hospitalName: '' }))
                }}
                placeholder="Name of the hospital or clinic"
                error={errors.hospitalName}
                maxLength={160}
              />
            )}

            {hospitalMode === 'custom' || !selectedHospital ? (
              <>
                <Field
                  label="State"
                  value={stateName}
                  onChangeText={value => {
                    setStateName(value)
                    if (errors.stateName) setErrors(prev => ({ ...prev, stateName: '' }))
                  }}
                  placeholder="For example Maharashtra"
                  error={errors.stateName}
                  maxLength={80}
                />
                <Field
                  label="District"
                  value={district}
                  onChangeText={value => {
                    setDistrict(value)
                    if (errors.district) setErrors(prev => ({ ...prev, district: '' }))
                  }}
                  placeholder="For example Pune"
                  error={errors.district}
                  maxLength={80}
                />
              </>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Field label="City" optional value={city} onChangeText={setCity} placeholder="City" containerStyle={{ flex: 1 }} maxLength={80} />
              <Field label="Area" optional value={area} onChangeText={setArea} placeholder="Area or landmark" containerStyle={{ flex: 1 }} maxLength={120} />
            </View>

            <SelectChips
              label="Search radius for donor candidates"
              options={RADIUS_OPTIONS}
              value={searchRadiusKm}
              onChange={setSearchRadiusKm}
              helper="A wider radius can reach more donors, but may include farther candidates. Exact addresses are never shared."
            />
            <SelectChips
              label="When is blood needed?"
              options={DEADLINE_OPTIONS}
              value={deadlineHours}
              onChange={setDeadlineHours}
              helper={neededByIso ? `Needed by about ${formatDateTime(neededByIso)}.` : 'No deadline set. Staff will use the request priority.'}
            />
            <Field
              label="Contact phone"
              optional
              value={contactPhone}
              onChangeText={value => {
                setContactPhone(value)
                if (errors.contactPhone) setErrors(prev => ({ ...prev, contactPhone: '' }))
              }}
              placeholder="+919876543210"
              keyboardType="phone-pad"
              autoComplete="tel"
              error={errors.contactPhone}
              helper="Stored encrypted. Never shown to donors or in public views."
              maxLength={16}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <Button label="Back" icon="arrow-back" variant="secondary" onPress={() => setStep(0)} style={{ flex: 1 }} />
              <Button label="Next: Review" iconRight="arrow-forward" onPress={goNext} style={{ flex: 1.3 }} />
            </View>
          </View>
        </Card>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: 14 }}>
          <Card padding={16}>
            <AppText variant="section" style={{ marginBottom: 10 }}>
              3. Review every detail
            </AppText>
            <InfoRow label="Priority" value={priority} />
            <InfoRow label="Blood group" value={bloodGroupLabel(bloodGroup || 'UNKNOWN')} />
            <InfoRow label="Component" value={componentLabel(component)} />
            <InfoRow label="Units" value={`${unitsRequired} unit(s)`} />
            <InfoRow label="Patient" value={`${patientName.trim()}${patientAge.trim() ? `, age ${patientAge.trim()}` : ''}${patientGender ? ` · ${patientGender.replaceAll('_', ' ').toLowerCase()}` : ''}`} />
            <Divider />
            <InfoRow label="Hospital" value={hospitalMode === 'directory' ? (selectedHospital?.name ?? '—') : hospitalName.trim() || '—'} />
            <InfoRow label="Location" value={`${[area.trim(), city.trim(), district.trim(), stateName.trim()].filter(Boolean).join(', ') || '—'}`} />
            <InfoRow label="Search radius" value={`${searchRadiusKm} km`} />
            <InfoRow label="Needed by" value={neededByIso ? formatDateTime(neededByIso) : 'No deadline set'} />
            <InfoRow label="Contact phone" value={contactPhone.trim() || 'Not provided'} />
          </Card>

          <Banner tone="warning" title="Before you send">
            This creates a real SOS request in the PULSE CONNECT network. Hospital staff verify it before matching starts. It does not guarantee blood availability. Create one request for this need to avoid duplicates.
          </Banner>

          <Pressable
            onPress={() => {
              setAck(value => !value)
              setSubmitError('')
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: ack }}
            accessibilityLabel="Confirm that the details are correct"
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 10,
              padding: 12,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: ack ? c.primary : c.borderStrong,
              backgroundColor: ack ? c.primarySoft : c.surface,
            }}
          >
            <Ionicons name={ack ? 'checkbox' : 'square-outline'} size={21} color={ack ? c.primary : c.textMuted} />
            <AppText variant="small" color={ack ? 'primary' : 'secondary'} style={{ flex: 1, lineHeight: 18 }}>
              I reviewed the details and understand that this sends an emergency request to hospital coordinators.
            </AppText>
          </Pressable>

          <HoldToConfirmButton
            label="Hold to send PULSE SOS"
            holdingLabel="Keep holding to send..."
            icon="radio-button-on"
            onConfirm={() => void submit()}
            disabled={!ack || busy}
            loading={busy}
            testID="sos-hold-confirm"
          />

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Back to edit" icon="arrow-back" variant="secondary" onPress={() => setStep(1)} disabled={busy} style={{ flex: 1 }} />
            <Button label="Start over" variant="ghost" onPress={resetForm} disabled={busy} />
          </View>
        </View>
      ) : null}

      <SafetyNote>
        PULSE CONNECT does not diagnose, confirm compatibility, or decide donor eligibility. Qualified hospital and blood-bank staff confirm every clinical step. If the patient is in immediate danger, contact the nearest hospital directly.
      </SafetyNote>
    </View>
  )
}
