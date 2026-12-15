# Maata v0.2 verification

- PASS: core HTTP API integration suite (one test group, multiple assertions).
- PASS: Node syntax checks for server, realtime adapter, client, admin, service worker and tests.
- PASS: HTTPS GET / with certificate verification using a temporary self-signed certificate trusted by curl. Certificate/key were not packaged.
- SKIPPED: WebSocket integration test, because `ws` was not installed and npm registry DNS lookup returned EAI_AGAIN. The source adapter has not been runtime-tested.
- NOT VERIFIED: browser UI, PWA installation, E2EE, multi-device QR linking, security and load tests. Previous browser test restriction remains unresolved.
- NOT PRODUCTION READY: plaintext relay, volatile server state, no reviewed E2EE or stronger age assurance. Use synthetic data only.

## v0.2.1 visual testing addendum
- PASS: `node --check` for Playwright config and all new test files; existing core HTTP integration suite passed again.
- SKIP: existing WebSocket runtime test (optional dependency unavailable).
- NOT RUN: Playwright visual and live two-user browser suites; Playwright Test dependency not installed in this environment. No baseline screenshots produced or approved.
- Test configuration, source and instructions are in the package. FS v0.2 remains unchanged; the separate Playwright README documents the additional test coverage.
