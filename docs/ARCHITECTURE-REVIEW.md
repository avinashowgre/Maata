# Maata — product and architecture review (v0.2.2)

## Product contract
Adults-only, one-to-one, consent-first text conversations, mobile and desktop PWA. Free, no ads, no subscriptions. Pseudonymous device-bound identity, no email or phone required for proposed identity model, subject to legal age-assurance review. No audio/video calls, voice notes, chat file or photo attachments, groups, or public feeds. Keep optional funny GIFs out of first release; consider a small licensed, curated asset catalog later with a reduced-motion option and no external tracking. Unicode emoji are already supported. Retain the original sky-blue design. Profile photos remain deferred; generated initials/avatars are simpler and lower-risk. No cloud history or account recovery; other parties retain their local copies.

## Competitive positioning and experiment
Text-only and pseudonymity are already offered elsewhere (TextStrangers, Nightcap, Anoniest; product claims, not verified independent security audits). Differentiate through no unsolicited DMs, meaningful topic/language discovery, explicit end/block, reliable delivery, minimal data retention, honest privacy disclosures, and no monetized attention. Start with one small invited adult community and a scheduled window so discovery is not empty; never fake online counts. Measure aggregate active availability, request acceptance, time to first accepted chat, delivery success, return rate, report rate and moderator response time without collecting message contents. A/B testing and analytics SDKs are not required. Topic/language controls should be coarse and optional; avoid exact location, gender ranking or identifying profile information. Add opt-in icebreakers after consent; do not send unsolicited generated messages.

## Source review and release gates

| Area | Actual v0.2.2 state | Required next action / acceptance criteria |
|---|---|---|
| CI | Five jobs configured, syntax/static build & HTTP test pass locally | Commit npm lockfile and approved Linux snapshots; run all five jobs; add lint, secret scanning, dependency review, and required checks where available |
| UI | Vanilla JS responsive views, 33 configured visual comparisons, actual browser execution pending | Verify all routes, keyboard navigation, focus retention, live status, contrast, touch sizes, real iOS Safari/Android Chrome and desktop; avoid unnecessary re-render and preserve draft on send failure |
| Messaging | HTTP/optional WebSocket + invalidation/polling, volatile plaintext queue | Idempotent retry with same message ID; durable local outbox, ack after transaction, delivery state, bounded jitter/backoff, sequence and dedup tests; no silent insecure downgrade |
| E2EE | Not implemented; HMAC prototype receipts do not prove E2EE | Reviewed messaging protocol and library fit for browser/multiple devices; documented threat model; key authentication, revocation, replay and forward secrecy; independent review of user-submitted report evidence. Do not invent cryptography |
| Persistence | All server state is in memory, local IndexedDB plaintext | Transactional durable metadata, per-device encrypted transient queue, expiry job, backups for metadata only, recovery drills. Persist strikes, receipts and audit records under policy; no server chat archive |
| Sessions | Bearer token in localStorage, single demo admin token | Harden session architecture, token/key handling, device revocation, admin MFA/RBAC, secret management, CSP, trusted origin and proxy policy, CSRF controls where applicable |
| Safety | Consent, rate limits, block/report, evidence validation. New rule prevents sanctions without new target-authored receipt evidence | Human review and appeal, evidence retention/deletion, emergency restriction process for independently substantiated threats, underage reports and ban evasion. Prototype evidence is not proof that a message violates policy. Evidence-free reports can be triaged but cannot issue a sanction through current API. Account resets currently evade restrictions |
| Age and legal | Self-declaration only | Legal review by launch jurisdiction, proportionate age assurance, privacy policy, terms, abuse response procedures, real moderation staffing. Adult-only label is not verification |
| Multi-device | Not implemented | Short-lived single-use QR, mutual confirmation, per-device keys, encrypted local history transfer, no identity reset/strike bypass, linked-device revoke. Explicit limitations for remote erase and loss |
| PWA | Manifest and cache shell, no verified install or push | Version-safe scoped cache, no private content in cache, graceful offline state, install and update tests, local storage eviction disclosure, opt-in privacy-preserving generic push alerts |
| Cost/scale | 100-account process cap and fixed rate/queue caps | Capacity plan, byte-based storage limits, periodic cleanup, abuse throttling, telemetry without message contents, cost circuit breaker and emergency signup pause. Load test sockets and reconnect storms; no promise of free production hosting |

## Delivery plan (ordered)

1. CI baseline, browser and WebSocket verification; add negative and reliability tests and reproducible build. This is the immediate milestone.
2. Stabilize text delivery, drafts and local storage; refactor into testable modules. Keep current prototype as reference; decide React/TypeScript migration separately, not an incidental rewrite.
3. Select reviewed E2EE protocol/library and design reporting/identity lifecycle; persistent metadata and encrypted queue; complete security and age-assurance review. No public deployment until these gates pass.
4. Verify accessibility, device linking and deletion, offline/push semantics, incident playbook, load limits, cost cap and moderation operations. Invite-only adult pilot only after safety/security gates pass.
5. Validate retention and quality with real consenting users. Add optional language/topic discovery and small curated icebreakers if useful; consider GIFs only if evidence supports them. No calls/files/groups expansion.

## References (external guidance)
- OWASP WebSocket security: https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html
- OWASP HTML5 security: https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html
- Playwright CI: https://playwright.dev/docs/ci
- GitHub Actions billing: https://docs.github.com/en/actions/concepts/billing-and-usage
- Competitor product claims: https://textstrangers.com/ ; https://www.nightcap.chat/random-chat ; https://anoniest.com/

Existing FS v0.2 remains as historical specification; this review and CI README are the v0.2.2 addendum. The software is a local engineering prototype, not production ready.
