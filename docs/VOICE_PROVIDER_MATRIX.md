# Voice Provider Matrix (Milestone E)

This matrix records the STT/TTS options audited for Milestone E and what is actually implemented and tested. No paid subscription, external account, API key or server credential is used. PULSE servers accept and store no audio in Milestone E.

Status labels: **Implemented and tested** (logic tested with deterministic mocks), **Implemented but runtime-unverified** (builds/typechecks, real device/browser not run), **Blocked by environment**, **Provider not configured**, **Planned**.

## 1. Selected providers

| Capability | Provider | Where it runs | Configuration / credentials | Status | Languages |
| --- | --- | --- | --- | --- | --- |
| Speech-to-text (web) | Browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) | User browser | None. Available only when the browser exposes the API; browser speech service may use the network/cloud | Implemented and tested with mock recognition; real browser **blocked by environment** | `en-IN`, `hi-IN`, `mr-IN` (recognition accuracy not tested) |
| Text-to-speech (web) | Browser Web Speech API (`speechSynthesis`) | User browser | None. Voices depend on browser/OS; Hindi/Marathi need an installed voice | Implemented and tested with mock synthesis; real browser **blocked by environment** | `en-IN`, `hi-IN`, `mr-IN` if a voice is installed; else honest fallback message |
| Speech-to-text (Android) | `expo-speech-recognition` (Android `SpeechRecognizer` wrapper, package `^58.2.0`) | User device | Native module + `RECORD_AUDIO` and speech permission. Not included in Expo Go; needs a development build. Device speech service may use network/cloud | Implemented but runtime-unverified (mocks + typecheck + export only); **blocked by environment** | `en-IN`, `hi-IN`, `mr-IN` (device service support varies; accuracy not tested) |
| Text-to-speech (Android) | `expo-speech` (`~58.0.4`) | User device TTS engine | None; voices depend on installed device TTS data | Implemented but runtime-unverified; **blocked by environment** | `en-IN`, `hi-IN`, `mr-IN` if installed; else honest fallback message |
| Speech-to-text (server) | None (`NotConfiguredSpeechToTextProvider`) | PULSE API | None. No audio endpoint exists | Provider not configured | None claimed; status lists en/hi/mr for contract only |
| Text-to-speech (server) | None (`NotConfiguredTextToSpeechProvider`) | PULSE API | None | Provider not configured | None claimed |
| Test-only speech providers | Deterministic mock providers in unit tests | Test process | None | Mocks only; clearly labelled. Not a product feature | Test transcripts in en/hi/mr/mixed |

## 2. Options audited and not enabled

| Option | Why not selected in Milestone E |
| --- | --- |
| Cloud STT/TTS APIs (OpenAI, Google Cloud, Azure, AWS, ElevenLabs and similar) | All need accounts, keys, billing or paid quotas. The directive forbids accounts, subscriptions, paid APIs and credentials in clients. None was tested or activated. Server providers remain `NOT_CONFIGURED`. |
| Separate Python/FastAPI speech service | Adds a second runtime and service to deploy. Milestone E does not need it; server interfaces exist if a future approved provider requires it. |
| Custom on-device speech model inside Android app | Heavy native dependency, large app size and no device to verify. Not added. |
| Storing temporary audio files in the app | Not needed. Browser Web Speech API and `expo-speech-recognition` use the microphone stream without PULSE-created files; no `recordingOptions` (persist) are passed. |
| Server audio upload endpoints | Not created. The server accepts no audio, so nothing can be retained or leaked server-side. |

## 3. Platform behaviour and fallbacks

| Platform / browser | STT | TTS | Notes |
| --- | --- | --- | --- |
| Chrome / Edge (desktop or Android browser) | Web Speech API expected to be available; **not run here** | Speech synthesis expected to be available; **not run here** | Browser may use a cloud speech service. UI discloses this. Voices for Hindi/Marathi vary by OS/browser. |
| Firefox | Web Speech API `SpeechRecognition` is normally not available → `NOT_CONFIGURED` message; text chat stays usable | `speechSynthesis` availability/voices vary; fallback message when unsupported | Not run here. |
| Safari / iOS browsers (web) | Partial/variable support; unsupported state shows `NOT_CONFIGURED`; **not tested** | Voices vary; Hindi/Marathi may be missing → honest fallback | Not run here. |
| Android app (development build with `expo-speech-recognition`) | Implemented through native module; **device runtime blocked** | Implemented through `expo-speech`; **device runtime blocked** | App declares `android.permission.RECORD_AUDIO` and config plugin permission texts. Backgrounding stops mic and speech. |
| Android app in Expo Go (no native STT module) | Shows `STT NOT_CONFIGURED`; text chat and TTS remain usable | `expo-speech` is an Expo module; treat as runtime-unverified | Lazy module load avoids a crash when the native module is absent. |
| PULSE API server | `NOT_CONFIGURED` (never accepts audio) | `NOT_CONFIGURED` (never returns audio) | `GET /api/v1/assistant/voice/status` reports status without secrets. |

## 4. Language matrix

| Language | Code / locale | Language resolution and routing | STT provider wiring (mock tests) | TTS voice selection (mock tests) | Real speech accuracy |
| --- | --- | --- | --- | --- | --- |
| English | `en` / `en-IN` | Implemented and tested | Implemented and tested with mocks | Implemented and tested with mocks | **Not tested** (no real mic/device/browser run) |
| Hindi | `hi` / `hi-IN` | Implemented and tested (Devanagari and Latin hints) | Implemented and tested with mocks | Implemented and tested with mocks; honest fallback when no voice | **Not tested** |
| Marathi | `mr` / `mr-IN` | Implemented and tested (Devanagari keywords) | Implemented and tested with mocks | Implemented and tested with mocks; honest fallback when no voice | **Not tested** |
| Mixed Hindi-English | `auto` or `hi` | Foundation tested (`मेरा emergency request status बताओ।`, `mera emergency request status batao` → Hindi) | Locale passed as selected; provider support depends on browser/device speech engine | Uses reply language voice | **Not tested**; mixed-language accuracy depends on the platform speech engine |
| Any other language | e.g. `fr`, `ta-IN` | Rejected with `UNSUPPORTED_LANGUAGE` | Not claimed | Not claimed | Not supported in Milestone E |

No claim is made for any language beyond the tested resolution/wiring above. Speech recognition accuracy, pronunciation quality and mixed-language accuracy are **implemented but runtime-unverified**.

## 5. Testing evidence and limits

- Server voice contracts and providers: `server/tests/assistant.voice.test.ts` (22 tests).
- Web and Android client cores, web Web Speech adapters, Android native adapters, permission, cancel, pause/stop, voice fallback, limits, lifecycle: `server/tests/assistant.voiceClient.test.ts` (20 tests) using deterministic mocks only.
- Total DB-free suite: 133 tests pass across 8 files (`cd server && npm run test:unit`).
- Build checks: server typecheck/build pass; web build and lint pass (0 errors, 48 warnings); mobile typecheck passes; Expo Doctor 20/20; Android export passes.
- Not verified: real microphone capture, real speech recognition, real TTS playback, real browser permissions, real Android runtime, live API through a database (PostgreSQL/Docker unavailable; no Android SDK/device).

## 6. Configuration rules for future server providers

Milestone E adds no server STT/TTS environment variables or keys. `STT_PROVIDER`/`TTS_PROVIDER` values are not supported and never turn status to `CONFIGURED`; the not-configured message notes an unsupported configured value without echoing secrets. Any future server provider needs: explicit user approval, secret storage only in server environment, audio retention/deletion policy, rate limits, consent disclosure, audit without content, and tests. Until then, server STT/TTS remain **Provider not configured**.
