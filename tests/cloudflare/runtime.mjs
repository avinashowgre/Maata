// Starts Maata in workerd, the runtime Cloudflare itself uses, through wrangler dev.
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
export async function startWorker({ port, appOrigins = 'https://localhost', state, vars = {}, broken = false }) {
  const all = { MAATA_OPEN_TEST: '1', MAATA_STORAGE_KEY: 'ab'.repeat(32), MAATA_ADMIN_TOKEN: 'synthetic-visual-test-admin', MAATA_INVITES: '', MAATA_APP_ORIGINS: appOrigins, ...vars };
  const dir = state || await mkdtemp(path.join(tmpdir(), 'maata-worker-'));
  const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 1000), '--persist-to', dir, '--show-interactive-dev-session=false', ...Object.entries(all).flatMap(([k, v]) => ['--var', `${k}:${v}`])],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, detached: true });
  let log = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', d => { log += d; });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode) return;
    const ended = new Promise(r => child.once('exit', r));
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    await ended;
  };
  process.on('exit', () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} });
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => process.exit());
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/config`);
      if (broken || r.headers.get('content-type')?.includes('json')) return { stop, dir, log: () => log };
      const page = await r.text();
      if (i > 60) { await stop(); throw Object.assign(Error(`Unexpected reply ${r.status}: ${page.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 900)}\n${log}`), { fatal: true }); }
    } catch (e) { if (e.fatal) throw e; }
    await new Promise(r => setTimeout(r, 250));
  }
  await stop();
  throw Error('wrangler dev did not start:\n' + log);
}
