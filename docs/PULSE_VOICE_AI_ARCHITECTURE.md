# PULSE Voice AI Architecture (Milestone E)

PULSE Voice AI adds natural voice interaction to the existing PULSE AI assistant. It is not a separate chatbot and it does not add a second set of agents or tools. Voice produces text, the user reviews that text, and the existing PULSE AI message API answers with the same seven agents, thirteen read-only tools, RBAC, conversation history, audit rules and medical safety controls.

Status labels used in this document (Milestone E, 2026-12-24):

- **Implemented and tested:** real code exists on `development` and is covered by passing DB-free tests (`cd server && npm run test:unit`).
- **Implemented but runtime-unverified:** code compiles/builds/lints/exports; the real browser, microphone, speaker or Android device path was not run in this environment.
- **Blocked by environment:** cannot be verified here (no local PostgreSQL service, Docker engine or `psql`, so the API and browser flows cannot start; no Android SDK, adb, emulator or device).
- **Provider not configured:** server-side STT/TTS are `NOT_CONFIGURED`; no account, key or paid speech API was added.
- **Planned:** later milestones (not started).

| Area | Status | Evidence |
| --- | --- | --- |
| Voice contracts, language resolver, transcript validation, limits | Implemented and tested | `server/src/modules/assistant/voice.ts`, client `voiceCore.ts` copies (web + mobile); tests in `assistant.voice.test.ts` and `assistant.voiceClient.test.ts` |
| Server STT/TTS providers | Provider not configured | `NotConfiguredSpeechToTextProvider`, `NotConfiguredTextToSpeechProvider`; no audio endpoint exists |
| Web voice UI and platform adapters | Implemented and tested with mocks; real browser **blocked by environment** | `src/features/assistant/VoicePanel.tsx`, `src/features/assistant/voice/*`; web build + lint pass; no browser run because PostgreSQL is unavailable |
| Android voice UI and platform adapters | Implemented and tested with mocks; device runtime **blocked by environment** | `mobile/src/features/assistant/voice/*`, `mobile/src/features/assistant/AssistantScreen.tsx`; mobile typecheck, Expo Doctor 20/20, Android export pass; no Android SDK/device |
| Existing PULSE AI integration | Implemented and tested | Voice transcripts use `POST /api/v1/assistant/conversations/:id/messages`; HTTP tests cover shared history, role denials, safety refusals, audit without content and rate limit |
| Test suite | Implemented and tested | 133 DB-free tests pass across 8 files (42 new voice tests) |
| PostgreSQL / full API suite / browser flow | **Blocked by environment** | No local PostgreSQL service or Docker engine; full `npm test` stops at test DB setup. No schema migration was needed in E |

## 1. Voice interaction flow

Push-to-talk is the initial interaction model. The microphone is off until the user taps the microphone button.

1. User opens PULSE AI (`/assistant` on web, `app/assistant` on Android).
2. User taps the microphone button. The app requests microphone permission (browser permission prompt, or Android runtime permission dialog).
3. On grant, recording starts with a visible indicator and elapsed timer. Nothing starts automatically and nothing listens while the app is hidden or in the background.
4. Speech is converted to text by the platform speech service (browser Web Speech API on web, Android speech recognition through Expo on Android). Live interim text is shown while supported.
5. The user can stop early; the final text fills an editable review box. If nothing was recognized, an empty-transcription error is shown.
6. The user reviews or edits the text and presses **Send voice message**. Nothing is sent automatically and no uncertain transcript becomes an SOS request.
7. The existing PULSE AI API stores and answers the message in the same conversation as typed text.
8. The reply appears as text. The optional **Read replies aloud** setting (on by default) speaks the reply; each reply also has a **Read this reply aloud** control. Play, pause, resume, stop and speed controls are available. A "Read replies aloud" toggle and per-message speaker button exist on both clients.

Recording stops automatically at the server-provided limit (30 seconds), when the tab is hidden on web, when the app goes to the background on Android, or when the user presses Cancel/Stop. Maximum transcript length is 2000 characters, the same as the text assistant.

## 2. Speech-to-text (STT) architecture

Provider-independent contract (`SpeechToTextProvider`, plus `PlatformSpeechToTextProvider` with explicit permission methods):

```ts
interface SpeechToTextProvider {
  readonly id: string
  getStatus(): VoiceProviderStatus
  start(options: SpeechToTextStartOptions): SpeechToTextHandle // stop() / cancel()
}
```

- **Web provider (`WebSpeechRecognitionProvider`, id `web-speech-api`):** uses `window.SpeechRecognition` or `window.webkitSpeechRecognition`. Status is `CONFIGURED` only when the browser exposes it; otherwise `NOT_CONFIGURED` with a clear fallback message and text chat stays usable. Uses `continuous = true`, `interimResults = true`, `maxAlternatives = 1`, and `lang` from the resolved locale. Browser errors (`not-allowed`, `network`, `no-speech`, `language-not-supported`, `aborted`, audio errors) map to safe, fixed messages. No custom speech endpoint is called.
- **Android provider (`NativeSpeechToTextProvider`, id `expo-speech-recognition`):** wraps `expo-speech-recognition` (Android `SpeechRecognizer`). The native module is loaded lazily inside try/catch, so Expo Go or a build without the module shows `NOT_CONFIGURED` instead of crashing. It requests `RECORD_AUDIO`/speech permission through the module. No `recordingOptions` are passed, so no temporary or permanent audio file is created. Cancel calls `abort()` and removes all listeners.
- **Server provider:** `NotConfiguredSpeechToTextProvider` always returns `NOT_CONFIGURED`. No server endpoint accepts audio uploads in Milestone E.

Language support: `VoiceLanguageResolver` supports English (`en`, `en-IN`), Hindi (`hi`, `hi-IN`) and Marathi (`mr`, `mr-IN`). `auto` uses local script/keyword detection only (Devanagari and Latin keyword hints, including the mixed Hindi-English examples `मेरा emergency request status बताओ।` and `mera emergency request status batao`). This is a routing foundation, not an accuracy claim. Unsupported language codes are rejected with `UNSUPPORTED_LANGUAGE`. No other language is claimed.

Limits and errors: recording max 30,000 ms; transcript max 2000 characters; server voice contracts also define max audio 1,000,000 bytes for future providers (unused in E). Empty transcripts are rejected before send. Permission denied, network failure, timeout, empty speech, cancellation and provider failure each produce a clear message and a retry option where useful.

## 3. Text-to-speech (TTS) architecture

Provider-independent contract (`TextToSpeechProvider`):

```ts
interface TextToSpeechProvider {
  readonly id: string
  getStatus(): VoiceProviderStatus
  speak(options: TextToSpeechSpeakOptions): TextToSpeechHandle // pause() / resume() / stop() / isPaused()
}
```

- **Web provider (`WebSpeechSynthesisProvider`, id `web-speech-synthesis`):** uses `window.speechSynthesis` and `SpeechSynthesisUtterance`. Status is `NOT_CONFIGURED` when unsupported. Selects a voice matching the reply language; for Hindi/Marathi, if voices are loaded and none matches, it shows an honest message (`VOICE_UNAVAILABLE`) and does not silently play a wrong language. Long replies are cut at 4000 characters with a visible notice and split into chunks of at most 180 characters.
- **Android provider (`NativeSpeechSynthesisProvider`, id `expo-speech`):** uses `expo-speech` on the device TTS engine. Checks installed voices for Hindi/Marathi the same way; if none is installed, shows `VOICE_UNAVAILABLE` and keeps the text on screen. Splits long replies into short chunks and supports pause/resume/stop.
- **Server provider:** `NotConfiguredTextToSpeechProvider` always returns `NOT_CONFIGURED`. The API returns no synthesized audio.

Rules: one speech session at a time (starting a new reply stops the previous one), play/pause/resume/stop, speech speed 0.5x–2x, no overlapping audio, and safe handling of empty or very long replies.

## 4. Provider architecture and other interfaces

- **`AudioSessionManager`:** server `InMemoryAudioSessionManager` stores metadata only (owner, state, duration, size), enforces one active session per owner, enforces duration/size limits and removes entries on complete, cancel or cleanup. Client `VoiceSessionManager` (web and mobile copies, identical pure logic) is the UI state machine: `idle → listening → review`, `idle → speaking ↔ paused`, `cancel()`. It blocks overlapping recording/playback.
- **`VoiceLifecycleGuard`:** pure lifecycle helper that interrupts registered recording/playback cleanup handlers on hidden tabs or background transitions and never starts a microphone session.
- **`VoiceLanguageResolver`:** language/locale resolution and validation as above.
- **Server status only:** `GET /api/v1/assistant/voice/status` (authenticated) and the `voice` block in `GET /api/v1/assistant/status` report platform mode, language locales, limits, privacy notice and `NOT_CONFIGURED` server providers. No secrets are present. OpenAPI is updated (`docs/openapi.json`).

No speech accounts, subscriptions or keys are used. No credentials exist in web or Android code. No page, app or test starts a microphone automatically.

## 5. Integration with PULSE AI

- Voice transcripts are sent as ordinary `message` strings to the existing `POST /api/v1/assistant/conversations/:id/messages` endpoint. No voice-specific agent, tool, prompt or write path exists.
- Text and voice share the same conversation rows, history, ownership checks, role permissions, deterministic routing, read-only tools, output guard, rate limit (30 messages/hour per user by default) and audit actions (`AI_MESSAGE_SENT`, `AI_TOOL_CALLED` without content).
- `/assistant/status` now reports `capabilities.voice: true` (platform voice availability) and the `voice` summary. Existing text chat is unchanged and works when voice providers are `NOT_CONFIGURED`.
- Audit metadata never contains the transcript, reply text or audio.
- The server keeps the same seven agents (A–G) and thirteen read-only tools; no tools were added in Milestone E.

## 6. Safety, privacy and testing

- Medical safety is unchanged: no diagnosis, medication or dosage advice, transfusion approval, final donor eligibility, availability guarantee or dispatch claim. Voice safety tests cover medication, diagnosis and transfusion-eligibility questions in English and Hindi. Refusals use fixed guidance to contact emergency services or a qualified professional.
- Spoken instructions never trigger consequential actions: there are no write tools, write intents return navigation guidance, and voice messages require an explicit Send press after review.
- Privacy controls and disclaimers are described in [`VOICE_PRIVACY_AND_SECURITY.md`](VOICE_PRIVACY_AND_SECURITY.md); the provider audit is in [`VOICE_PROVIDER_MATRIX.md`](VOICE_PROVIDER_MATRIX.md).
- Automated tests: `server/tests/assistant.voice.test.ts` (22 tests: language resolver, validation, limits, NOT_CONFIGURED providers, deterministic mock STT/TTS, timeout/cancel, audio session manager, HTTP voice status, conversation integration, role denials, medical safety, audit, rate limit) and `server/tests/assistant.voiceClient.test.ts` (20 tests: web + mobile language resolver, transcript validation, speech error mapping, permission granted/denied and stream cleanup, STT success/failure/empty/unsupported/cancel, TTS success/failure/pause/resume/stop/voice fallback/truncation, mobile native adapter mocks, session state machine, lifecycle guard, timers/timeouts). Total DB-free suite: **133 tests across 8 files**.
- Mocks are deterministic test doubles and are labelled as mocks in the tests. They do not prove real microphone or speaker behaviour, speech recognition accuracy, pronunciation quality, or real Android/browser runtime.

## 7. Runtime gaps and blockers

| Item | Status | Reason |
| --- | --- | --- |
| Web browser voice run (Chrome/Edge/Firefox/Safari) | **Blocked by environment** | No PostgreSQL service or Docker engine, so the API cannot start and login/PULSE AI cannot be opened; no real microphone test was possible |
| Android device/emulator run | **Blocked by environment** | No Android SDK, adb, emulator or device; Android export is not device testing |
| Live PostgreSQL API integration suite | **Blocked by environment** | Full `npm test` stops at test DB setup; no database migration was added in E |
| Real STT/TTS accuracy in English, Hindi, Marathi or mixed speech | Implemented but runtime-unverified | Only routing and wiring are tested with mocks; no accuracy claim is made |
| Android STT module | Implemented but runtime-unverified | `expo-speech-recognition` needs a development build (not Expo Go); build/export and mocks pass only |
| Server STT/TTS | Provider not configured | Intentionally disabled; no audio upload/storage in Milestone E |
| Voice-driven write actions | Planned / not in scope | PULSE AI remains read-only; future write actions need explicit confirmation |

Out of scope and not started: TrustGuard, Predictive Intelligence, Document Intelligence, Digital Twin, Disaster Response, Pharmacy, Laboratory Network, City Command Center, streaming voice, voice biometrics, server-side speech providers.
