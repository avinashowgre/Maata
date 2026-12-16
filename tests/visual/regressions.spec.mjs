// One browser test per client-side defect found in the v0.2.3 review. Real server, synthetic data.
import { test, expect } from '@playwright/test';
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
let n = 0;
async function call(p, path, data) {
  return p.evaluate(async ([path, data]) => {
    const r = await fetch('/api/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('maata.session'), 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    return r.status;
  }, [path, data]);
}
async function join(browser, baseURL, name, opts = {}) {
  const c = await browser.newContext({ baseURL, serviceWorkers: 'block', extraHTTPHeaders: { 'X-Forwarded-For': `10.0.0.${n++}` }, ...opts }), p = await c.newPage();
  p.on('dialog', d => d.accept());
  await p.goto('/#join');
  p.name = `${name}_${Date.now().toString(36)}${n++}`;
  await p.getByRole('textbox', { name: 'Username' }).fill(p.name);
  for (const x of await p.getByRole('checkbox').all()) await x.check();
  await p.getByRole('button', { name: 'Get started' }).click();
  await expect(p.getByRole('heading', { name: /Say hello/ })).toBeVisible();
  p.uid = await p.evaluate(() => JSON.parse(localStorage.getItem('maata.profile')).id);
  return p;
}
// Sends as this device would, through the app's own encryption, without touching its screen.
const send = (from, to, text) => from.evaluate(async ([target, text, id]) => {
  const secure = await import('/secure.js');
  const api = async (path, data) => (await fetch('/api/' + path, { method: data ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + localStorage.getItem('maata.session'), 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) })).json();
  const s = await api('state');
  const packet = await secure.lock(s.me, s.requests.find(r => r.other.id === target).other, { id, text }, () => api('claim', { target }));
  const r = await api('send', packet);
  await secure.discard(id);
  if (!r.message) throw Error(r.error);
}, [to.uid, text, `spec-message-${n++}`]);
async function pair(browser, baseURL, a = {}, b = {}) {
  const pa = await join(browser, baseURL, 'Ann', a), pb = await join(browser, baseURL, 'Ben', b);
  expect(await call(pa, 'request', { target: pb.uid })).toBe(201);
  expect(await call(pb, 'decision', { target: pa.uid, action: 'accept' })).toBe(200);
  return [pa, pb];
}
const nav = (p, t) => p.locator(`#nav [data-id="${t}"]`);
async function open(p, other) { await nav(p, 'Chats').click(); await p.locator('#content .person', { hasText: other.name }).getByRole('button', { name: 'Open' }).click(); }
const bubble = (p, text) => p.locator('.bubble', { hasText: text });

test('incoming messages appear while typing; draft and focus survive', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  await open(a, b);
  const box = a.getByRole('textbox', { name: 'Message' });
  await box.fill('half typed');
  await send(b, a, 'while you type');
  await expect(bubble(a, 'while you type')).toBeVisible();
  await expect(box).toHaveValue('half typed');
  await expect(box).toBeFocused();
  await box.press('Enter');
  await expect(bubble(a, 'half typed')).toBeVisible();
  await expect(box).toHaveValue('');
  await expect(box).toBeFocused();
});

test('reading older messages is not interrupted', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  await open(a, b);
  for (let i = 0; i < 20; i++) await send(b, a, 'line ' + i);
  await expect(bubble(a, 'line 19')).toBeVisible();
  const top = () => a.evaluate(() => document.querySelector('#thread').scrollTop);
  expect(await top()).toBeGreaterThan(100);
  await a.evaluate(() => { document.querySelector('#thread').scrollTop = 0; });
  await nav(a, 'Discover').focus();
  await send(b, a, 'newest');
  await expect(a.getByRole('button', { name: /New messages/ })).toBeVisible();
  expect(await top()).toBe(0);
  await expect(nav(a, 'Discover')).toBeFocused();
  await a.getByRole('button', { name: /New messages/ }).click();
  expect(await top()).toBeGreaterThan(100);
});

test('phone chat is full screen with the message box in view', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL, {}, phone);
  await open(b, a);
  for (let i = 0; i < 12; i++) await send(a, b, 'A message long enough to wrap on a phone screen, number ' + i);
  await expect(bubble(b, 'number 11')).toBeVisible();
  const box = await b.locator('#send').boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  await expect(b.locator('#nav')).toBeHidden();
  await b.getByRole('textbox', { name: 'Message' }).tap();
  await b.getByRole('button', { name: 'Back to chats' }).tap();
  await expect(b.getByRole('heading', { name: 'Chats' })).toBeVisible();
  await expect(b.locator('#detail')).toBeHidden();
});

test('unread badge, title and preview; cleared on open', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  await send(a, b, 'one'); await send(a, b, 'two');
  await expect(nav(b, 'Chats').locator('.badge')).toHaveText('2');
  await expect(b).toHaveTitle('(2) Maata');
  await open(b, a);
  await expect(nav(b, 'Chats').locator('.badge')).toHaveCount(0);
  await expect(b).toHaveTitle(/say hello/);
});

test('both tabs of one account show new messages', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  const a2 = await a.context().newPage();
  await a2.goto('/');
  await open(a, b); await open(a2, b);
  await send(b, a, 'in both tabs');
  await expect(bubble(a, 'in both tabs')).toBeVisible();
  await expect(bubble(a2, 'in both tabs')).toBeVisible();
});

test('report needs a choice of evidence, confirms, and always blocks', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  await open(a, b);
  await send(b, a, 'reportable');
  await expect(bubble(a, 'reportable')).toBeVisible();
  const report = async () => { await a.getByRole('button', { name: 'Chat options' }).click(); await a.getByRole('button', { name: 'Report', exact: true }).click(); };
  await report();
  await a.getByRole('button', { name: 'Submit report' }).click();
  await expect(a.locator('dialog .form-error')).toContainText('Tick at least one message');
  await a.getByRole('checkbox', { name: /reportable/ }).check();
  await a.getByRole('checkbox', { name: 'Block user immediately' }).uncheck();
  await a.getByRole('button', { name: 'Submit report' }).click();
  await expect(a.locator('#toast')).toContainText('Report sent');
  await report();
  await a.locator('dialog [name=mode]').selectOption('none');
  await a.getByRole('button', { name: 'Submit report' }).click();
  await expect(a.locator('dialog .form-error')).toContainText('is blocked, but the report wasn’t sent');
  await a.locator('dialog [data-close]').click();
  await expect(a.locator('#compose')).toContainText('You blocked this person');
  await nav(a, 'Profile').click();
  await a.getByRole('button', { name: 'Unblock' }).click();
  await expect(a.getByText('You haven’t blocked anyone.')).toBeVisible();
  await open(a, b);
  await a.getByRole('button', { name: 'Say hello again' }).click();
  await expect(nav(b, 'Requests').locator('.badge')).toHaveText('1');
});

test('an ended session can be read and then restarted', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  await send(b, a, 'kept history');
  await expect(nav(a, 'Chats').locator('.badge')).toHaveText('1');
  await a.evaluate(() => localStorage.setItem('maata.session', '0'.repeat(64)));
  await a.reload();
  await expect(a.getByText('Your session has ended')).toBeVisible();
  await a.getByRole('button', { name: 'Start again' }).click();
  await a.getByRole('button', { name: 'Delete history and start' }).click();
  await expect(a.getByRole('button', { name: 'Get started' })).toBeVisible();
  expect(await a.evaluate(() => localStorage.getItem('maata.session'))).toBe(null);
});

test('join error keeps what was typed', async ({ browser, baseURL }) => {
  const a = await join(browser, baseURL, 'Dup');
  const p = await (await browser.newContext({ baseURL })).newPage();
  await p.goto('/#join');
  await p.getByRole('textbox', { name: 'Username' }).fill(a.name);
  for (const x of await p.getByRole('checkbox').all()) await x.check();
  await p.getByRole('button', { name: 'Get started' }).click();
  await expect(p.getByRole('alert')).toContainText('taken');
  await expect(p.getByRole('textbox', { name: 'Username' })).toHaveValue(a.name);
  await expect(p.getByRole('checkbox').first()).toBeChecked();
});

test('iPhone keyboard: header, messages and message box all stay in the visible area', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL, {}, phone);
  await open(b, a);
  for (let i = 0; i < 12; i++) await send(a, b, 'keyboard message ' + i);
  await expect(bubble(b, 'keyboard message 11')).toBeVisible();
  // iOS shrinks the visual viewport and offsets it; Chromium does not, so imitate it.
  const keyboard = (height, offsetTop) => b.evaluate(([height, offsetTop]) => {
    Object.defineProperty(visualViewport, 'height', { value: height, configurable: true });
    Object.defineProperty(visualViewport, 'offsetTop', { value: offsetTop, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
    visualViewport.dispatchEvent(new Event('scroll'));
  }, [height, offsetTop]);
  const inside = async (selector, top, bottom) => {
    await expect(async () => {
      const box = await b.locator(selector).boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(top);
      expect(box.y + box.height).toBeLessThanOrEqual(bottom);
    }).toPass({ timeout: 3000 });
  };
  await keyboard(437, 330);
  await inside('#chatHead', 330, 767);
  await inside('#send', 330, 767);
  await inside('.bubble:last-child', 330, 767);
  await keyboard(844, 0);
  await inside('#chatHead', 0, 844);
  await inside('#send', 700, 844);
});

test('delete shows only on the tapped message', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL, {}, phone);
  await open(b, a);
  await send(a, b, 'first'); await send(a, b, 'second');
  await expect(bubble(b, 'second')).toBeVisible();
  const del = b.getByRole('button', { name: 'Delete for me' });
  await expect(del).toHaveCount(0);
  await bubble(b, 'first').tap();
  await expect(del).toHaveCount(1);
  await bubble(b, 'second').tap();
  await expect(bubble(b, 'second').getByRole('button')).toHaveCount(1);
  await expect(del).toHaveCount(1);
  await del.tap();
  await expect(bubble(b, 'second')).toHaveCount(0);
  await expect(bubble(b, 'first')).toBeVisible();
});

test('typing shows live to the other person, clears on send, and never crosses a block', async ({ browser, baseURL }) => {
  const [a, b] = await pair(browser, baseURL);
  await open(a, b); await open(b, a);
  await expect(a.locator('#network')).toHaveText('Online');
  await expect(b.locator('#network')).toHaveText('Online');
  const box = a.getByRole('textbox', { name: 'Message' });
  await box.pressSequentially('hel');
  await expect(b.locator('#chatStatus')).toHaveText('typing…');
  await expect(b.locator('#typing')).toHaveClass(/on/);
  await box.fill('');
  await expect(b.locator('#chatStatus')).toHaveText('Encrypted');
  await box.pressSequentially('hello');
  await expect(b.locator('#chatStatus')).toHaveText('typing…');
  await box.press('Enter');
  await expect(bubble(b, 'hello')).toBeVisible();
  await expect(b.locator('#chatStatus')).toHaveText('Encrypted');
  await nav(b, 'Chats').click();
  await box.pressSequentially('more');
  await expect(b.locator('#content .preview')).toHaveText('typing…');
});

test('appearance choice is remembered', async ({ browser, baseURL }) => {
  const a = await join(browser, baseURL, 'Night');
  await expect(a.locator('html')).toHaveAttribute('data-theme', 'light');
  await nav(a, 'Profile').click();
  await a.getByRole('radio', { name: 'Dark' }).check();
  await expect(a.locator('html')).toHaveAttribute('data-theme', 'dark');
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-theme', 'dark');
});
