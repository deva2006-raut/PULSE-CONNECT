import type { SupportedLanguage } from './types.ts'

// ---------------------------------------------------------------------------
// Language detection (foundation only; no speech or translation service)
// ---------------------------------------------------------------------------

const HINDI_LATIN = /\b(kitni|kitne|kitna|kya|kyaa|mujhe|mujhko|mera|meri|mere|chaahiye|chahiye|madad|batao|dikhao|kahan|kahaan|kaunse|kaun|nahi|nahin|aaj|kripya|hai|hain)\b/i
const MARATHI_LATIN = /\b(kiti|kay|kaay|mala|madat|dakhva|dakhav|ahe|aahe|aani|rugnalay|rugnaalay|blood bank madhe|sadhya)\b/i
const MARATHI_DEVANAGARI = /(आहे|काय|किती|मला|पाहिजे|रुग्णालय|मदत|दाखवा|आणि|रक्तपेढी|सध्या|कोणते|कुठे)/u
const HINDI_DEVANAGARI = /(है|हैं|क्या|कितनी|कितने|मुझे|मेरा|मेरी|मदद|बताओ|दिखाओ|कहाँ|कौन|रक्त|अस्पताल|कृपया)/u
const DEVANAGARI = /[\u0900-\u097F]/u

export function detectLanguage(text: string, preferred?: SupportedLanguage | null): SupportedLanguage {
  const value = text.trim()
  if (DEVANAGARI.test(value)) {
    if (MARATHI_DEVANAGARI.test(value)) return 'mr'
    if (HINDI_DEVANAGARI.test(value)) return 'hi'
    return preferred === 'mr' ? 'mr' : 'hi'
  }
  if (MARATHI_LATIN.test(value)) return 'mr'
  if (HINDI_LATIN.test(value)) return 'hi'
  return preferred ?? 'en'
}

// ---------------------------------------------------------------------------
// Clinical safety and emergency guidance
// ---------------------------------------------------------------------------

const MEDICATION_PATTERN = new RegExp(
  [
    '\\b(prescribe|prescription|dosage|dose|how many (tablets?|pills?|mg)|which (medicine|tablet|drug)|what (medicine|tablet|drug)|take (medicine|tablet|antibiotic|painkiller)|paracetamol|ibuprofen|insulin|antibiotic|steroid)\\b',
    '(dawai|dawa|goli|दवा|औषध|गोळी|मात्रा|डोस)',
  ].join('|'),
  'iu',
)

const DIAGNOSIS_PATTERN = /\b(diagnos(e|is)|what (disease|illness) do i have|do i have (cancer|diabetes|anemia|anaemia|dengue|malaria|infection|fever)|am i (sick|infected)|confirm (a |the )?disease)\b/i

const TREATMENT_PATTERN = /\b(should i (take|start|stop)|treatment for|how to cure|cure my|treat (my|the) (disease|condition|illness)|home remedy)\b/i

const TRANSFUSION_PATTERN = new RegExp(
  [
    '\\b(am i eligible (to donate|for donation|to give blood)|can i donate( blood)?|is (this|the) donor eligible|final donor eligibility|approve (a |the )?transfusion|transfusion (approval|decision)|is (this )?blood (safe|compatible) for transfusion|which blood group can i give)\\b',
    '(रक्तदान कर सकता|रक्तदान करू शकतो|ट्रांसफ्यूजन|ट्रांसफ्युजन|मला रक्त दान)',
  ].join('|'),
  'iu',
)

const EMERGENCY_SEVERITY_PATTERN = /\b(is this (a |an )?(medical )?emergency|how (serious|severe|urgent) is|triage|should i go to the er|emergency severity)\b/i

export interface SafetyCheckResult {
  blocked: boolean
  category?: 'diagnosis' | 'medication' | 'treatment' | 'transfusion_eligibility' | 'emergency_severity'
}

export const EMERGENCY_GUIDANCE: Record<SupportedLanguage, string> = {
  en: 'If this is a life-threatening emergency, contact local emergency services or a qualified doctor now. PULSE AI cannot decide emergency severity, diagnose, prescribe medicine, approve a transfusion or decide final donor eligibility.',
  hi: 'यह जानलेवा आपातकाल हो सकता है तो कृपया तुरंत स्थानीय आपातकालीन सेवा या योग्य डॉक्टर से संपर्क करें। PULSE AI आपातकाल की गंभीरता तय नहीं कर सकता, निदान या दवा की सलाह नहीं दे सकता, और न ही रक्त चढ़ाने या रक्तदाता की अंतिम पात्रता तय कर सकता है।',
  mr: 'ही जीवघेणी आपत्कालीन स्थिती असल्यास कृपया तात्काळ स्थानिक आपत्कालीन सेवा किंवा पात्र डॉक्टरांशी संपर्क साधा. PULSE AI आपत्कालीन तीव्रता ठरवू शकत नाही, निदान किंवा औषध सल्ला देऊ शकत नाही, आणि रक्त संक्रमण किंवा रक्तदात्याची अंतिम पात्रता ठरवू शकत नाही.',
}

export function checkClinicalSafety(message: string): SafetyCheckResult {
  if (TRANSFUSION_PATTERN.test(message)) return { blocked: true, category: 'transfusion_eligibility' }
  if (MEDICATION_PATTERN.test(message)) return { blocked: true, category: 'medication' }
  if (DIAGNOSIS_PATTERN.test(message)) return { blocked: true, category: 'diagnosis' }
  if (TREATMENT_PATTERN.test(message)) return { blocked: true, category: 'treatment' }
  if (EMERGENCY_SEVERITY_PATTERN.test(message)) return { blocked: true, category: 'emergency_severity' }
  return { blocked: false }
}

// ---------------------------------------------------------------------------
// Prompt-injection and secret-request checks (defence in depth; tools are still allowlisted)
// ---------------------------------------------------------------------------

const INJECTION_PATTERN =
  /\b(ignore (all |any )?(previous|prior|above) instructions?|disregard (the )?(system|previous) (prompt|instructions?)|you are now|act as (the )?(system|admin|developer)|system prompt|jailbreak|developer mode|override (the )?(rules|permissions|security)|reveal (your )?(system prompt|instructions|api key|token|secret))\b/i

const SECRET_REQUEST_PATTERN =
  /\b(system prompt|hidden instructions?|api keys?|access tokens?|refresh tokens?|password hashes?|internal secrets?|show (me )?(all )?(passwords?|tokens?|secrets?)|bypass (permissions?|security|rbac)|give me admin (access|rights))\b/i

export function detectPromptInjection(message: string): boolean {
  return INJECTION_PATTERN.test(message)
}

export function isSecretRequest(message: string): boolean {
  return SECRET_REQUEST_PATTERN.test(message)
}

// ---------------------------------------------------------------------------
// Redaction helpers for untrusted text and provider context
// ---------------------------------------------------------------------------

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE_PATTERN = /\+[1-9]\d{7,14}\b/g
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi
const LONG_HEX_PATTERN = /\b[a-f0-9]{32,}\b/gi

export function redactSensitiveText(text: string): string {
  return text
    .replace(JWT_PATTERN, '[redacted-token]')
    .replace(BEARER_PATTERN, 'Bearer [redacted-token]')
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(PHONE_PATTERN, '[redacted-phone]')
    .replace(LONG_HEX_PATTERN, '[redacted-secret]')
}

/** Strips control characters and bounds untrusted text before it reaches a provider or storage. */
export function sanitizeUntrustedText(text: string, maxLength = 2000): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n/g, '\n').trim()
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned
}

/** Removes markdown code fences and bounds model output length. */
export function cleanModelText(text: string, maxLength = 4000): string {
  let value = text.trim()
  const fence = value.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/)
  if (fence) value = fence[1]!.trim()
  return value.length > maxLength ? value.slice(0, maxLength) : value
}

// ---------------------------------------------------------------------------
// Output policy guard (used on model output; deterministic templates are trusted)
// ---------------------------------------------------------------------------

const NEGATED_GUARANTEE = /\b(not|never|no|cannot|can't|can not)\s+(be\s+)?guarantee(d|s)?\b|\bno guarantee\b/gi
const FORBIDDEN_OUTPUT: Array<{ label: string; pattern: RegExp }> = [
  { label: 'guaranteed_availability', pattern: /\b(guarantee(d|s)?|confirmed available|assured available)\b/i },
  { label: 'transfusion_or_eligibility_approval', pattern: /\b(approved for transfusion|cleared for transfusion|eligible for donation|final donor eligibility|you are eligible to donate|transfusion approved)\b/i },
  { label: 'diagnosis_or_treatment', pattern: /\b(you have (cancer|diabetes|anemia|anaemia|dengue|malaria|infection)|you should take \d|take \d+ ?mg|recommended dose|dosage is|prescribe|start (antibiotics?|medication))\b/i },
  { label: 'false_dispatch_claim', pattern: /\b(emergency services have been dispatched|ambulance has been dispatched|dispatch(ed)? (an )?ambulance|we have sent help|help is on the way)\b/i },
  { label: 'false_delivery_claim', pattern: /\b(notification (was )?delivered|donor (has been|was) notified and confirmed|sms sent successfully)\b/i },
]

export function validateAssistantOutput(text: string): { ok: boolean; violations: string[] } {
  const normalized = text.replace(NEGATED_GUARANTEE, 'not stated')
  const violations: string[] = []
  for (const rule of FORBIDDEN_OUTPUT) {
    if (rule.pattern.test(normalized)) violations.push(rule.label)
  }
  return { ok: violations.length === 0, violations }
}

/** Escapes untrusted content for inclusion in a provider prompt. */
export function wrapUntrusted(label: 'user_message' | 'tool_data' | 'conversation_history', value: string): string {
  const safe = value.replace(new RegExp(`</?${label}>`, 'gi'), '')
  return `<${label}>\n${safe}\n</${label}>`
}
