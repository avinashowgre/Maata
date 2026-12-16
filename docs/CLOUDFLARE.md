# Maata on Cloudflare (free plan)

Accounts, chats, reports and waiting messages are stored permanently, and nothing sleeps. The rules are the same code that runs on Node (`core.mjs`); `worker.mjs` only connects them to Cloudflare.

## Set up once
1. In the Cloudflare dashboard, open Workers, choose Create, then import this GitHub repository. Name it `maata`, branch `main`, deploy command `npx wrangler deploy`.
2. Add three **secrets** to the Worker (Settings, then Variables and Secrets):
   - `MAATA_STORAGE_KEY`: 64 hex characters, from `openssl rand -hex 32`. **Keep a private copy and never change it.** Without it the stored data cannot be opened.
   - `MAATA_ADMIN_TOKEN`: at least 32 characters, from `openssl rand -hex 24`.
   - `MAATA_INVITES`: invitation codes separated by commas, each at least 24 characters. More can be added later.
3. Open the `workers.dev` address. Until the secrets are set, Maata answers "not set up yet" and stores nothing.

Every push to `main` then deploys by itself. Accounts are kept; people reconnect within seconds.

## Limits (checked December 2026)
100,000 requests, 13,000 GB-seconds and 100,000 stored rows a day. One always-on object uses about 11,000 GB-seconds a day. A message writes roughly six to ten rows, so writes run out first, at around 10,000 messages a day. Past a limit, requests fail until midnight UTC; free accounts are not charged. Maata itself also caps accounts at 100 and live connections at 200.

## Good to know
- One object holds all state, so it lives in one region. That keeps consent and blocking exact, and is fine for hundreds of people, not hundreds of thousands.
- Request logs are off, because they would record who connects and when.
- Cloudflare handles the connection, so it can see addresses and timing, as any host can. It cannot read messages.
- There is no automatic copy of the data elsewhere. Cloudflare can restore the database to a point in the recent past.
- `MAATA_OPEN_TEST` is for automated tests only, and is refused on any public address.
