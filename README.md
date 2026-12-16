# Maata v0.5.0: engineering beta candidate (not public-release ready)

Consent-first, text-only, one-to-one chat. Maata is an installable web app (PWA): one Node server and one responsive web client for phone, tablet and desktop. The same client also runs as a hybrid iPhone/Android app; see [mobile/README.md](mobile/README.md).

**Messages are end-to-end encrypted, but the design and code have not been independently reviewed.** Do not advertise it as secure, and use synthetic data only. See [docs/E2EE-DESIGN.md](docs/E2EE-DESIGN.md). Read [BETA_HANDOFF.md](BETA_HANDOFF.md) before deploying, and [CHANGELOG.md](CHANGELOG.md) for what changed.

```sh
npm install
npm test
npm start      # http://127.0.0.1:4173, admin token is printed in the terminal
```

Needs Node 22.13 or newer. Open the app in two browser profiles to chat with yourself. Moderation is at `/admin.html`.

---

The original v0.2.2 README follows for historical context. Where it differs from the changelog, the changelog is right.

# Maata — local prototype 0.2.2

Sky-blue, consent-based text chat. This is a **local engineering prototype**, not a safe public deployment. Use synthetic messages only. It deliberately does not claim end-to-end encryption. Node.js 20+ required. The maintained `ws` package is an optional dependency for WebSocket development. HTTP fallback works without dependencies.

## Start

```sh
npm install
npm test
npm start
```

Open http://127.0.0.1:4173 in two independent browser profiles (normal and private windows also work for a quick test). Create two different usernames with the adult declaration. Send a request, accept in the other browser, open Chats, and exchange messages. Delete a local copy and check that the other browser retains it. Open Report to select evidence. Visit http://127.0.0.1:4173/admin.html and paste the admin token printed in the terminal to review reports. Visit /mockups.html for static design studies. To try the responsive layout, resize the browser or use device emulation. PWA installation depends on browser support; localhost is a secure-context exception. The server binds to loopback intentionally. Do not expose it to the internet or LAN.

## What's working at API level
- Anonymous bearer sessions, age/terms declaration, normalized unique usernames.
- Presence and discovery, consent requests (accept/decline/cancel), blocking and ending conversations.
- Text message queue, delivery acknowledgements, duplicate request ID rejection, local IndexedDB persistence in the frontend.
- Report selected messages or whole history (up to 100), optional blocking. Server HMAC receipts detect modification of demo messages; they do not establish whether a claim is fair or prove E2EE authenticity.
- Human moderation queue, warning, 24-hour suspension after strike two, indefinite suspension after strike three, emergency suspension, account deletion and token revocation.
- Request/message/registration rate limits and finite delivery queue.
- Responsive frontend, service-worker shell, manifest and icons. No ads or payments.

## What is NOT production-ready
- All server state (including identities, pending messages, moderation, deduplication and receipt key) is volatile in process memory. Restart invalidates sessions and receipts. Existing local messages may still be readable. No persistent production database or deletion-retention job yet.
- Plaintext relay in memory; HTTP/WS on localhost by default, optional HTTPS/WSS. TLS is transport security, not E2EE. Server can read messages while delivering. Never use sensitive/real user data. HMAC is for prototype evidence integrity, not an audited messaging protocol. Production E2EE must use a reviewed protocol and independently reviewed reporting design.
- QR device linking, multi-device history/sync, profile pictures, username editing, appeals, push notifications, delivery/read indicators, full retry/outbox, localization, and robust ban-evasion detection are not implemented. Static design studies represent planned features only.
- Age declaration is not verified age. Public adult stranger-chat launch requires age-assurance, jurisdiction-specific legal and safety review, real moderation capacity, abuse monitoring, retention, accessibility/security testing, and operational controls.
- Token stored in localStorage for local demo; production requires hardened session storage, TLS, secure origin checks, key storage, revocation, admin MFA/RBAC, durable audit logs. No account recovery or backup is planned. Browser storage can be evicted.
- Browser automation was attempted but Chromium blocked localhost navigation (ERR_BLOCKED_BY_ADMINISTRATOR); visual interaction and PWA installation are not verified. Core HTTP integration, HTTPS smoke test and JS syntax checks passed. Socket runtime test skipped because registry DNS was unavailable. Earlier mockups are layout inventories; the original approved Discover screenshot in docs/screens/approved-discover-reference.jpeg is the canonical visual reference.

## Layout
`server.mjs` API and static server; `public/` responsive client, service worker, admin and design gallery; `tests/api.test.mjs` integration checks; `docs/` specification and design boards. Production architecture and acceptance criteria are in the FS.

## Realtime architecture (v0.2)

- With `ws` installed, browser sends chat commands over an authenticated WebSocket and receives targeted invalidation events. The same API authorization and quotas apply. State retrieval and acknowledgments use HTTP(S), not a pure socket-only protocol. With no connection, the local prototype uses HTTP fallback.
- Socket authentication is a first-frame bearer token (not a URL query parameter). Origin check, auth deadline, connection caps, frame size, compression off, ping/pong, buffered-output limit, reconnect backoff and per-send authorization are included in source. These controls have not been runtime-tested together.
- Realtime steady-state refresh interval is 25 s instead of 2.5 s (90% fewer periodic state reads, not a total cost estimate). Invalidation events cause additional reads; disconnected fallback uses 5 s polling.
- TLS development option: provide trusted certificate and key paths; the server remains bound to loopback. No key or certificate is included.

```sh
npm install
# Optional local TLS: use your own locally trusted cert, matching the hostname.
MAATA_TLS_KEY=/absolute/path/key.pem MAATA_TLS_CERT=/absolute/path/cert.pem MAATA_ORIGIN=https://127.0.0.1:4173 npm start
```

Open the matching HTTPS origin. Browser automatically chooses `wss:` on HTTPS. Verify the certificate in your browser; never bypass trust checks for public deployment. `npm test` includes a WebSocket test when ws is installed. If skipped, install ws and rerun; do not consider realtime verified until it passes.

## Privacy, safety and cost gates

Production must require HTTPS/WSS and reviewed E2EE (including reporting evidence authenticity); never silently downgrade to plaintext. Use local histories; only transient per-device encrypted queues; no cloud backup or account recovery. Cap bytes, message rates and active registrations. Monitor aggregate connection-minutes, queue depth, bandwidth and moderation workload, not chat content. Enforce a registration circuit breaker, durable moderation records with limited retention, stronger age assurance, human appeals, and administrator MFA/RBAC before launch. No public deployment until all P0 gates in the FS are met.

UI: original light-blue Say hello buttons (#E0F2FE, text #0369A1), white cards, sky background #F0F9FF, cyan logo gradient. Earlier static wireframe boards remain for screen inventory only.

## Visual regression testing (v0.2.1)

See [PLAYWRIGHT_README.md](PLAYWRIGHT_README.md) for configuration, browser installation, first-time baseline approval, screenshot regression, HTML reports and troubleshooting. `npm run test:visual:update` creates candidate baselines; `npm run test:visual` compares without updating; `npm run test:e2e` exercises two real browser sessions. No screenshot baselines have been approved in this build.

## Engineering checks (v0.2.2)
See [CI_README.md](CI_README.md) for GitHub Actions, reproducible screenshots, first-run lockfile and baseline setup, and release gates. See [docs/ARCHITECTURE-REVIEW.md](docs/ARCHITECTURE-REVIEW.md) for product scope, gaps and acceptance criteria. Evidence-free reports are accepted for triage but cannot automatically become sanctions in this prototype.
