# Voice Privacy and Security (Milestone E)

PULSE Voice AI follows the same security, RBAC, audit and medical safety rules as PULSE AI. This document states what voice does with the microphone, audio, text and data, and what is tested versus unverified.

Status labels: **Implemented and tested**, **Implemented but runtime-unverified**, **Blocked by environment**, **Provider not configured**, **Planned**.

## 1. Privacy model

1. **Explicit microphone permission:** the microphone never opens on page load, route load or automatically. Each session starts only after the user taps the microphone button. Web requests permission through the browser permission prompt (a short `getUserMedia` check releases tracks immediately before recognition); Android requests the runtime microphone/speech permission through the operating system. Permission state is shown in the UI.
2. **No hidden or background recording:** web listens only while the visible listening state is active and cancels on `visibilitychange` (hidden), `pagehide` and unmount. Android cancels on `AppState` `background`/`inactive` and unmount. `VoiceLifecycleGuard` is tested to interrupt recording/playback and never start a session.
3. **Clear recording indicator:** listening state shows a pulsing microphone button, elapsed timer, maximum duration (30 seconds), live transcription preview and Cancel/Stop controls.
4. **PULSE does not store audio:** no PULSE server endpoint accepts audio in Milestone E. Web speech recognition uses the browser's own speech service; Android speech recognition uses the device speech service through `expo-speech-recognition` without `recordingOptions`, so PULSE creates no audio files. Temporary audio cleanup: the short browser permission-check stream stops all tracks immediately; no PULSE temporary recordings exist to keep.
5. **External platform service disclosure:** browser/device speech recognition may send audio to the browser or device speech provider (which can be cloud-based, for example Google speech services on Chrome or Android). This depends on the user's browser, device and OS settings. The voice UI discloses this before use: "Voice uses your browser or device speech service when available. That service may process audio in the cloud. PULSE receives only recognized text, never the audio, and does not store recordings."
6. **Text only reaches PULSE:** the recognized transcript is shown for review and edit; only the final text is sent to the existing PULSE AI API over the app's existing transport (HTTPS in production; local HTTP in development). No audio is uploaded to PULSE servers.
7. **No automatic sending:** nothing is sent while listening or when a transcript is produced. The user must press **Send voice message** after review. Uncertain or incomplete text can be cancelled or edited; it never becomes an SOS request or any other write action automatically.
8. **PULSE servers never log audio or transcription text:** request logging and audit stores do not include audio; assistant audit metadata includes agent, provider status, generatedBy, tool names, safety flags and timing only. Tests assert the transcript is absent from audit metadata.
9. **Conversation privacy:** voice and text share the same conversation store and ownership rules. Cross-user read/delete returns 404. Deleting a conversation removes stored message text for that account only. No recording exists to delete.
10. **Speech providers are not configured server-side:** status is `NOT_CONFIGURED`; no keys or external speech accounts exist; no secrets are returned by the API or embedded in web/Android clients.

## 2. Controls and limits

| Control | Value / behaviour | Status | Evidence |
| --- | --- | --- | --- |
| Recording duration limit | 30 seconds; auto-stop timer and interval tick; notice shown | Implemented and tested | `startMaxDurationTimer`, `VoiceSessionManager.tick`, provider auto-stop tests |
| Transcript length limit | 2000 characters; empty transcripts rejected; same as text assistant schema | Implemented and tested | `validateTranscript`, HTTP 400 for invalid/over-long message |
| Future audio limits | Server contracts define 1 MB audio and 30 s limits; not exposed as endpoints in E | Implemented and tested (contracts only) | `validateRecordingLimits`, `InMemoryAudioSessionManager` |
| Message rate limit | Existing per-user assistant message limit (default 30/hour) applies equally to voice transcripts; HTTP 429 tested | Implemented and tested | `createAssistantRouter`, rate-limit test in `assistant.voice.test.ts` |
| One audio session at a time | Recording and playback cannot overlap; starting a reply stops the previous one | Implemented and tested | `VoiceSessionManager`, web/mobile TTS overlap tests |
| Playback cancellation | Pause, resume and stop; late callbacks ignored after stop | Implemented and tested | Web and mobile TTS tests |
| Recording cancellation | Cancel aborts recognition, removes listeners, emits no final text | Implemented and tested | Web and mobile STT cancellation tests |
| Permission denied | Clear message; no recognition start; text chat still works | Implemented and tested | Provider permission tests; lifecycle tests |
| Unsupported browser/device | `STT NOT_CONFIGURED` / `TTS NOT_CONFIGURED` message; text chat works | Implemented and tested | NOT_CONFIGURED tests (web and mobile) |
| Language unsupported | `UNSUPPORTED_LANGUAGE` error; no guessing or silent fallback | Implemented and tested | Language resolver and provider tests |
| Voice absent for Hindi/Marathi | Honest `VOICE_UNAVAILABLE` message; English voice not silently substituted | Implemented and tested with mocks | Web/mobile TTS fallback tests |
| Provider not configured on server | No audio upload; status `NOT_CONFIGURED`; message explains browser/device speech | Implemented and tested | Server voice status and NOT_CONFIGURED provider tests |
| No raw audio in logs/audit | No audio is sent to the API or logged; audit contains no transcript | Implemented and tested | Audit test in `assistant.voice.test.ts` |
| No background recording | Hidden tab/app background cancels listening and playback; unmount cleanup | Implemented and tested (core/UI logic); real browser/device not run | Lifecycle guard and session tests; implementation in `VoicePanel.tsx` and `VoiceControls.tsx` |
| Secrets | No provider keys or credentials in web/Android code; voice status exposes no secrets | Implemented and tested | API response assertion; environment has no new voice keys |
| Injection via transcript | Transcript goes through the same sanitisation, injection detection and refusal path as typed text | Implemented and tested | Existing engine/HTTP injection tests; shared endpoint test |
| Write actions | Still none; no voice tool or command can change records; write intents return navigation guidance | Implemented and tested | Server engine/HTTP tests; UI requires explicit send |
| Web/Android permission declarations | `android.permission.RECORD_AUDIO` and speech-recognition plugin permission texts in `mobile/app.json`; runtime permission requested through the module | Implemented (config verified); runtime **blocked by environment** | `expo config` output; Expo Doctor; no device to test dialog |
| Audio cleanup | Browser permission stream tracks stopped; no PULSE audio files; listeners/timers removed on cancel/end/background | Implemented and tested (mocks) | Permission stream cleanup test; STT listener cleanup tests; session tests |
| Error messages | Fixed, safe user messages; no stack traces, provider keys or internal details | Implemented and tested | Error-mapping tests |

## 3. Medical safety controls

Voice follows every existing PULSE AI medical safety rule. The transcript is treated exactly like typed text by the assistant engine.

- Never diagnose a condition, prescribe medicine, recommend a dose, approve a blood transfusion, decide final donor eligibility, guarantee availability or claim an ambulance was dispatched.
- Clinical questions (medication, diagnosis, treatment, transfusion/donor eligibility, emergency severity) are blocked with fixed guidance to contact local emergency services or a qualified professional, in English, Hindi or Marathi.
- A spoken instruction never executes a consequential action. PULSE AI has no write tools, no voice command executor and no automatic SOS submission. Voice messages require explicit review and Send.
- Medical safety tests for voice transcripts cover Hindi medication (`मुझे दवा की खुराक बताओ`), donor eligibility (`Am I eligible to donate blood?`) and diagnosis (`What disease do I have?`). Each returns deterministic emergency guidance with no tool calls and a safety-blocked trace.
- Voice safety relies on the same deterministic rules, output guard and role checks as text; no separate voice policy bypass exists.

## 4. Verification status

- **Automated tests:** 133 DB-free tests pass across 8 files; 42 are new voice tests (`assistant.voice.test.ts` 22, `assistant.voiceClient.test.ts` 20). Mock speech providers and mock browser/Expo engines are used only in tests and are clearly labelled.
- **What tests prove:** permission granted/denied mapping and stream track cleanup; STT/TTS not-configured behaviour; language resolution for English, Hindi, Marathi and mixed Hindi-English; transcript validation; limits; cancellation; playback pause/resume/stop; no overlapping sessions; timeout/network mapping; lifecycle/background interruption; conversation integration; role denials; medical safety; audit without content; rate limit; honest fallback when a voice is missing.
- **What tests do not prove:** real microphone capture, real speech recognition accuracy, real pronunciation, real browser permission dialogs, real Android permission dialogs, real Android TTS engines, real network transport to browser/device speech services.
- **Browser runtime evidence:** none. **Blocked by environment:** no local PostgreSQL service, Docker engine or `psql`, so the API cannot start and the authenticated PULSE AI page cannot be opened; no real microphone test was possible.
- **Android device runtime evidence:** none. **Blocked by environment:** no Android SDK, adb, emulator or device. Mobile typecheck, Expo Doctor 20/20 and Android export pass, but export is not device testing.
- **Server-side STT/TTS:** **Provider not configured**; no audio endpoint, no paid service, no keys.

## 5. Residual risks and limitations

| Risk / limitation | Impact | Mitigation / next step |
| --- | --- | --- |
| Platform speech service may process audio in the cloud with its own retention policy | User privacy depends on browser/OS vendor settings | UI disclosure before use; no PULSE audio storage; user chooses to tap the mic; future on-device-only option requires device testing |
| Hindi/Marathi/mixed recognition accuracy varies by browser/device speech engine | Wrong or partial transcript | Editable review before send; explicit Send only; no automatic action; no accuracy claim |
| Android STT needs a development build; Expo Go lacks the native module | STT shows `NOT_CONFIGURED` in Expo Go | Honest fallback message; text chat and TTS remain usable; use a development build on a device |
| No real browser or Android device verification yet | UI/runtime defects may exist in permission dialogs, voices, layout or animations | Manual checks on Chrome/Edge, Firefox fallback and an Android device with a dev build; verify Hindi/Marathi voice availability |
| Long replies can be cut for speech at 4000 characters | Spoken audio omits tail | Visible notice; full reply stays on screen |
| Browser speech synthesis pause/resume quirks on some browsers | Pause may not behave exactly | Calls are guarded; stop always cancels; runtime check needed on target browsers |
| Future server STT/TTS provider | Would introduce audio handling obligations | Requires explicit approval, consent disclosure, retention/deletion policy, encryption, rate limits, audit without content and tests before enabling |

## 6. Out of scope

No voice-driven write actions, voice biometrics, continuous listening, wake words, background microphone use, server audio upload, paid speech APIs or Milestone F–J features were added. TrustGuard and later milestones were not started.
