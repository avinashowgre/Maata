// End-to-end encryption in real browsers against the real server. Synthetic data only.
import { test, expect } from '@playwright/test';
let n = 0;
async function join(browser, baseURL, name) {
  const c = await browser.newContext({ baseURL, serviceWorkers: 'block', extraHTTPHeaders: { 'X-Forwarded-For': `10.1.0.${n++}` } }), p = await c.newPage();
  p.wire = []; // everything that leaves or reaches this browser
  p.on('request', r => p.wire.push(r.postData() || ''));
  p.on('response', async r => { if (r.url().includes('/api/')) p.wire.push(await r.text().catch(() => '')); });
  p.on('websocket', ws => { ws.on('framesent', f => p.wire.push(String(f.payload))); ws.on('framereceived', f => p.wire.push(String(f.payload))); });
  await p.goto('/#join');
  p.name = `${name}_${Date.now().toString(36)}${n++}`;
  await p.getByRole('textbox', { name: 'Username' }).fill(p.name);
  for (const x of await p.getByRole('checkbox').all()) await x.check();
  await p.getByRole('button', { name: 'Get started' }).click();
  await expect(p.locator('#network')).toHaveText('Online');
  return p;
}
const nav = (p, t) => p.locator(`#nav [data-id="${t}"]`);
async function open(p, other) { await nav(p, 'Chats').click(); await p.locator('#content .person', { hasText: other.name }).getByRole('button', { name: 'Open' }).click(); }
async function connect(browser, baseURL) {
  const a = await join(browser, baseURL, 'Ann'), b = await join(browser, baseURL, 'Ben');
  await a.locator('.person', { hasText: b.name }).getByRole('button', { name: 'Say hello' }).click();
  await nav(b, 'Requests').click();
  await b.getByRole('button', { name: 'Accept' }).click();
  await expect(b.locator('#send')).toBeVisible();
  await open(a, b);
  return [a, b];
}
const box = p => p.getByRole('textbox', { name: 'Message' });
async function say(p, text) { await box(p).fill(text); await box(p).press('Enter'); await expect(bubble(p, text)).toBeVisible(); }
const bubble = (p, text) => p.locator('.bubble', { hasText: text });
const locked = p => p.locator('.text.locked');

test('nothing readable crosses the network, in either direction', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  await say(a, 'pineapple rendezvous');
  await expect(bubble(b, 'pineapple rendezvous')).toBeVisible();
  await say(b, 'marmalade reply');
  await expect(bubble(a, 'marmalade reply')).toBeVisible();
  for (const p of [a, b]) {
    const wire = p.wire.join('\n');
    expect(wire).toContain('"kind"');
    expect(wire).not.toMatch(/pineapple|marmalade/);
  }
});

test('both phones show the same safety code, different for every pair', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  const code = async p => {
    await p.getByRole('button', { name: 'Chat options' }).click();
    await p.getByRole('button', { name: 'Safety code' }).click();
    return (await p.locator('.code').innerText()).replace(/\s+/g, ' ').trim();
  };
  const one = await code(a);
  expect(one).toMatch(/^(\d{5} ){11}\d{5}$/);
  expect(await code(b)).toBe(one);
  await a.getByRole('button', { name: 'The codes match' }).click();
  await expect(a.locator('#chatStatus')).toHaveText('Encrypted, safety code checked');
  const [c] = await connect(browser, baseURL);
  expect(await code(c)).not.toBe(one);
});

test('chats continue after both sides reload', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  await say(a, 'before'); await expect(bubble(b, 'before')).toBeVisible();
  await say(b, 'reply before'); await expect(bubble(a, 'reply before')).toBeVisible();
  await a.reload(); await b.reload();
  await open(a, b); await open(b, a);
  await say(a, 'after'); await expect(bubble(b, 'after')).toBeVisible();
  await say(b, 'reply after'); await expect(bubble(a, 'reply after')).toBeVisible();
  for (const p of [a, b]) await expect(locked(p)).toHaveCount(0);
});

test('both people can write first at the same moment', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  await Promise.all([say(a, 'from ann'), say(b, 'from ben')]);
  await expect(bubble(a, 'from ben')).toBeVisible(); await expect(bubble(b, 'from ann')).toBeVisible();
  for (let i = 0; i < 4; i++) { await say(i % 2 ? a : b, 'round ' + i); await expect(bubble(i % 2 ? b : a, 'round ' + i)).toBeVisible(); }
  for (const p of [a, b]) await expect(locked(p)).toHaveCount(0);
});

test('two open tabs never damage the chat', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  const a2 = await a.context().newPage();
  await a2.goto('/'); await open(a2, b);
  for (let i = 0; i < 6; i++) await say(b, 'burst ' + i);
  await Promise.all([say(a, 'tab one'), say(a2, 'tab two')]);
  for (const t of ['tab one', 'tab two']) await expect(bubble(b, t)).toHaveCount(1);
  for (const p of [a, a2]) { for (let i = 0; i < 6; i++) await expect(bubble(p, 'burst ' + i)).toHaveCount(1); await expect(locked(p)).toHaveCount(0); }
  await say(b, 'still fine'); await expect(bubble(a2, 'still fine')).toBeVisible();
});

test('a message locked just before the app closes is sent once when it returns', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  await say(a, 'hello'); await expect(bubble(b, 'hello')).toBeVisible();
  await a.evaluate(async () => {
    const secure = await import('/secure.js');
    const s = await (await fetch('/api/state', { headers: { Authorization: 'Bearer ' + localStorage.getItem('maata.session') } })).json();
    await secure.lock(s.me, s.requests[0].other, { id: 'interrupted-message', text: 'nearly lost' });
  });
  await a.reload();
  await expect(bubble(b, 'nearly lost')).toHaveCount(1);
  await open(a, b);
  await expect(bubble(a, 'nearly lost')).toHaveCount(1);
  await say(a, 'next'); await expect(bubble(b, 'next')).toBeVisible();
});

test('a retry after a lost reply is delivered once', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  await say(a, 'hello'); await expect(bubble(b, 'hello')).toBeVisible();
  await a.evaluate(() => { WebSocket.prototype.send = function () { this.close(); }; });
  let drop = true;
  await a.route('**/api/send', async route => { if (!drop) return route.fallback(); drop = false; await route.fetch(); await route.abort(); });
  await box(a).fill('only once'); await box(a).press('Enter');
  await expect(a.locator('#toast')).toContainText('Not sent');
  await box(a).press('Enter');
  await expect(bubble(a, 'only once')).toHaveCount(1);
  await expect(bubble(b, 'only once')).toHaveCount(1);
  await expect(locked(b)).toHaveCount(0);
});

test('if the server swaps someone’s keys, the chat stops with a warning', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL), evil = await join(browser, baseURL, 'Eve');
  await say(a, 'hello'); await expect(bubble(b, 'hello')).toBeVisible();
  const keys = await evil.evaluate(() => JSON.parse(localStorage.getItem('maata.profile')).keys);
  await a.route('**/api/state', async route => {
    const r = await route.fetch(), j = await r.json();
    for (const x of j.requests) if (x.other.keys) x.other.keys = keys;
    await route.fulfill({ response: r, json: j });
  });
  await a.reload(); await open(a, b);
  await expect(a.locator('#compose')).toContainText('security keys changed unexpectedly');
  await expect(a.locator('#send')).toHaveCount(0);
});

test('a damaged message shows a notice and the next ones still work', async ({ browser, baseURL }) => {
  const [a, b] = await connect(browser, baseURL);
  await say(a, 'fine'); await expect(bubble(b, 'fine')).toBeVisible();
  await say(b, 'also fine'); await expect(bubble(a, 'also fine')).toBeVisible();
  let damage = true;
  await b.route('**/api/state', async route => {
    const r = await route.fetch(), j = await r.json();
    for (const m of j.inbox) if (damage) { m.body = m.body.slice(0, -8) + 'AAAAAAAA'; damage = false; }
    await route.fulfill({ response: r, json: j });
  });
  await say(a, 'broken on the way');
  await expect(locked(b)).toHaveCount(1);
  await say(a, 'works again'); await expect(bubble(b, 'works again')).toBeVisible();
  await say(b, 'and back'); await expect(bubble(a, 'and back')).toBeVisible();
});

test('a device without its keys cannot pretend to work', async ({ browser, baseURL }) => {
  const a = await join(browser, baseURL, 'Ann');
  await a.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open('maata-local', 2); r.onsuccess = () => { const t = r.result.transaction('device', 'readwrite'); t.objectStore('device').clear(); t.oncomplete = ok; t.onerror = no; }; }));
  await a.reload();
  await expect(a.getByText('no longer has the keys')).toBeVisible();
  await a.getByRole('button', { name: 'Start again' }).click();
  await a.getByRole('button', { name: 'Delete history and start' }).click();
  await expect(a.getByRole('button', { name: 'Get started' })).toBeVisible();
});
