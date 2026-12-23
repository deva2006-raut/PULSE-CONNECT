import { View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import type { SosRequest } from '../../api/types'
import { AppText } from '../../components/ui/AppText'
import { Card } from '../../components/ui/Card'
import { StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { bloodGroupLabel, componentLabel, formatDateTime, isSynthetic, relativeTime } from '../../utils/format'

export function requestIsSynthetic(request: SosRequest): boolean {
  return isSynthetic(request.patientName, request.hospital.name, request.code)
}

export function RequestCard({ request, onPress }: { request: SosRequest; onPress?: () => void }) {
  const { theme } = useTheme()
  const c = theme.colors
  const clinical = `${bloodGroupLabel(request.bloodGroup)} · ${componentLabel(request.component)}`
  return (
    <Card onPress={onPress} padding={14} accessibilityLabel={`Request ${request.code}, status ${request.status}`}>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <AppText variant="bodyStrong">{request.code}</AppText>
            {requestIsSynthetic(request) ? <SyntheticBadge /> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <StatusBadge status={request.priority} />
            <StatusBadge status={request.status} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              minWidth: 58,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: theme.radius.md,
              backgroundColor: request.priority === 'CRITICAL' ? c.criticalSoft : c.primarySoft,
              alignItems: 'center',
            }}
          >
            <AppText variant="section" color={request.priority === 'CRITICAL' ? 'critical' : 'primary'}>
              {bloodGroupLabel(request.bloodGroup)}
            </AppText>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {clinical}
            </AppText>
            <AppText variant="small" color="secondary" numberOfLines={1}>
              {request.unitsRequired} unit{request.unitsRequired === 1 ? '' : 's'} needed
              {request.patientName ? ` · ${request.patientName}` : ''}
            </AppText>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' }}>
          <AppText variant="small" color="secondary" style={{ flexShrink: 1 }}>
            {request.hospital.name} · {request.district}, {request.state}
          </AppText>
          <AppText variant="caption" color="muted">
            {request.neededBy ? `Needed by ${formatDateTime(request.neededBy)}` : `Created ${relativeTime(request.createdAt)}`}
          </AppText>
        </View>
        {request.unitsFulfilled > 0 ? (
          <AppText variant="caption" color="muted">
            Units fulfilled: {request.unitsFulfilled} of {request.unitsRequired}
          </AppText>
        ) : null}
      </View>
    </Card>
  )
}
