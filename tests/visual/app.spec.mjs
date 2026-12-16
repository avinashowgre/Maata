// The installed-app bundle: a separate origin talking to the server, with a stand-in for the native bridge.
import { test, expect } from '@playwright/test';
const APP = 'http://127.0.0.1:4184';
async function join(browser, url, name, native) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' }), p = await c.newPage();
  p.problems = [];
  p.on('pageerror', e => p.problems.push(e.message));
  p.on('console', m => m.type() === 'error' && p.problems.push(m.text()));
  if (native) await p.addInitScript(() => {
    window.handlers = {}; window.minimized = 0;
    window.Capacitor = { isNativePlatform: () => true, Plugins: { App: { addListener: (n, f) => { window.handlers[n] = f; }, minimizeApp: () => { window.minimized++; } } } };
  });
  await p.goto(url);
  p.name = name + '_' + Date.now().toString(36);
  await p.getByRole('textbox', { name: 'Username' }).fill(p.name);
  for (const x of await p.getByRole('checkbox').all()) await x.check();
  await p.getByRole('button', { name: 'Get started' }).click();
  await expect(p.locator('#network')).toHaveText('Online');
  return p;
}
test('installed app chats with a web user and handles the Android back button', async ({ browser, baseURL }) => {
  const app = await join(browser, APP, 'App', true), web = await join(browser, baseURL + '/#join', 'Web');
  await app.locator('.person', { hasText: web.name }).getByRole('button', { name: 'Say hello' }).tap();
  await web.locator('#nav [data-id=Requests]').tap();
  await web.getByRole('button', { name: 'Accept' }).tap();
  await app.locator('.person', { hasText: web.name }).getByRole('button', { name: 'Open chat' }).tap();
  await app.getByRole('textbox', { name: 'Message' }).fill('hello from the app');
  await app.getByRole('button', { name: 'Send' }).tap();
  await expect(web.locator('.bubble', { hasText: 'hello from the app' })).toBeVisible();
  const back = () => app.evaluate(() => window.handlers.backButton());
  await app.getByRole('button', { name: 'Chat options' }).tap();
  await back();
  await expect(app.locator('#chatMenu')).toBeHidden();
  await app.getByRole('button', { name: 'Chat options' }).tap();
  await app.getByRole('button', { name: 'Report', exact: true }).tap();
  await back();
  await expect(app.getByRole('dialog')).toHaveCount(0);
  await expect(app.locator('#thread')).toBeVisible();
  await back();
  await expect(app.getByRole('heading', { name: 'Chats' })).toBeVisible();
  await back();
  await expect(app.getByRole('heading', { name: /Say hello/ })).toBeVisible();
  expect(await app.evaluate(() => window.minimized)).toBe(0);
  await back();
  expect(await app.evaluate(() => window.minimized)).toBe(1);
  expect(app.problems).toEqual([]);
});
