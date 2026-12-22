import type { BloodGroup, ComponentCode } from '../../generated/prisma/client.ts'

/**
 * Blood group / component compatibility rules used ONLY to propose donor candidates.
 *
 * Safety boundary:
 * - This module never approves a transfusion or declares a donor eligible.
 * - Candidates are always shown with a note that qualified hospital / blood-bank
 *   staff must confirm ABO/Rh compatibility, cross-matching and donor eligibility.
 * - Rules follow published general ABO/Rh compatibility principles (for example
 *   WHO Safe Blood and Blood Products, AABB blood component compatibility tables and
 *   UK JPAC red cell / plasma / platelet guidance). They are configuration, not
 *   medical advice, and need documented review and sign-off by qualified blood-bank
 *   professionals before production use.
 */

export const COMPATIBILITY_RULES_VERSION = '2026.1'
export const COMPATIBILITY_RULES_SOURCE =
  'Published general ABO/Rh red cell, plasma, platelet and cryoprecipitate compatibility principles (WHO / AABB / JPAC). Pending documented clinical sign-off.'

export type CompatibilityResult = {
  compatible: boolean
  exact: boolean
  reason: string
}

export const STANDARD_GROUPS = ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG'] as const
export const RARE_GROUPS = ['BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE'] as const
export const ALL_BLOOD_GROUPS = [...STANDARD_GROUPS, ...RARE_GROUPS, 'UNKNOWN'] as const
export const COMPONENT_CODES = ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] as const

type StandardGroup = (typeof STANDARD_GROUPS)[number]
type Abo = 'A' | 'B' | 'AB' | 'O'

function splitGroup(group: BloodGroup): { abo: Abo; rh: 'POS' | 'NEG' } | null {
  if ((STANDARD_GROUPS as readonly string[]).includes(group)) {
    const [abo, rh] = group.split('_') as [Abo, 'POS' | 'NEG']
    return { abo, rh }
  }
  return null
}

// Donor ABO groups whose red cells a recipient ABO group may receive.
const RBC_DONOR_ABO: Record<Abo, readonly Abo[]> = {
  O: ['O'],
  A: ['A', 'O'],
  B: ['B', 'O'],
  AB: ['AB', 'A', 'B', 'O'],
}

// Donor ABO groups whose plasma a recipient ABO group may receive (reverse of red cells).
const PLASMA_DONOR_ABO: Record<Abo, readonly Abo[]> = {
  O: ['O', 'A', 'B', 'AB'],
  A: ['A', 'AB'],
  B: ['B', 'AB'],
  AB: ['AB'],
}

function rbcCompatible(recipient: StandardGroup, donor: StandardGroup): CompatibilityResult {
  const r = splitGroup(recipient)
  const d = splitGroup(donor)
  if (!r || !d) return { compatible: false, exact: false, reason: 'Unknown blood group.' }
  const exact = r.abo === d.abo && r.rh === d.rh
  if (!RBC_DONOR_ABO[r.abo].includes(d.abo)) {
    return { compatible: false, exact, reason: 'Donor ABO group is not compatible with the recipient for red cells.' }
  }
  if (r.rh === 'NEG' && d.rh === 'POS') {
    return {
      compatible: false,
      exact,
      reason: 'Rh-positive red cells are not proposed for an Rh-negative recipient by this conservative engine.',
    }
  }
  return {
    compatible: true,
    exact,
    reason: exact
      ? 'ABO and Rh group match recorded in the donor profile.'
      : 'ABO/Rh compatibility is possible by the published red cell matrix. Cross-match and clinical confirmation are required.',
  }
}

function plasmaCompatible(recipient: StandardGroup, donor: StandardGroup): CompatibilityResult {
  const r = splitGroup(recipient)
  const d = splitGroup(donor)
  if (!r || !d) return { compatible: false, exact: false, reason: 'Unknown blood group.' }
  const exact = r.abo === d.abo && r.rh === d.rh
  if (!PLASMA_DONOR_ABO[r.abo].includes(d.abo)) {
    return { compatible: false, exact, reason: 'Donor plasma ABO group is not compatible with the recipient.' }
  }
  return {
    compatible: true,
    exact,
    reason: exact
      ? 'ABO and Rh group match recorded in the donor profile.'
      : 'ABO compatibility is possible by the published plasma matrix (reverse ABO rule). Blood-bank staff must confirm.',
  }
}

function plateletsCompatible(recipient: StandardGroup, donor: StandardGroup): CompatibilityResult {
  const r = splitGroup(recipient)
  const d = splitGroup(donor)
  if (!r || !d) return { compatible: false, exact: false, reason: 'Unknown blood group.' }
  const exact = r.abo === d.abo && r.rh === d.rh
  // Conservative: only ABO-identical platelets are proposed automatically.
  if (r.abo !== d.abo) {
    return {
      compatible: false,
      exact,
      reason: 'Platelets are limited to ABO-identical candidates by this conservative engine; non-identical use needs blood-bank approval.',
    }
  }
  if (r.rh === 'NEG' && d.rh === 'POS') {
    return {
      compatible: false,
      exact,
      reason: 'Rh-positive platelets are not proposed for an Rh-negative recipient by this conservative engine.',
    }
  }
  return {
    compatible: true,
    exact,
    reason: exact
      ? 'ABO and Rh group match recorded in the donor profile.'
      : 'ABO-identical, Rh-compatible platelets. Blood-bank staff must confirm.',
  }
}

function cryoprecipitateCompatible(recipient: StandardGroup, donor: StandardGroup): CompatibilityResult {
  const exact = recipient === donor
  // Cryoprecipitate does not need routine ABO/Rh matching, but the donor group must be known.
  return {
    compatible: Boolean(splitGroup(recipient) && splitGroup(donor)),
    exact,
    reason: exact
      ? 'ABO and Rh group match recorded in the donor profile.'
      : 'ABO/Rh matching is not routine for cryoprecipitate. Blood-bank staff must confirm product selection.',
  }
}

/**
 * Returns whether a donor may be proposed for a recipient request. `compatible: true`
 * means "candidate for professional review", never "approved transfusion".
 */
export function checkCompatibility(
  recipient: BloodGroup,
  donor: BloodGroup,
  component: ComponentCode,
): CompatibilityResult {
  if (recipient === 'UNKNOWN' || donor === 'UNKNOWN') {
    return { compatible: false, exact: false, reason: 'Blood group is unknown. Manual blood-bank coordination is required.' }
  }

  const recipientRare = (RARE_GROUPS as readonly string[]).includes(recipient)
  const donorRare = (RARE_GROUPS as readonly string[]).includes(donor)
  if (recipientRare || donorRare) {
    if (recipient === donor) {
      return {
        compatible: true,
        exact: true,
        reason: 'Exact match for a rare blood group. Specialist blood-bank coordination and clinical confirmation are required.',
      }
    }
    return {
      compatible: false,
      exact: false,
      reason: 'Rare blood groups are only proposed for the exact same recorded group. Manual blood-bank coordination is required.',
    }
  }

  const r = recipient as StandardGroup
  const d = donor as StandardGroup
  switch (component) {
    case 'WHOLE_BLOOD':
    case 'PACKED_RBC':
      return rbcCompatible(r, d)
    case 'PLASMA':
      return plasmaCompatible(r, d)
    case 'PLATELETS':
      return plateletsCompatible(r, d)
    case 'CRYOPRECIPITATE':
      return cryoprecipitateCompatible(r, d)
    default:
      return { compatible: false, exact: false, reason: 'Unsupported component code.' }
  }
}

/** Short label stored with a match. Always carries the non-clinical disclaimer. */
export function candidateNote(recipient: BloodGroup, donor: BloodGroup, component: ComponentCode): string {
  const result = checkCompatibility(recipient, donor, component)
  return `${result.reason} Candidate only; qualified blood-bank staff must confirm compatibility and donor eligibility.`.slice(0, 200)
}
