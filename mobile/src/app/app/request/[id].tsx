import { useLocalSearchParams } from 'expo-router'
import RequestDetailScreen from '../../../features/requests/RequestDetailScreen'
import { Screen } from '../../../components/ui/Screen'

export default function RequestDetailRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  return (
    <Screen key={typeof id === 'string' ? id : 'missing'}>
      <RequestDetailScreen />
    </Screen>
  )
}
