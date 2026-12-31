# ATLAS AI — أطلس

Autonomous cloud-first multi-agent workspace (React + Vite frontend, Express API,
Firebase auth/Firestore, Gemini agent loop).

## Atlas Cloud Computer (Phase 1)

The `Computer` tab runs tasks on a real isolated **E2B desktop** sandbox:
cloud shell commands, files, browser, mouse, keyboard and screenshots. Nothing
runs locally or on the app server; if E2B is not configured the feature fails
clearly instead of falling back.

- Full design, setup, security limits and verification status:
  [`docs/COMPUTER.md`](docs/COMPUTER.md)
- Environment placeholders: [`.env.computer.example`](.env.computer.example)

Quick start:

```bash
bun install
cp .env.computer.example .env   # then set E2B_API_KEY and GEMINI_API_KEY
bun run dev
```

Tests (unit tests use a fake E2B transport and are not proof of E2B behavior):

```bash
npx tsc --noEmit
node --import tsx --test tests/computer/*.test.ts
E2B_API_KEY=... node --import tsx --test tests/computer/e2b.integration.test.ts
```
