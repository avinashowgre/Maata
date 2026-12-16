// Isolated test server; never inherit a developer's TLS or origin configuration.
delete process.env.MAATA_TLS_KEY;
delete process.env.MAATA_TLS_CERT;
delete process.env.MAATA_ORIGIN;
process.env.MAATA_ADMIN_TOKEN = 'synthetic-visual-test-admin';
// Each browser context sends its own address, so tests do not share one sign-up limit.
process.env.MAATA_TRUST_PROXY = '1';
process.env.MAATA_APP_ORIGINS = 'http://127.0.0.1:4184';
if (process.env.MAATA_TEST_HOST === 'cloudflare') {
  // The same browser tests against Cloudflare's own runtime.
  const {startWorker} = await import('../cloudflare/runtime.mjs');
  await startWorker({port: 4183, appOrigins: process.env.MAATA_APP_ORIGINS});
} else {
  const {server} = await import('../../server.mjs');
  server.listen(4183,'127.0.0.1');
}

// The app bundle on its own origin, as it runs inside the iPhone and Android shells.
const {build} = await import('../../mobile/scripts/build-web.mjs');
const {createServer} = await import('node:http');
const {mkdtemp, readFile} = await import('node:fs/promises');
const {tmpdir} = await import('node:os');
const path = await import('node:path');
const www = await mkdtemp(path.join(tmpdir(), 'maata-www-'));
await build('http://127.0.0.1:4183', www);
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.wasm':'application/wasm'};
createServer(async (q, r) => {
  const name = q.url === '/' ? 'index.html' : path.normalize(q.url).replace(/^[/.]+/, '');
  try { const d = await readFile(path.join(www, name)); r.writeHead(200, {'Content-Type': types[path.extname(name)] || 'application/octet-stream'}); r.end(d); }
  catch { r.writeHead(404); r.end(); }
}).listen(4184, '127.0.0.1');
