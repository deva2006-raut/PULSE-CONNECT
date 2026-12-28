# PULSE CONNECT — Milestone Q Android Setup

Date: 2026-12-28

- Prerequisites: Node.js `v22+`, Expo SDK 58, Android Studio / Android SDK platform-tools (`adb`), emulator or USB-debugging device.
- Env config: set `EXPO_PUBLIC_API_BASE_URL` to a reachable API URL (for Android emulator loopback use `http://10.0.2.2:4000/api/v1`).
- Commands:
  - Typecheck: `npm --prefix mobile run typecheck`
  - Export Android bundle: `npm --prefix mobile run export:android`
  - Run on device/emulator: `npm --prefix mobile run android`
- Zero Three.js dependencies in `mobile/package.json`.
- Device execution status: **Blocked** (`ANDROID_HOME` unset; `adb` unavailable).
