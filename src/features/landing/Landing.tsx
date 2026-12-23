import { useState } from 'react'
import {
  ArrowRight, Check, Droplets, HeartPulse, MessageCircle, Moon, Plus, ShieldCheck, Sparkles, Sun, UsersRound,
} from 'lucide-react'

export default function Landing({
  onEnter,
  onFindBlood,
  onDonor,
  onLogin,
  signedIn,
  darkMode,
  setDarkMode,
}: {
  onEnter: () => void
  onFindBlood: () => void
  onDonor: () => void
  onLogin: () => void
  signedIn: boolean
  darkMode: boolean
  setDarkMode: (value: boolean) => void
}) {
  const [faq, setFaq] = useState<number | null>(0)
  const faqs = [
    {
      q: 'Does PulseConnect replace a hospital or blood bank?',
      a: 'No. PulseConnect is a coordination layer. Qualified hospital and blood-service staff confirm every compatibility and eligibility decision.',
    },
    {
      q: 'Is a donor address visible to patients?',
      a: 'No. The platform uses approximate distance and never publicly reveals a donor home address or unnecessary personal details.',
    },
    {
      q: 'Does this website show sample data?',
      a: 'No. After sign-in, every screen reads authorized records from the PULSE CONNECT API. Seeded synthetic records carry a clear synthetic label. PULSE AI is planned and not connected yet.',
    },
    {
      q: 'Can I use an assistant in Hindi or Marathi?',
      a: 'Not yet. Real multilingual PULSE AI and voice are planned for later milestones. The current release does not show canned assistant answers.',
    },
  ]

  return (
    <div className={`landing ${darkMode ? 'landing-dark' : ''}`}>
      <header className="landing-nav">
        <button className="landing-brand" type="button" onClick={onEnter}>
          <span className="brand-mark"><Droplets size={19} fill="currentColor" /></span>
          pulse<span className="brand-accent">connect</span>
        </button>
        <nav>
          <button type="button" onClick={() => document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' })}>How it works</button>
          <button type="button" onClick={() => document.getElementById('safety')?.scrollIntoView({ behavior: 'smooth' })}>Safety &amp; privacy</button>
          <button type="button" onClick={() => document.getElementById('faq')?.scrollIntoView({ behavior: 'smooth' })}>FAQ</button>
        </nav>
        <div className="landing-actions">
          <button className="theme-button" type="button" onClick={() => setDarkMode(!darkMode)} aria-label="Toggle theme">
            {darkMode ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button className="landing-login" type="button" onClick={signedIn ? onEnter : onLogin}>
            {signedIn ? 'Open workspace' : 'Sign in'} <ArrowRight size={15} />
          </button>
        </div>
      </header>

      <section className="landing-hero">
        <div className="hero-copy">
          <span className="hero-kicker"><span /> EMERGENCY BLOOD COORDINATION</span>
          <h1>Find the Right Blood.<br /><em>When Every Second Matters.</em></h1>
          <p>PulseConnect brings patients, hospitals, verified donors, and blood centres together by blood group and approximate location. Every signed-in screen uses authorized API data.</p>
          <div className="hero-actions">
            <button className="hero-primary" type="button" onClick={onFindBlood}>
              <Droplets size={18} /> Find blood now
            </button>
            <button className="hero-secondary" type="button" onClick={onDonor}>
              <UsersRound size={17} /> Become a donor
            </button>
          </div>
          <div className="hero-trust">
            <ShieldCheck size={15} />
            <span>Coordination support only. Medical decisions stay with qualified professionals.</span>
          </div>
        </div>
        <div className="hero-visual">
          <div className="hero-orbit orbit-one" />
          <div className="hero-orbit orbit-two" />
          <div className="hero-core">
            <HeartPulse size={47} />
            <span>Pulse<br /><b>Connect</b></span>
          </div>
          <div className="floating-card card-match">
            <span className="mini-status green-status"><Check size={12} /></span>
            <div><strong>Human confirmation</strong><small>Staff review every request</small></div>
          </div>
          <div className="floating-card card-alert">
            <span className="mini-status red-status"><Droplets size={12} fill="currentColor" /></span>
            <div><strong>Role-based access</strong><small>Data stays scoped on the server</small></div>
          </div>
          <div className="hero-map-lines" />
        </div>
      </section>

      <section className="landing-stats">
        <div><strong>Live API</strong><span>authorized records only</span></div>
        <div><strong>RBAC</strong><span>role and facility checks</span></div>
        <div><strong>Audit</strong><span>recorded staff actions</span></div>
        <div><strong>Honest</strong><span>synthetic data is labelled</span></div>
      </section>

      <section className="landing-section problem-section">
        <div className="section-intro">
          <span className="hero-kicker">WHY PULSECONNECT</span>
          <h2>Emergency coordination should feel instant, not uncertain.</h2>
          <p>During an emergency, families should not have to search scattered groups and wait for replies. We create one trusted coordination path from need to nearby match.</p>
        </div>
        <div className="problem-points">
          <div><span>01</span><h3>One request</h3><p>Describe blood group, component, quantity, hospital, and urgency once.</p></div>
          <div><span>02</span><h3>Guided matching</h3><p>Verified rules propose compatible, available donors by approximate distance.</p></div>
          <div><span>03</span><h3>Human confirmation</h3><p>Hospitals and blood-service teams confirm every response before fulfillment.</p></div>
        </div>
      </section>

      <section className="landing-section workflow" id="how-it-works">
        <div className="section-heading">
          <span className="hero-kicker">HOW IT WORKS</span>
          <h2>From urgent need to coordinated response.</h2>
        </div>
        <div className="workflow-grid">
          <div className="workflow-step">
            <span>01</span><MessageCircle size={22} />
            <h3>Tell us what you need</h3>
            <p>Use the SOS request form with clear validation and a confirmation step.</p>
          </div>
          <div className="workflow-step active-step">
            <span>02</span><Sparkles size={22} />
            <h3>Hospital staff review matches</h3>
            <p>Staff verify the request and start matching for their own hospital only.</p>
          </div>
          <div className="workflow-step">
            <span>03</span><ShieldCheck size={22} />
            <h3>Coordinate safely</h3>
            <p>Hospital staff confirm donor responses and move the request toward fulfillment.</p>
          </div>
        </div>
      </section>

      <section className="landing-section safety-section" id="safety">
        <div className="safety-visual">
          <ShieldCheck size={43} />
          <span>TRUST LAYER</span>
          <strong>Private by<br />default.</strong>
        </div>
        <div className="section-intro">
          <span className="hero-kicker">SAFETY &amp; PRIVACY</span>
          <h2>Built to coordinate care without exposing people.</h2>
          <p>PulseConnect never replaces medical professionals, compatibility testing, blood banks, or emergency services.</p>
          <div className="safety-list">
            <span><Check size={15} /> Approximate donor distances only</span>
            <span><Check size={15} /> Verified hospitals and service resources</span>
            <span><Check size={15} /> Audit-ready request and response history</span>
            <span><Check size={15} /> Human staff make every clinical decision</span>
          </div>
        </div>
      </section>

      <section className="landing-section faq-section" id="faq">
        <div className="section-heading">
          <span className="hero-kicker">QUESTIONS, ANSWERED</span>
          <h2>Clear answers for urgent moments.</h2>
        </div>
        <div className="faq-list">
          {faqs.map((item, index) => (
            <button key={item.q} type="button" className={`faq-item ${faq === index ? 'open' : ''}`} onClick={() => setFaq(faq === index ? null : index)}>
              <span><strong>{item.q}</strong>{faq === index && <small>{item.a}</small>}</span>
              <Plus size={18} />
            </button>
          ))}
        </div>
      </section>

      <section className="landing-cta">
        <div>
          <span className="hero-kicker">LIVE WORKSPACE · API-BACKED</span>
          <h2>Make the next connection count.</h2>
          <p>Sign in to use role-based SOS, donor and facility workflows on real API data. PULSE AI is planned for a later milestone.</p>
        </div>
        <div>
          <button className="hero-primary" type="button" onClick={signedIn ? onEnter : onLogin}>
            {signedIn ? 'Open coordination desk' : 'Sign in to continue'} <ArrowRight size={17} />
          </button>
        </div>
      </section>

      <footer className="landing-footer">
        <span className="landing-brand">
          <span className="brand-mark"><Droplets size={17} fill="currentColor" /></span>
          pulse<span className="brand-accent">connect</span>
        </span>
        <span>Coordination infrastructure for emergency blood discovery.</span>
        <span>Not a replacement for medical advice or blood-service testing.</span>
        <a href="https://www.linkedin.com/in/devanshu-raut-632167334/" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>LinkedIn</a>
      </footer>
    </div>
  )
}
