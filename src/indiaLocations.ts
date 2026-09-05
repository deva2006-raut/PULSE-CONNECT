export type IndiaLocation = { state: string; district: string; tehsil: string; village: string }

export const indiaStates = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
] as const

// Demo seed keeps the cascading selector useful offline. Replace this adapter with
// official LGD/ state-directory data in production; village data is too large to ship in the client bundle.
const demoDistricts: Record<string, string[]> = {
  Maharashtra: ['Nagpur', 'Mumbai City', 'Pune', 'Nashik', 'Aurangabad', 'Thane', 'Kolhapur'],
  Karnataka: ['Bengaluru Urban', 'Mysuru', 'Mangaluru', 'Belagavi', 'Hubballi-Dharwad'],
  Gujarat: ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Gandhinagar'],
  Delhi: ['Central Delhi', 'East Delhi', 'New Delhi', 'North Delhi', 'South Delhi'],
  'Tamil Nadu': ['Chennai', 'Coimbatore', 'Madurai', 'Salem', 'Tiruchirappalli'],
  Telangana: ['Hyderabad', 'Warangal', 'Nizamabad', 'Karimnagar'],
  'West Bengal': ['Kolkata', 'Howrah', 'Darjeeling', 'North 24 Parganas'],
  Rajasthan: ['Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Ajmer'],
  'Uttar Pradesh': ['Lucknow', 'Kanpur Nagar', 'Varanasi', 'Prayagraj', 'Agra'],
}

export function districtsForState(state: string) {
  return demoDistricts[state] ?? []
}

export function locationLabel(location: IndiaLocation) {
  return [location.village, location.tehsil, location.district, location.state].filter(Boolean).join(', ')
}

export async function fetchIndiaLocations(parent: Partial<IndiaLocation>) {
  const endpoint = import.meta.env.VITE_LOCATION_API_URL
  if (!endpoint) return [] as string[]
  const params = new URLSearchParams(Object.entries(parent).filter(([, value]) => Boolean(value)) as string[][])
  const response = await fetch(`${endpoint}?${params.toString()}`)
  if (!response.ok) throw new Error('Location directory unavailable')
  return response.json() as Promise<string[]>
}
