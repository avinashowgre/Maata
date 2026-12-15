# Maata CI

> v0.2.4: CI now runs without a lockfile or approved screenshots, with warnings. Download `package-lock` and `baseline-candidates` from the first run, review them, and commit them (`package-lock.json` in the root, screenshots under `tests/visual/baselines/`). From then on installs are locked and screenshots are compared. The text below describes the earlier manual setup.

Local prototype only. No deployment workflow. No production accounts, credentials or messages in CI.

## 1. One-time setup on your laptop

Node 22, npm, Git, a GitHub repository, and Docker (or another compatible container runtime) are recommended. Start from the v0.2.2 root, not the ZIP parent. The project currently uses plain JavaScript and a Node server, not React or a bundler.

```sh
npm install
npm run build
npm test
```

Commit the generated `package-lock.json`. It is deliberately not fabricated in this ZIP: the sandbox cannot resolve registry.npmjs.org. GitHub Actions uses `npm ci` and will fail until a valid lockfile is committed. Check that `npm ls ws @playwright/test` reports both packages. `MAATA_REQUIRE_WS=1 npm run test:ci` makes a missing WebSocket dependency fail, rather than skip. Resolve dependency audit findings before sharing a build.

## 2. Generate candidate Linux screenshot baselines

The Playwright version in package.json and the Docker tag must match (currently 1.57.0). A Linux container is used in CI for consistent fonts and rendering. From the project root in macOS/Linux shell:

```sh
docker run --rm -it --ipc=host \
  -v "$PWD:/work" -w /work \
  -v maata-linux-deps:/work/node_modules \
  -e CI=true \
  mcr.microsoft.com/playwright:v1.57.0-noble \
  bash -lc 'npm ci && npm run test:visual:update && npm run test:e2e'
```

The separate named volume prevents Linux dependencies overwriting the host node_modules. On a system without Docker, use GitHub Codespaces or a matching Linux environment to create candidate snapshots; do not approve macOS baselines as Linux baselines. On ARM, if the matching image is unavailable, try the same amd64 image with `--platform linux/amd64` and note emulation can be slow. CI uses the hosted Linux architecture; prefer matching it for baseline generation.

Inspect all 33 PNGs under `tests/visual/baselines/linux/` (11 states across 3 viewports), especially Discover against `docs/screens/approved-discover-reference.jpeg`. Review accessibility and real-device screenshots separately; a fixture screenshot cannot prove server functionality. Approve only intended visuals. Commit the approved PNGs. Do not run update mode to silence an unexplained regression. The guard checks file presence, not human approval.

Repeat the Docker command with `npm ci && npm run test:visual && npm run test:e2e` instead of update mode. `npm run test:visual:report` opens the most recent HTML report; E2E and visual runs overwrite the local report by default. See PLAYWRIGHT_README.md for host browser setup, useful for exploratory tests.

## 3. GitHub setup

Create an empty private GitHub repository, or add the files to your existing repository. Do not force-push or overwrite your existing project history. If this is a new repository, run:

```sh
git init -b main
git add .
git commit -m "Maata v0.2.2: CI and safety checks"
git remote add origin YOUR_REPOSITORY_URL
git push -u origin main
```

Check Settings > Actions > General and enable GitHub Actions if needed. In Actions, open Maata CI. Every PR update, main push and manual dispatch starts five parallel jobs: Build & syntax, API & WebSocket tests, Playwright E2E, Visual regression, Dependency audit. New commits cancel older runs for the same PR/ref. Test failure reports are downloadable under the workflow run, with 7-day retention. CI never updates screenshots or deploys. Jobs require network access for npm and the Playwright container.

If your GitHub plan permits it, protect main with required checks for all five jobs, disallow direct pushes and require review of intended visual changes. GitHub Free private repositories may not support enforcing those protections; do manual merge review rather than claiming enforcement. Keep repository permissions read-only by default. Workflow references use official major-version tags for this prototype; before public release, pin verified action SHAs and container digests, enable dependency update review, and add secret scanning and deeper static analysis. Never use pull_request_target to execute untrusted PR code with secrets.

## 4. Cost and maintenance

GitHub-hosted standard public repo runners are free; private repo included usage and storage limits vary by plan. See https://docs.github.com/en/actions/concepts/billing-and-usage. Check account usage and billing budgets, disable paid overage where supported, and avoid retaining reports indefinitely. Start with these five jobs, not a separate microservice or a paid screenshot vendor. A vulnerability audit is not a penetration test; syntax checks are not a lint/style suite; all release gates in the architecture review still apply.

## Verification status

Local build and HTTP test passed. WebSocket test skipped in ordinary local mode; strict CI mode correctly rejects missing ws. Workflow YAML parsed, but no GitHub workflow was actually run. Baselines are absent; visual guard fails intentionally until supplied. Browser E2E and visual execution and dependency audit are not verified. No package-lock.json or approved screenshots are included.
