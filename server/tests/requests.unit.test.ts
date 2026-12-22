import { describe, expect, it } from 'vitest'
import { decryptField, encryptField } from '../src/lib/encryption.ts'
import {
  ALL_BLOOD_GROUPS,
  COMPATIBILITY_RULES_VERSION,
  COMPONENT_CODES,
  STANDARD_GROUPS,
  candidateNote,
  checkCompatibility,
} from '../src/modules/requests/compatibility.ts'
import { distanceBand, toLifecycleStatus } from '../src/modules/requests/dto.ts'
import { haversineKm } from '../src/modules/requests/service.ts'
import type { BloodGroup, ComponentCode } from '../src/generated/prisma/client.ts'

function compatibleDonors(recipient: BloodGroup, component: ComponentCode): BloodGroup[] {
  return STANDARD_GROUPS.filter(
    donor => checkCompatibility(recipient, donor as BloodGroup, component).compatible,
  ) as BloodGroup[]
}

describe('blood compatibility rules', () => {
  it('uses a versioned ruleset and never calls a candidate approved', () => {
    expect(COMPATIBILITY_RULES_VERSION).toMatch(/^\d{4}\.\d+$/)
    const note = candidateNote('O_NEG', 'O_NEG', 'PACKED_RBC')
    expect(note).toContain('Candidate only')
    expect(note).toContain('qualified blood-bank staff must confirm')
    expect(note.length).toBeLessThanOrEqual(200)
  })

  it('matches red cells by the published ABO matrix and conservative Rh rule', () => {
    expect(compatibleDonors('O_NEG', 'PACKED_RBC')).toEqual(['O_NEG'])
    expect(compatibleDonors('O_POS', 'PACKED_RBC')).toEqual(['O_POS', 'O_NEG'])
    expect(compatibleDonors('A_POS', 'PACKED_RBC').sort()).toEqual(['A_NEG', 'A_POS', 'O_NEG', 'O_POS'])
    expect(compatibleDonors('A_NEG', 'PACKED_RBC').sort()).toEqual(['A_NEG', 'O_NEG'])
    expect(compatibleDonors('B_POS', 'WHOLE_BLOOD').sort()).toEqual(['B_NEG', 'B_POS', 'O_NEG', 'O_POS'])
    expect(compatibleDonors('B_NEG', 'WHOLE_BLOOD').sort()).toEqual(['B_NEG', 'O_NEG'])
    expect(compatibleDonors('AB_POS', 'PACKED_RBC')).toHaveLength(8)
    expect(compatibleDonors('AB_NEG', 'PACKED_RBC')).toHaveLength(4)
  })

  it('uses the reverse ABO matrix for plasma', () => {
    // O recipient can receive plasma from any ABO group; AB recipient only from AB.
    expect(compatibleDonors('O_POS', 'PLASMA')).toHaveLength(8)
    expect(compatibleDonors('AB_POS', 'PLASMA').sort()).toEqual(['AB_NEG', 'AB_POS'])
    expect(compatibleDonors('A_POS', 'PLASMA').sort()).toEqual(['AB_NEG', 'AB_POS', 'A_NEG', 'A_POS'])
    expect(compatibleDonors('B_POS', 'PLASMA').sort()).toEqual(['AB_NEG', 'AB_POS', 'B_NEG', 'B_POS'])
  })

  it('limits platelets to ABO-identical and Rh-compatible candidates', () => {
    expect(compatibleDonors('O_NEG', 'PLATELETS')).toEqual(['O_NEG'])
    expect(compatibleDonors('O_POS', 'PLATELETS')).toEqual(['O_POS', 'O_NEG'])
    expect(compatibleDonors('A_POS', 'PLATELETS').sort()).toEqual(['A_NEG', 'A_POS'])
    expect(compatibleDonors('AB_NEG', 'PLATELETS')).toEqual(['AB_NEG'])
  })

  it('allows any known group for cryoprecipitate but never an unknown group', () => {
    expect(compatibleDonors('O_NEG', 'CRYOPRECIPITATE')).toHaveLength(8)
    expect(checkCompatibility('O_NEG', 'UNKNOWN', 'CRYOPRECIPITATE').compatible).toBe(false)
    expect(checkCompatibility('UNKNOWN', 'O_NEG', 'CRYOPRECIPITATE').compatible).toBe(false)
  })

  it('proposes rare groups only for the exact same recorded group', () => {
    for (const rare of ['BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE'] as const) {
      for (const component of COMPONENT_CODES) {
        expect(checkCompatibility(rare, rare, component).compatible).toBe(true)
        expect(checkCompatibility(rare, 'O_NEG', component).compatible).toBe(false)
        expect(checkCompatibility('O_NEG', rare, component).compatible).toBe(false)
        expect(checkCompatibility(rare, 'RH_NULL', component).compatible).toBe(rare === 'RH_NULL')
      }
    }
  })

  it('never proposes candidates for an unknown recipient group', () => {
    for (const component of COMPONENT_CODES) {
      for (const donor of ALL_BLOOD_GROUPS) {
        expect(checkCompatibility('UNKNOWN', donor, component).compatible, `${component} ${donor}`).toBe(false)
      }
    }
  })

  it('returns a complete, deterministic result for every 8 groups x 5 components cell', () => {
    for (const recipient of STANDARD_GROUPS) {
      for (const component of COMPONENT_CODES) {
        for (const donor of STANDARD_GROUPS) {
          const result = checkCompatibility(recipient, donor, component)
          expect(typeof result.compatible).toBe('boolean')
          expect(typeof result.exact).toBe('boolean')
          expect(result.reason.length).toBeGreaterThan(10)
        }
      }
    }
  })
})

describe('distance and location helpers', () => {
  it('computes haversine distance in km', () => {
    const same = haversineKm(21.1458, 79.0882, 21.1458, 79.0882)
    expect(same).toBeCloseTo(0, 5)
    const nagpurToMumbai = haversineKm(21.1458, 79.0882, 19.076, 72.8777)
    expect(nagpurToMumbai).toBeGreaterThan(670)
    expect(nagpurToMumbai).toBeLessThan(710)
  })

  it('rounds distances into coarse bands so exact positions are not revealed', () => {
    expect(distanceBand(null)).toBeNull()
    expect(distanceBand(0)).toBe('0-5 km')
    expect(distanceBand(4.9)).toBe('0-5 km')
    expect(distanceBand(5)).toBe('5-10 km')
    expect(distanceBand(12.3)).toBe('10-15 km')
  })
})

describe('SOS lifecycle mapping', () => {
  it('maps every existing database status to the requested SOS lifecycle', () => {
    expect(toLifecycleStatus('SUBMITTED')).toBe('PENDING')
    expect(toLifecycleStatus('VALIDATED')).toBe('VERIFIED')
    expect(toLifecycleStatus('MATCHING')).toBe('MATCHING')
    expect(toLifecycleStatus('DONORS_NOTIFIED')).toBe('MATCHING')
    expect(toLifecycleStatus('ESCALATED')).toBe('MATCHING')
    expect(toLifecycleStatus('DONOR_RESPONDED')).toBe('MATCHED')
    expect(toLifecycleStatus('HOSPITAL_CONFIRMED')).toBe('IN_PROGRESS')
    expect(toLifecycleStatus('FULFILLED')).toBe('FULFILLED')
    expect(toLifecycleStatus('CANCELLED')).toBe('CANCELLED')
    expect(toLifecycleStatus('EXPIRED')).toBe('EXPIRED')
  })
})

describe('field encryption', () => {
  it('encrypts and decrypts sensitive text with a versioned random IV', () => {
    const phone = '+919876543210'
    const first = encryptField(phone)
    const second = encryptField(phone)
    expect(first.startsWith('v1:')).toBe(true)
    expect(first).not.toContain(phone)
    expect(second).not.toBe(first)
    expect(decryptField(first)).toBe(phone)
    expect(decryptField(second)).toBe(phone)
  })

  it('rejects tampered ciphertext and unsupported formats', () => {
    const encrypted = encryptField('+919876543210')
    const parts = encrypted.split(':')
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:AAAA${parts[3]?.slice(4) ?? ''}`
    expect(() => decryptField(tampered)).toThrow()
    expect(() => decryptField('plaintext')).toThrow()
  })
})
