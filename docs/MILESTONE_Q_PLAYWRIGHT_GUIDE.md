# PULSE CONNECT — Milestone Q Playwright Guide

Date: 2026-12-28

- Configuration added at `playwright.config.ts` and scenario checklist skeleton at `tests/e2e/pulse-connect.spec.ts`.
- To enable locally (with explicit approval to download browser binaries):
  ```bash
  npm install -D @playwright/test
  npx playwright install chromium
  npx playwright test
  ```
- Browser execution status: **Blocked** (Playwright binaries and live PostgreSQL-backed API unavailable).
