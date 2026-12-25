import { DETECTION_RULE_IDS, FLAG_SEVERITIES, FLAG_STATUSES, REVIEW_DECISIONS } from './rules.ts'

/** Rule ids accepted by admin filters: scanned rules plus the existing legacy duplicate rule. */
export const ALL_RULE_IDS = [...DETECTION_RULE_IDS, 'DUPLICATE_REQUEST'] as const
export { FLAG_SEVERITIES, FLAG_STATUSES, REVIEW_DECISIONS }
