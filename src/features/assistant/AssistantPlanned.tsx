import { Bot, ShieldCheck } from 'lucide-react'
import { indianLanguages } from '../../languages.ts'

export default function AssistantPlanned({ onGoToRequests }: { onGoToRequests: () => void }) {
  const languages = indianLanguages.filter(item => item.code !== 'AUTO')
  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>PULSE AI · PLANNED</small>
          <h1>Pulse Assist is not connected yet</h1>
          <p>No AI service is running in this release. This screen shows no simulated answers and stores no conversation.</p>
        </div>
        <span className="sos-badge demo">Planned · Milestone D</span>
      </div>

      <div className="banner-live warn">
        <ShieldCheck size={16} />
        <span>This page is an honest placeholder. PULSE AI, multi-agent tools, voice and multilingual answers arrive in later milestones after the API integration is complete.</span>
      </div>

      <div className="assistant-planned">
        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h2><Bot size={17} /> What exists today</h2>
              <p className="live-muted">Use the live API-backed workflows for real coordination.</p>
            </div>
          </div>
          <ul>
            <li>SOS and blood request creation, tracking and staff actions.</li>
            <li>Donor matches, availability, consent and donor card.</li>
            <li>Hospital, blood bank, inventory and transfer workflows with role checks.</li>
            <li>Admin account and facility verification views where permitted.</li>
          </ul>
          <button className="primary" type="button" style={{ marginTop: 14 }} onClick={onGoToRequests}>
            Go to SOS &amp; blood requests
          </button>
        </div>

        <div className="live-card">
          <h2>What is planned</h2>
          <p className="live-muted">PULSE AI will use authorized backend tools only. It will not diagnose, approve transfusions or invent live data.</p>
          <ul>
            <li>Grounded text assistant with source labels and conversation history controls.</li>
            <li>Multi-agent orchestration with backend permission and facility checks.</li>
            <li>Voice input and output with visible recording state, consent and cancel.</li>
            <li>Multilingual support, including:</li>
          </ul>
          <div className="segmented" aria-label="Planned languages">
            {languages.map(language => (
              <span className="live-chip" key={language.code}>{language.native} · {language.name}</span>
            ))}
          </div>
          <p className="live-note">No API endpoints exist for the assistant yet. This release does not show a chat box that pretends to call one.</p>
        </div>
      </div>
    </div>
  )
}
