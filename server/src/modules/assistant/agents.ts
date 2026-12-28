import type { AgentDefinition, AgentId, AssistantActor, SuggestedAction, ToolMetadata } from './types.ts'

// ---------------------------------------------------------------------------
// Agent catalogue (A–G). Each agent is a logical, independently testable module.
// ---------------------------------------------------------------------------

export const AGENTS: Record<AgentId, AgentDefinition> = {
  general: {
    id: 'general',
    code: 'G',
    name: 'General Conversation Agent',
    description: 'Greets users, explains the platform, routes operational questions and guides safe navigation.',
    allowedTools: ['get_my_profile', 'get_my_documents', 'get_shared_documents', 'get_document_summary', 'get_document_status', 'get_operational_status', 'get_community_campaigns'],
    defaultTool: 'get_my_profile',
    requiredPermissions: [],
  },
  emergency: {
    id: 'emergency',
    code: 'A',
    name: 'Emergency Intelligence Agent',
    description: 'Explains SOS workflows and retrieves authorized emergency request status and matching progress.',
    allowedTools: ['get_my_sos_requests', 'get_sos_request_status'],
    defaultTool: 'get_my_sos_requests',
    requiredPermissions: ['requests.create'],
  },
  hospital: {
    id: 'hospital',
    code: 'B',
    name: 'Hospital Intelligence Agent',
    description: 'Searches verified hospitals and shows authorized hospital dashboard and incoming request information.',
    allowedTools: ['get_verified_hospitals', 'get_my_hospital_dashboard'],
    defaultTool: 'get_verified_hospitals',
    requiredPermissions: [],
  },
  blood_bank: {
    id: 'blood_bank',
    code: 'C',
    name: 'Blood Bank Intelligence Agent',
    description: 'Shows authorized inventory summaries, low-stock and near-expiry alerts, reservations and transfer states.',
    allowedTools: ['get_my_blood_bank_inventory', 'get_inventory_alerts'],
    defaultTool: 'get_inventory_alerts',
    requiredPermissions: ['inventory.read'],
  },
  donor: {
    id: 'donor',
    code: 'D',
    name: 'Donor Intelligence Agent',
    description: 'Explains donor profile, consent and availability status and lists the donor’s own match offers.',
    allowedTools: ['get_my_donor_profile', 'get_my_donor_matches'],
    defaultTool: 'get_my_donor_matches',
    requiredPermissions: ['donors.manage.self'],
  },
  network: {
    id: 'network',
    code: 'E',
    name: 'Network & Predictive Intelligence Agent',
    description: 'Summarizes verified network facilities and aggregate availability, plus read-only predictive forecasts with confidence, limitations and data gaps.',
    allowedTools: [
      'get_network_availability',
      'get_verified_hospitals',
      'get_my_transfers',
      'get_predictive_overview',
      'get_blood_demand_forecast',
      'get_inventory_forecast',
      'get_digital_twin_summary',
      'get_resource_recommendations',
      'get_command_center_summary',
    ],
    defaultTool: 'get_network_availability',
    requiredPermissions: ['transfers.manage', 'analytics.read'],
  },
  admin: {
    id: 'admin',
    code: 'F',
    name: 'Administrative Intelligence Agent',
    description: 'Summarizes pending facility verification, authorized account information and read-only TrustGuard advisory flag counts for administrators.',
    allowedTools: ['get_pending_facility_verifications', 'get_authorized_user_summary', 'get_trustguard_summary'],
    defaultTool: 'get_pending_facility_verifications',
    requiredPermissions: ['verifications.review', 'users.manage', 'flags.review'],
  },
}

export const AGENT_LIST: AgentDefinition[] = [
  AGENTS.general,
  AGENTS.emergency,
  AGENTS.hospital,
  AGENTS.blood_bank,
  AGENTS.donor,
  AGENTS.network,
  AGENTS.admin,
]

export function isToolPermitted(meta: ToolMetadata, actor: AssistantActor): boolean {
  return !meta.requiredPermission || actor.permissions.includes(meta.requiredPermission)
}

export function availableToolNames(tools: ToolMetadata[], actor: AssistantActor): string[] {
  return tools.filter(tool => isToolPermitted(tool, actor)).map(tool => tool.name)
}

export function agentHasPermission(agent: AgentDefinition, actor: AssistantActor): boolean {
  if (agent.requiredPermissions.length === 0) return true
  return agent.requiredPermissions.some(permission => actor.permissions.includes(permission))
}

// ---------------------------------------------------------------------------
// Write-intent guidance. Milestone D has NO write tools: the assistant never executes changes.
// ---------------------------------------------------------------------------

const WRITE_INTENTS: Array<{ pattern: RegExp; target: string; label: string; description: string }> = [
  {
    pattern: /\b(create|submit|raise|file|start|make|new|register)\b[^.!?]{0,30}\b(sos|emergency request|blood request|request)\b/i,
    target: 'sos',
    label: 'Open the SOS request form',
    description: 'The form validates fields, adds an idempotency key and asks you to hold to confirm.',
  },
  {
    pattern: /\b(accept|decline|reject)\b[^.!?]{0,25}\b(offer|match|donation offer|invitation)\b/i,
    target: 'home',
    label: 'Open donor offers',
    description: 'Respond from the donor workspace with confirmation.',
  },
  {
    pattern: /\b(update|change|set)\b[^.!?]{0,25}\bavailability\b/i,
    target: 'privacy',
    label: 'Open availability and consent controls',
    description: 'Availability changes are confirmed and enforced by the backend.',
  },
  {
    pattern: /\b(update|edit|change)\b[^.!?]{0,25}\b(facility|hospital profile|blood bank profile)\b/i,
    target: 'facility',
    label: 'Open facility profile',
    description: 'Facility edits are validated and audited by the API.',
  },
  {
    pattern: /\b(reserve|release|quarantine|discard|adjust|issue)\b[^.!?]{0,25}\b(unit|units|inventory|stock|reservation)\b/i,
    target: 'inventory',
    label: 'Open inventory actions',
    description: 'Inventory changes require a confirmation and an audit trail.',
  },
  {
    pattern: /\b(approve|reject|verify)\b[^.!?]{0,25}\b(facility|hospital|blood bank|verification|transfer)\b/i,
    target: 'verify',
    label: 'Open the staff or admin review screen',
    description: 'Verification and transfer decisions stay in the permission-controlled workflow.',
  },
  {
    pattern: /\b(ban|unban|block|suspend|deactivate|activate|change)\b[^.!?]{0,25}\b(user|account|status|roles?)\b/i,
    target: 'users',
    label: 'Open user management',
    description: 'Account status and role changes require an admin confirmation. PULSE AI never bans or suspends accounts.',
  },
  {
    pattern: /\b(clear|confirm|escalate|review|reopen|dismiss|close)\b[^.!?]{0,25}\b(flag|trustguard|trust guard|trust flag|investigation)\b/i,
    target: 'admin',
    label: 'Open the TrustGuard review queue',
    description: 'TrustGuard review decisions need an authorised reviewer, notes and an audit entry. PULSE AI cannot decide flags.',
  },
  {
    pattern: /\b(restock|auto[- ]?(reserve|discard|transfer|issue|adjust)|purchase (blood|units?|stock)|procure (blood|units?|stock)|place (a |an )?(purchase |stock )?order)\b/i,
    target: 'inventory',
    label: 'Open inventory planning',
    description: 'Forecasts and recommendations are advisory. PULSE AI cannot purchase, reserve, discard, issue or transfer stock; authorised staff decide and confirm every inventory action.',
  },
  {
    pattern: /\b(upload|attach|delete|remove|share|unshare|revoke|replace|rename|retry)\b[^.!?]{0,35}\b(document|documents|medical report|lab report|blood report|prescription|discharge summary|certificate|file)\b/i,
    target: 'documents',
    label: 'Open Document Intelligence',
    description: 'Uploads, versions, sharing, retries and deletions stay in the owner-controlled Document Intelligence screen. Sharing requires explicit patient consent. PULSE AI cannot upload, share, revoke, retry or delete documents.',
  },
  {
    pattern: /\b(dispatch|send|call)\b[^.!?]{0,25}\b(ambulance|vehicle|emergency unit)\b/i,
    target: 'requests',
    label: 'Open SOS & requests',
    description: 'PULSE AI cannot dispatch ambulances or execute emergency transfers. Use authorized coordination workflows.',
  },
  {
    pattern: /\b(auto[- ]?route|execute|trigger|initiate)\b[^.!?]{0,25}\b(transfer|blood transfer|rebalance|rebalancing)\b/i,
    target: 'resource-router',
    label: 'Open Resource Router',
    description: 'Resource Router recommendations are advisory only. Authorized staff must review and approve transfers manually.',
  },
]

export interface WriteIntent {
  target: string
  label: string
  description: string
}

export function detectWriteIntent(message: string): WriteIntent | null {
  for (const entry of WRITE_INTENTS) {
    if (entry.pattern.test(message)) {
      return { target: entry.target, label: entry.label, description: entry.description }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Deterministic intent router (works without an LLM; also validates / grounds LLM plans)
// ---------------------------------------------------------------------------

export interface RoutedToolCall {
  tool: string
  arguments: Record<string, unknown>
}

export interface RoutedIntent {
  agent: AgentId
  intent: string
  toolCalls: RoutedToolCall[]
  confidence: number
  permissionGap: boolean
}

const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i

function pickTool(agent: AgentId, tool: string, args: Record<string, unknown>, allowed: Set<string>): RoutedToolCall[] {
  const agentDef = AGENTS[agent]
  if (!agentDef.allowedTools.includes(tool)) return []
  if (!allowed.has(tool)) return []
  return [{ tool, arguments: args }]
}

export function routeMessage(
  message: string,
  actor: AssistantActor,
  tools: ToolMetadata[],
  lastAgent?: AgentId | null,
): RoutedIntent {
  const text = message.trim()
  const lower = text.toLowerCase()
  const allowed = new Set(availableToolNames(tools, actor))
  const hasTool = (agent: AgentId): boolean => AGENTS[agent].allowedTools.some(name => allowed.has(name))

  const finish = (
    agent: AgentId,
    intent: string,
    toolCalls: RoutedToolCall[],
    confidence: number,
    explicit = true,
  ): RoutedIntent => {
    const needsData = intent !== 'sos_help' && intent !== 'help' && intent !== 'greeting' && intent !== 'general' && intent !== 'follow_up_default'
    const permissionGap = explicit && needsData && !hasTool(agent)
    return { agent, intent, toolCalls, confidence, permissionGap }
  }

  // 1. A specific request identifier takes priority for status questions.
  const uuid = text.match(UUID_PATTERN)?.[0]
  if (
    uuid &&
    /\b(request|sos|emergency|status|track|timeline|case)\b/i.test(lower) &&
    !/\b(documents?|medical records?|lab reports?|blood reports?|prescriptions?|discharge summar(y|ies)|medical certificates?|files?)\b/i.test(lower)
  ) {
    return finish('emergency', 'request_status', pickTool('emergency', 'get_sos_request_status', { requestId: uuid }, allowed), 0.95)
  }

  // 2. SOS workflow explanation (no data needed).
  if (/\b(how (do|does|to)|explain|what is|guide|steps?|workflow|process)\b[^.?]{0,40}\b(sos|request|matching|donor matching|rescue)\b/i.test(lower)) {
    return finish('emergency', 'sos_help', [], 0.85)
  }

  // 3. Emergency requests and request status (own or hospital-scoped by the service).
  if (/\b(sos|emergency requests?|blood requests?|pending requests?|open requests?|my requests?|our requests?|incoming requests?|request queue|request status|request timeline|matching progress|escalat(e|ed|ion)|track (my |the )?request)\b|(आपत्कालीन|रक्त विनंती|माझ्या विनंत्या|मेरी रिक्वेस्ट|मेरी रिक्वेस्ट|मेरे अनुरोध)/iu.test(lower)) {
    const intent = /\b(pending|open|active|waiting)\b|(प्रलंबित|बाकी|लंबित)/iu.test(lower) ? 'pending_requests' : 'my_requests'
    return finish('emergency', intent, pickTool('emergency', 'get_my_sos_requests', { limit: 25 }, allowed), 0.9)
  }

  // 4. Donor profile, consent and match offers.
  if (
    (/\b(donation offers?|donor offers?|pending offers?|donor matches?|my matches|pending donation|donor profile|donor card|my consents?|my availability|my blood group|donor status)\b|(रक्तदाता|डोनर|माझ्या ऑफर|माझी उपलब्धता|मेरा रक्त समूह|मेरी उपलब्धता|सहमति)/iu.test(lower))
  ) {
    if (/\b(offers?|matches?|invitations?|requests?)\b|(ऑफर|विनंत्या)/iu.test(lower)) {
      return finish('donor', 'donor_offers', pickTool('donor', 'get_my_donor_matches', {}, allowed), 0.9)
    }
    return finish('donor', 'donor_profile', pickTool('donor', 'get_my_donor_profile', {}, allowed), 0.85)
  }

  // 4a. Operational status (read-only): live, cached, stale or unavailable service state.
  if (/(\b(operational status|system status|services? status|live status|live data|realtime status|real[- ]?time status|is (the )?real[- ]?time|connection status|live updates?|stale data|cached data|current operational|what is live|any live (updates?|events?))\b|(लाइव स्थिति|सिस्टम स्थिति|ऑपरेशनल स्थिति))/iu.test(lower)) {
    return finish('general', 'operational_status', pickTool('general', 'get_operational_status', {}, allowed), 0.9)
  }

  // 4a1. Milestone J: Digital Twin (read-only summary)
  if (/\b(digital twin|simulation|simulations|what[- ]if scenario|scenario comparison)\b/i.test(lower)) {
    const calls = pickTool('network', 'get_digital_twin_summary', {}, allowed)
    const result = finish('network', 'digital_twin_summary', calls, 0.9)
    if (calls.length === 0) return { ...result, permissionGap: true }
    return result
  }

  // 4a2. Milestone J: Resource Router Intelligence (read-only advisory recommendations)
  if (/\b(resource router|resource recommendations?|alternative blood bank|nearby blood bank|shortage routing|where can we source|recommended blood banks?)\b/i.test(lower)) {
    const calls = pickTool('network', 'get_resource_recommendations', { requiredUnits: 4, maxResults: 5 }, allowed)
    const result = finish('network', 'resource_recommendations', calls, 0.9)
    if (calls.length === 0) return { ...result, permissionGap: true }
    return result
  }

  // 4a3. Milestone J: Healthcare Command Center (read-only aggregate overview)
  if (/\b(command center|command centre|network operations dashboard|ecosystem overview)\b/i.test(lower)) {
    const calls = pickTool('network', 'get_command_center_summary', { horizonDays: 7 }, allowed)
    const result = finish('network', 'command_center_summary', calls, 0.9)
    if (calls.length === 0) return { ...result, permissionGap: true }
    return result
  }

  // 4a4. Milestone J: Community Donation Campaigns (safe aggregate listing)
  if (/\b(campaigns?|donation camp|donation camps|blood drive|blood drives|community donation|volunteer drive)\b/i.test(lower)) {
    return finish('general', 'community_campaigns', pickTool('general', 'get_community_campaigns', { limit: 10 }, allowed), 0.88)
  }

  // 4b. Predictive Intelligence (read-only, analytics.read; always labelled unvalidated).
  const predictiveIntent =
    /\b(predict|predictive|forecast|forecasts|forecasted|depletion|expected demand|demand trend|demand forecast|increasing demand|early[- ]warning|donor (availability|response) trend|supply gap|replenishment (planner|planning|urgency|recommendation)|projected (demand|usage|stock)|unusual (increase|rise) in (sos|requests?|emergency))\b/i.test(lower) ||
    /\bwhich (blood )?(components?|inventory|stock|facilit(y|ies))\b[^.?]{0,55}\b(shortage|shortages|may face|may need attention|need attention|depletion|increasing demand)\b/i.test(lower) ||
    /\b(what|which)\b[^.?]{0,40}\b(expected|forecast|future)\b[^.?]{0,30}\b(demand|need|shortage|trend)\b/i.test(lower) ||
    /\b(expected demand trend|blood components? (that )?may (face|have) shortages?)\b/i.test(lower)
  if (predictiveIntent) {
    const calls = pickTool('network', 'get_predictive_overview', { horizonDays: 7 }, allowed)
    const result = finish('network', 'predictive_overview', calls, 0.9)
    // A forecast question without analytics.read must return the permission boundary, not fallback data.
    if (calls.length === 0) return { ...result, permissionGap: true }
    return result
  }

  // 4c. Document Intelligence (read-only; owner metadata, shared metadata and stored summaries only).
  if (/\b(documents?|medical records?|lab reports?|blood reports?|prescriptions?|discharge summar(y|ies)|medical certificates?|ocr text|uploaded files?|document summary|report summary|report status)\b|(दस्तऐवज|कागदपत्र|रिपोर्ट|प्रिस्क्रिप्शन|औषधाची चिठ्ठी)/iu.test(lower)) {
    const documentUuid = text.match(UUID_PATTERN)?.[0]
    if (documentUuid) {
      const statusIntent = /\b(status|processing|processed|failed|failure|error|retry|attempts?|progress|history|ocr)\b/i.test(lower)
      const docPermission = actor.permissions.includes('documents.manage.own') || actor.permissions.includes('documents.read')
      const calls = docPermission
        ? pickTool('general', statusIntent ? 'get_document_status' : 'get_document_summary', { documentId: documentUuid }, allowed)
        : []
      const result = finish('general', statusIntent ? 'document_status' : 'document_summary', calls, 0.9)
      if (calls.length === 0) return { ...result, permissionGap: true }
      return result
    }
    if (/\b(shared with me|shared documents?|documents? shared|documents? from (the )?(hospital|clinic)|patient documents?)\b/i.test(lower)) {
      const calls = pickTool('general', 'get_shared_documents', { limit: 10 }, allowed)
      const result = finish('general', 'shared_documents', calls, 0.85)
      if (calls.length === 0) return { ...result, permissionGap: true }
      return result
    }
    const calls = pickTool('general', 'get_my_documents', { limit: 10 }, allowed)
    const result = finish('general', 'my_documents', calls, 0.85)
    if (calls.length === 0) return { ...result, permissionGap: true }
    return result
  }

  // 5. Blood bank inventory and alerts.
  if (/\b(inventory|stock|low stock|low inventory|out of stock|stock alerts?|blood bank alerts?|reservations?|expir(y|ing|ed)|threshold|shortage|available blood|units? (left|available)|which blood (groups?|components?))\b|(स्टॉक|इन्व्हेंटरी|शिल्लक|रक्तपेढी|संग्रह|साठा)/iu.test(lower)) {
    if (/\b(low|alert|alerts|shortage|expir|threshold|near expiry|critical)\b|(कमी|अलर्ट|शिल्लक|संपणार)/iu.test(lower)) {
      return finish('blood_bank', 'inventory_alerts', pickTool('blood_bank', 'get_inventory_alerts', { withinDays: 3 }, allowed), 0.9)
    }
    return finish('blood_bank', 'inventory_summary', pickTool('blood_bank', 'get_my_blood_bank_inventory', {}, allowed), 0.85)
  }

  // 5b. TrustGuard advisory summary (admin only, read-only, requires flags.review).
  if (/\b(trustguard|trust guard|fraud|suspicious (flags?|accounts?|users?|activity|patterns?)|security flags?|risk flags?|trust flags?|flagged (accounts?|users?)|investigation queue|review queue for flags)\b|(ट्रस्टगार्ड|संदिग्ध खाते|संदिग्ध खाती)/iu.test(lower)) {
    return finish('admin', 'trustguard_summary', pickTool('admin', 'get_trustguard_summary', {}, allowed), 0.9)
  }

  // 6. Administration: verification queue and user summaries.
  if (/\b(verification queue|pending (facility )?verifications?|facility verifications?|facilities waiting|waiting for verification|pending facilities|verify facilities|facility verification status|user summary|authorized users?|user accounts?|suspended accounts?|accounts? by role|list users|platform users)\b|(सत्यापन|व्हेरिफिकेशन|वापरकर्ते|खाती)/iu.test(lower)) {
    if (/\b(verify|verification|facility|facilities|hospital|blood bank)\b|(सत्यापन|व्हेरिफिकेशन|रुग्णालय|रक्तपेढी)/iu.test(lower)) {
      return finish('admin', 'pending_verifications', pickTool('admin', 'get_pending_facility_verifications', { kind: 'ALL', limit: 20 }, allowed), 0.9)
    }
    return finish('admin', 'user_summary', pickTool('admin', 'get_authorized_user_summary', { limit: 10 }, allowed), 0.85)
  }

  // 7. Verified network availability.
  if (/\b(network|aggregate|across (hospitals|blood banks|facilities)|verified facilities|overall availability|data gaps?|coverage summary|network summary)\b|(नेटवर्क|एकूण उपलब्धता)/iu.test(lower)) {
    return finish('network', 'network_availability', pickTool('network', 'get_network_availability', { limit: 20 }, allowed), 0.85)
  }

  // 8. Hospitals: dashboard for staff or directory search for everyone.
  if (/\b(hospitals?|clinics?)\b|(अस्पताल|रुग्णालय|हॉस्पिटल)/iu.test(lower)) {
    if (/\b(dashboard|our hospital|my hospital|hospital staff|our staff|hospital profile|incoming)\b/i.test(lower)) {
      return finish('hospital', 'hospital_dashboard', pickTool('hospital', 'get_my_hospital_dashboard', {}, allowed), 0.85)
    }
    return finish('hospital', 'find_hospital', pickTool('hospital', 'get_verified_hospitals', { limit: 10 }, allowed), 0.85)
  }

  // 9. Transfers (requires transfers.manage; read-only transfer list tool).
  if (/\b(transfers?|transfer status|transfer requests?|dispatch|incoming transfers?|outgoing transfers?)\b/i.test(lower)) {
    return finish('network', 'transfers', pickTool('network', 'get_my_transfers', { limit: 10 }, allowed), 0.85)
  }

  // 10. Greeting / platform help.
  if (/\b(hello|hi|hey|namaste|namaskar|good (morning|evening|afternoon)|thanks|thank you|what can you do|help me|how can you help|who are you)\b|(नमस्ते|नमस्कार|धन्यवाद|मदद|मदत)/iu.test(lower)) {
    const intent = /\b(thanks|thank you)\b|(धन्यवाद)/iu.test(lower) ? 'greeting' : 'help'
    return finish('general', intent, [], 0.8)
  }

  // 11. Multi-turn follow-up: reuse the previous specialist with its default tool.
  if (lastAgent && lastAgent !== 'general' && AGENTS[lastAgent]) {
    const agentDef = AGENTS[lastAgent]
    return finish(lastAgent, 'follow_up', pickTool(lastAgent, agentDef.defaultTool, {}, allowed), 0.55, true)
  }

  // 12. General conversation / unsupported request.
  return finish('general', 'general', [], 0.4)
}

// ---------------------------------------------------------------------------
// Role-aware starter prompts shown in the clients.
// ---------------------------------------------------------------------------

export function suggestedPrompts(actor: AssistantActor): string[] {
  const prompts: string[] = []
  if (actor.permissions.includes('requests.create')) prompts.push('Show my latest SOS requests')
  if (actor.permissions.includes('requests.create')) prompts.push('How does the SOS matching process work?')
  if (actor.permissions.includes('matches.respond') || actor.permissions.includes('donors.manage.self')) {
    prompts.push('Do I have any pending donation offers?')
    prompts.push('Show my donor profile and consent status')
  }
  if (actor.permissions.includes('hospitals.manage.own')) prompts.push('Show my hospital dashboard')
  if (actor.permissions.includes('inventory.read')) prompts.push('Which blood components have low stock alerts?')
  if (actor.permissions.includes('transfers.manage')) prompts.push('Summarize the verified network availability')
  if (actor.permissions.includes('verifications.review')) prompts.push('Show facilities waiting for verification')
  if (actor.permissions.includes('users.manage')) prompts.push('Summarize user accounts by role and status')
  if (actor.permissions.includes('flags.review')) prompts.push('Show the TrustGuard flag summary')
  if (actor.permissions.includes('analytics.read')) prompts.push('Which blood components may face shortages?')
  if (actor.permissions.includes('documents.manage.own')) prompts.push('Show my uploaded documents and their processing status')
  if (actor.permissions.includes('documents.read')) prompts.push('Show documents shared with me')
  if (actor.permissions.includes('analytics.read')) prompts.push('Show the Digital Twin summary')
  if (actor.permissions.includes('transfers.manage')) prompts.push('Show advisory Resource Router recommendations')
  prompts.push('Show upcoming community donation campaigns')
  if (!actor.permissions.includes('requests.create')) prompts.push('Can you help me find a verified hospital?')
  prompts.push('What can PULSE AI help with?')
  return [...new Set(prompts)].slice(0, 6)
}

export function suggestedActionsForWrite(intent: WriteIntent): SuggestedAction[] {
  return [{ label: intent.label, target: intent.target, description: intent.description }]
}

export function generalSuggestedActions(actor: AssistantActor): SuggestedAction[] {
  const actions: SuggestedAction[] = []
  if (actor.permissions.includes('requests.create')) actions.push({ label: 'Open SOS requests', target: 'requests' })
  if (actor.permissions.includes('donors.manage.self')) actions.push({ label: 'Open donor profile', target: 'privacy' })
  if (actor.permissions.includes('inventory.read')) actions.push({ label: 'Open inventory', target: 'inventory' })
  return actions
}
