import { test, expect } from '@playwright/test';
let n = 0;
async function visitor(browser, baseURL, options = {}) {
  const c = await browser.newContext({ baseURL, serviceWorkers: 'block', extraHTTPHeaders: { 'X-Forwarded-For': `10.2.0.${n++}` }, ...options }), p = await c.newPage();
  await p.addInitScript(() => { window.copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.copied.push(t); } } }); Object.defineProperty(navigator, 'share', { value: undefined }); });
  await p.route('**/api/config', r => r.fulfill({ json: { inviteRequired: true } }));
  p.sent = [];
  p.on('request', r => p.sent.push(r.url()));
  return p;
}
const field = p => p.getByRole('textbox', { name: 'Invitation code or link' });
async function fillJoin(p, name) {
  p.name = `${name}_${Date.now().toString(36)}${n++}`;
  await p.getByRole('textbox', { name: 'Username' }).fill(p.name);
  for (const x of await p.getByRole('checkbox').all()) await x.check();
  await p.getByRole('button', { name: 'Get started' }).click();
  await expect(p.locator('#network')).toHaveText('Online');
}
test('create a link, open it, join; the code never appears in a web address sent to the server', async ({ browser, baseURL }) => {
  const ann = await visitor(browser, baseURL);
  await ann.goto('/');
  await ann.getByRole('link', { name: 'Join with an invitation' }).first().click();
  await field(ann).fill('any-code');
  await fillJoin(ann, 'Ann');
  await ann.locator('#nav [data-id=Profile]').click();
  await expect(ann.getByText('You can invite 3 more people')).toBeVisible();
  await ann.getByRole('button', { name: 'Create invite link' }).click();
  await expect(ann.locator('#toast')).toContainText('Link copied');
  const link = (await ann.evaluate(() => window.copied))[0];
  expect(link).toMatch(new RegExp(`^${baseURL}/#invite=[0-9a-f]{24}$`));
  const ben = await visitor(browser, baseURL);
  await ben.goto(link);
  await expect(field(ben)).toHaveValue(link.split('=')[1]);
  expect(ben.url()).toBe(baseURL + '/#join');
  await fillJoin(ben, 'Ben');
  expect(ben.sent.join()).not.toContain(link.split('=')[1]);
  await expect(ann.getByText('1 person has joined through you')).toBeVisible();
  await expect(ann.getByText('You can invite 2 more people')).toBeVisible();
  await ben.locator('#nav [data-id=Profile]').click();
  await expect(ben.getByText('You can invite people from')).toBeVisible();
  await expect(ben.getByRole('button', { name: 'Create invite link' })).toHaveCount(0);
  // Opening someone else's link while signed in changes nothing.
  await ben.goto(baseURL + '/#invite=abcabcabcabcabcabcabcabc');
  await expect(ben.locator('#toast')).toContainText('already have an account');
  // Cancel.
  await ann.getByRole('button', { name: 'Create invite link' }).click();
  await ann.getByRole('button', { name: 'Cancel', exact: true }).click();
  await ann.getByRole('button', { name: 'Cancel link' }).click();
  await expect(ann.getByText('Invite link', { exact: true })).toHaveCount(0);
});
test('a whole link can be pasted, and iPhone visitors are told about the Home Screen first', async ({ browser, baseURL }) => {
  const p = await visitor(browser, baseURL, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1' });
  await p.goto('/#invite=abcabcabcabcabcabcabcabc');
  await expect(p.getByText('Want Maata on your Home Screen?')).toBeVisible();
  await p.getByRole('button', { name: 'Copy my code' }).tap();
  expect(await p.evaluate(() => window.copied)).toEqual(['abcabcabcabcabcabcabcabc']);
  await field(p).fill('https://maata.example/#invite=0123456789abcdef01234567');
  let body;
  p.on('request', r => { if (r.url().endsWith('/api/register')) body = r.postDataJSON(); });
  await fillJoin(p, 'Phone');
  expect(body.invite).toBe('0123456789abcdef01234567');
});
test('homepage: visitors see it, can try the request, and can go back; members skip it', async ({ browser, baseURL }) => {
  const p = await visitor(browser, baseURL);
  await p.goto('/');
  await expect(p.getByRole('heading', { name: 'Nobody can message you until you say yes.' })).toBeVisible();
  await expect(p.getByText('No photos, videos, files or calls.')).toBeVisible();
  await p.getByRole('button', { name: 'Accept' }).click();
  await expect(p.getByText('You both said yes')).toBeVisible();
  await p.getByRole('button', { name: 'Try again' }).click();
  await p.getByRole('button', { name: 'Decline' }).click();
  await expect(p.getByText('can’t message you or ask again')).toBeVisible();
  expect(p.sent.some(u => u.endsWith('.wasm'))).toBe(false);
  await p.getByRole('link', { name: 'Join with an invitation' }).first().click();
  await expect(field(p)).toBeVisible();
  await p.goBack();
  await expect(p.getByRole('heading', { name: /until you say yes/ })).toBeVisible();
  await p.goForward();
  await p.getByRole('link', { name: 'What is Maata?' }).click();
  await expect(p.getByRole('heading', { name: /until you say yes/ })).toBeVisible();
  await p.goto('/#join');
  await field(p).fill('any-code');
  await fillJoin(p, 'Member');
  await p.goto('/');
  await expect(p.getByRole('heading', { name: /Say hello/ })).toBeVisible();
  await expect(p.locator('.home')).toHaveCount(0);
});
