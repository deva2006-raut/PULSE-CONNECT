# PULSE CONNECT — Cost Plan (INR)

All figures are planning estimates. Prices change and USD conversion is taken at about
₹88 per USD. Nothing is purchased without the user's approval.

## 1. Development

| Item | Cost |
| --- | --- |
| Solo development + AI coding assistant (already available) | ₹0 |
| IDE / Git / GitHub free plan | ₹0 |
| Google Play developer account (only for Phase 6 publish) | one-time $25 ≈ ₹2,200 |
| **Total to build and demo** | **₹0 – ₹2,200** |

## 2. Database hosting

| Option | Free tier | Paid start | Use |
| --- | --- | --- | --- |
| Local PostgreSQL 17 in Docker | Unlimited | ₹0 | Development and demos |
| Neon or Supabase Postgres | ~0.5 GB storage, limited compute | ~$19/mo ≈ ₹1,700/mo | Staging / pilot |
| Railway Postgres | Trial credit | ~$5–10/mo ≈ ₹450–900/mo | Simple all-in-one |

Redis (queue): local Docker free; Upstash free tier for small jobs; paid ≈ $10/mo ≈ ₹900/mo.

## 3. Backend hosting

| Option | Cost |
| --- | --- |
| Local development server | ₹0 |
| Render / Railway / Fly.io free or trial tier | ₹0 for demo, sleeps when idle |
| Small always-on API + worker (2 × ~$5–7/mo) | ≈ ₹900–1,300/mo |
| Domain name (.in / .com) | ≈ ₹800–1,300 per year |

## 4. Android publishing

- Google Play developer registration: one-time $25 ≈ ₹2,200.
- Expo EAS free tier for development builds: ₹0. Paid builds only if needed.

## 5. AI API usage

- Phase 7 can start with a free-tier LLM API (for example Google AI Studio / Groq) or a
  local model. Free tiers have rate limits.
- Paid fallback for light pilot use: ₹500–2,000 per month.
- Speech-to-text for Voice SOS: free browser Web Speech API first; paid cloud STT
  ≈ ₹0.30–1 per minute if a cloud provider is required.

## 6. SMS and OTP

- Demo mode: OTP written to server log, ₹0.
- Email OTP via a free SMTP tier (for example Brevo free tier): ₹0 within daily limit.
- Transactional SMS in India needs DLT registration. Typical rate ≈ ₹0.15–0.30 per SMS
  plus provider plan (₹0–500/mo). A pilot with 1,000 OTPs ≈ ₹150–300.
- WhatsApp Business API alternatives can cost more; evaluate in Phase 3.

## 7. Maps

- OpenStreetMap tiles with Leaflet: free, attribution required. Recommended first.
- Google Maps Platform: monthly free credit, then pay-per-load; can reach
  ₹500–2,000/mo with heavy admin map use.
- MapmyIndia / Ola Maps: evaluate pricing before production.

## 8. Production deployment (pilot scale)

| Item | Monthly estimate |
| --- | --- |
| API + worker hosting | ₹900–2,700 |
| PostgreSQL | ₹450–1,700 |
| Redis | ₹0–900 |
| Object storage for documents (free tier) | ₹0–500 |
| Domain (yearly, divided monthly) | ≈ ₹100 |
| SMS / email / AI (light pilot) | ₹500–2,000 |
| **Total** | **≈ ₹2,000 – ₹8,000 per month** |

## 9. Approval gates

The user must approve before: buying a domain, opening a paid cloud account,
enabling SMS/OTP sending, starting a paid AI API, or publishing the Android app.
