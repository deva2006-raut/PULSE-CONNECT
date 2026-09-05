export type LocationKind = 'state' | 'district' | 'city' | 'local area'
export type IndiaLocationResult = { id: string; label: string; state: string; district?: string; city?: string; localArea?: string; kind: LocationKind; aliases?: string[] }

// Keep the client lightweight. Production deployments should point this adapter at
// an official LGD/State directory endpoint through VITE_LOCATION_API_URL.
export const demoIndiaLocations: IndiaLocationResult[] = [
  { id: 'mh-nagpur', label: 'Nagpur, Maharashtra', state: 'Maharashtra', district: 'Nagpur', city: 'Nagpur', kind: 'city', aliases: ['नागपुर', 'नागपूर', 'Naga'] },
  { id: 'mh-pune', label: 'Pune, Maharashtra', state: 'Maharashtra', district: 'Pune', city: 'Pune', kind: 'city', aliases: ['पुणे', 'Poona'] },
  { id: 'dl-delhi', label: 'Delhi, India', state: 'Delhi', district: 'New Delhi', city: 'Delhi', kind: 'city', aliases: ['दिल्ली', 'Dilli'] },
  { id: 'ka-bengaluru', label: 'Bengaluru, Karnataka', state: 'Karnataka', district: 'Bengaluru Urban', city: 'Bengaluru', kind: 'city', aliases: ['Bangalore', 'ಬೆಂಗಳೂರು'] },
  { id: 'tn-chennai', label: 'Chennai, Tamil Nadu', state: 'Tamil Nadu', district: 'Chennai', city: 'Chennai', kind: 'city', aliases: ['चेन्नई', 'Madras'] },
  { id: 'tg-hyderabad', label: 'Hyderabad, Telangana', state: 'Telangana', district: 'Hyderabad', city: 'Hyderabad', kind: 'city', aliases: ['हैदराबाद'] },
  { id: 'wb-kolkata', label: 'Kolkata, West Bengal', state: 'West Bengal', district: 'Kolkata', city: 'Kolkata', kind: 'city', aliases: ['কলকাতা', 'Calcutta'] },
  { id: 'gj-ahmedabad', label: 'Ahmedabad, Gujarat', state: 'Gujarat', district: 'Ahmedabad', city: 'Ahmedabad', kind: 'city', aliases: ['અમદાવાદ'] },
  { id: 'rj-jaipur', label: 'Jaipur, Rajasthan', state: 'Rajasthan', district: 'Jaipur', city: 'Jaipur', kind: 'city', aliases: ['जयपुर'] },
  { id: 'up-lucknow', label: 'Lucknow, Uttar Pradesh', state: 'Uttar Pradesh', district: 'Lucknow', city: 'Lucknow', kind: 'city', aliases: ['लखनऊ'] },
]

const fold = (value: string) => value.normalize('NFKD').toLocaleLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '')
const distance = (a: string, b: string) => { const row = Array.from({ length: b.length + 1 }, (_, index) => index); for (let i = 1; i <= a.length; i += 1) { let previous = row[0]; row[0] = i; for (let j = 1; j <= b.length; j += 1) { const next = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1)); previous = next } } return row[b.length] }
export function searchIndiaLocations(query: string, locations = demoIndiaLocations) { const needle = fold(query.trim()); if (!needle) return locations.slice(0, 6); return locations.map(item => { const haystack = [item.label, item.state, item.district, item.city, item.localArea, ...(item.aliases ?? [])].filter(Boolean).map(value => fold(value as string)); const score = Math.min(...haystack.map(value => value.startsWith(needle) ? 0 : value.includes(needle) ? 1 : distance(needle, value) <= Math.max(2, Math.round(needle.length / 3)) ? 2 : 9)); return { item, score } }).filter(result => result.score < 9).sort((a, b) => a.score - b.score).map(result => result.item).slice(0, 8) }
export async function searchIndiaLocationsApi(query: string) { const endpoint = import.meta.env.VITE_LOCATION_API_URL; if (!endpoint) return searchIndiaLocations(query); const response = await fetch(`${endpoint}/search?q=${encodeURIComponent(query)}`); if (!response.ok) throw new Error('India location service unavailable'); return response.json() as Promise<IndiaLocationResult[]> }
