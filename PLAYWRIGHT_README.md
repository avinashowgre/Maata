# Maata — Playwright setup and visual regression guide

Version 0.2.1 · Local development only · Node.js 20+ and npm

## 1. Install (one time)

Extract `Maata_Prototype_v0.2.1_Visual_Testing.zip` and open the `maata-prototype` directory in Terminal or VS Code/Cursor. Run:

```bash
node -v
npm install
npx playwright install chromium
```

On Linux, if browser libraries are missing: `npx playwright install --with-deps chromium` (may require administrator privileges). The package pins Playwright Test 1.57.0. Commit the lockfile created by `npm install` and use `npm ci` thereafter. Browser download requires network access. Chromium emulates viewports; it is not actual iOS Safari or Android hardware testing.

## 2. Generate and approve the first baseline

```bash
npm run test:visual:update
npm run test:visual:report
```

Playwright automatically starts an isolated local Maata server at `http://127.0.0.1:4183`, then stops it after testing. No Firebase, external services, real accounts, or manually started server are needed. Keep port 4183 free. The tests use fixed synthetic data and a fixed clock, and intercept HTTP/WebSocket traffic for visual fixtures; this deliberately isolates rendering from server timing. Service workers are blocked to prevent stale assets.

Inspect all generated PNGs under `tests/visual/baselines/<platform>/<project>/...`. The project names are `mobile`, `tablet`, and `desktop`. Open `docs/screens/approved-discover-reference.jpeg` as the **canonical design reference**. The original screenshot is not a pixel baseline: it is a different rendering and viewport, with surrounding chat UI. The screenshot tests capture the actual application, not the old wireframe or AI-generated mockups. Approve the screenshots only when they match the intended UX. Fix actual CSS/layout first, regenerate, and commit the reviewed baselines. Do not approve incorrect screenshots just because a test passes. No approved PNG baselines are shipped in this package because browser rendering could not be verified in the build environment.

## 3. Run comparison tests (normal development)

```bash
npm run test:visual
npm run test:visual:report
```

The normal command never updates baselines (`updateSnapshots: 'none'`). A missing baseline fails rather than being silently approved. On a mismatch, Playwright writes expected, actual, and difference PNGs in `test-results/` and attaches them to the HTML report in `playwright-report/`. The report command opens a local report viewer; Ctrl+C stops it. Inspect the actual/diff image, fix the regression, and rerun. Update a baseline only for an intentional, reviewed UX change.

Run a subset or debug:

```bash
npx playwright test --project=mobile
npx playwright test --project=desktop -g 'discover and request sent'
npm run test:visual:ui
npx playwright test --project=mobile --headed -g 'discover and request sent'
npx playwright test --project=mobile -g 'discover and request sent' --update-snapshots=all
```

The UI runner includes all configured projects; select the one you need. The last command intentionally updates the selected mobile snapshots; review before committing. HTML reports and traces may include test DOM/network data; use only synthetic fixtures, never private chats or real tokens.

## 4. Screen coverage

| State | Snapshot | Mobile / tablet / desktop |
|---|---|---|
| Welcome + age declaration | 01-welcome-age | Yes |
| Discovery | 02-discover | Yes |
| Outgoing request | 03-request-sent | Yes |
| Incoming/sent requests | 04-requests | Yes |
| Chat list | 05-chat-list | Yes |
| Conversation | 06-conversation | Yes |
| Report dialog, selected evidence | 07-report | Yes |
| Profile and local storage controls | 08-profile | Yes |
| No users online | 09-empty | Yes |
| Account restriction | 10-restricted | Yes |
| Admin moderation review | 11-moderation | Yes |

33 expected screenshots (11 × 3). Viewports: mobile 390×844, tablet 768×1024, desktop 1440×900. All use Chromium, light mode, UTC, English, device scale 1, reduced motion, full-page screenshots, disabled animations, hidden caret and font readiness. Threshold 0.1 and maximum different pixel ratio 0.001 (0.1%). Rendering varies by OS/browser/fonts, so baselines are separated by platform. Use a consistent OS, browser version, fonts and viewport, ideally a pinned CI image; do not mix Mac and Linux reference PNGs.

Discovery includes exact CSS assertions: background #F0F9FF, white cards #FFFFFF, Say hello background #E0F2FE and text #0369A1, plus presence of logo gradient. The canonical screenshot remains the source for spacing, shape, logo and style review; the assertions do not prove pixel-perfect design fidelity. The current UI is still a prototype. QR linking, profile-picture uploads, E2EE, push notification states and other unimplemented features are not covered by these screenshots. Add tests when implemented. Also test real iOS Safari, keyboard navigation, screen readers, and PWA install separately.

## 5. Run the actual two-user browser test

```bash
npm test
npm run test:e2e
```

`npm test` runs backend integration checks (WebSocket test requires the optional `ws` dependency; install it with `npm install ws` if missing). `test:e2e` uses two independent browser contexts and a real loopback server, with no mocked API. It tests signup, request/accept, exchange of one message, local-only deletion and recipient history after reload. It can run with the HTTP fallback; check the WebSocket-specific backend test separately before claiming real-time socket coverage. It does not test production encryption or device linking.

## 6. Troubleshooting

| Symptom | Action |
|---|---|
| `playwright: command not found` | Run `npm install` in the project root. |
| Browser executable does not exist | Run `npx playwright install chromium`. |
| Port 4183 already in use | Stop the existing local process or change the port consistently in `playwright.config.mjs` and `tests/visual/start-server.mjs`. |
| Missing snapshot | Run baseline generation, manually review, then commit. |
| Every screenshot looks different | Confirm OS, Chromium version, fonts, viewport and baseline directory; do not raise tolerances to hide regressions. |
| Browser fails to navigate to localhost | Run on your laptop outside managed sandbox restrictions. Check local proxy/firewall/browser policy. |
| WebSocket test skipped | Verify `npm ls ws`; install and rerun. |
| Live flow times out | Inspect trace and console, verify both accounts are active; send me the synthetic failure log. |

Official references: https://playwright.dev/docs/test-snapshots · https://playwright.dev/docs/test-cli · https://playwright.dev/docs/test-configuration

## 7. Files and verification status

- `playwright.config.mjs`: project viewports, strict snapshot behavior, isolated web server, reporter.
- `tests/visual/start-server.mjs`: local server bootstrap.
- `tests/visual/fixtures.mjs`: stable fake account, messages and moderation data.
- `tests/visual/screens.spec.mjs`: visual checks and exact palette assertions.
- `tests/visual/live.spec.mjs`: separate real two-browser workflow.
- `docs/screens/approved-discover-reference.jpeg`: original design reference.

Node syntax checks and core HTTP regression test passed. WebSocket test skipped because `ws` unavailable. Playwright Test installation and actual visual/E2E runs are unverified; managed browser previously blocked localhost. No browser baseline has been approved. This is a development-only prototype with plaintext relay; do not publicly deploy. Existing v0.2 FS remains the underlying design specification; this README adds the test plan.
