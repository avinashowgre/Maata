// Builds mobile/www from public/, pointed at one Maata server.
// Usage: npm run build:app -- https://chat.example.com   (or set MAATA_APP_SERVER)
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const mobile = fileURLToPath(new URL('..', import.meta.url)), pub = path.join(mobile, '..', 'public');

export async function build(address, out) {
  let url;
  try { url = new URL(address); } catch { throw Error('Give the server address, for example https://chat.example.com'); }
  const local = ['127.0.0.1', 'localhost', '10.0.2.2'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw Error('The server must use https:// (http:// is allowed only for local testing).');
  if (url.origin !== address.replace(/\/$/, '')) throw Error('Give only the server address, without a path.');
  const server = url.origin, socket = server.replace(/^http/, 'ws');
  let html = await readFile(path.join(pub, 'index.html'), 'utf8');
  const swap = (from, to) => { if (!html.includes(from)) throw Error('public/index.html changed; update build-web.mjs: ' + from); html = html.replace(from, to); };
  swap('<link rel="manifest" href="/manifest.webmanifest">', `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ${server} ${socket}; object-src 'none'; base-uri 'none'"><meta name="maata-server" content="${server}">`);
  swap(' · <a href="/mockups.html">Design gallery</a>', '');
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  // Only the chat client ships in the app: no moderation page, design gallery or service worker.
  for (const f of ['app.js', 'secure.js', 'crypto/maata_crypto.js', 'crypto/maata_crypto_bg.wasm', 'style.css', 'icon-192.png', 'icon-512.png']) await cp(path.join(pub, f), path.join(out, f));
  await writeFile(path.join(out, 'index.html'), html);
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const server = await build(process.argv[2] || process.env.MAATA_APP_SERVER || '', path.join(mobile, 'www'));
    await writeFile(path.join(mobile, 'app-server.json'), JSON.stringify({ server }) + '\n');
    console.log(`App bundle ready in mobile/www, connecting to ${server}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
