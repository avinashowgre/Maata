import {test,expect} from '@playwright/test';
import {mockSession} from './fixtures.mjs';
async function snap(page,name){
  await page.evaluate(()=>document.fonts.ready);
  await page.mouse.move(0,0);
  await expect(page).toHaveScreenshot(name+'.png',{fullPage:true});
}
const nav=(page,name)=>page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:false});
const card=(page,name)=>page.locator('.person').filter({hasText:name});
test('homepage',async({page})=>{
  await mockSession(page,'home');await expect(page.getByRole('heading',{name:'Nobody can message you until you say yes.'})).toBeVisible();await snap(page,'00-home');
});
test('welcome and age declaration',async({page})=>{
  await mockSession(page,'welcome');await expect(page.getByRole('heading',{name:'Every connection begins with hello.'})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'I confirm I am 18 or older.'})).toBeVisible();await snap(page,'01-welcome-age');
});
test('discover and request sent',async({page})=>{
  await mockSession(page);await expect(page.getByText('4 people online')).toBeVisible();
  const hello=card(page,'Moonlight').getByRole('button',{name:'Say hello'});
  await expect(hello).toHaveCSS('background-color','rgb(224, 242, 254)');
  await expect(hello).toHaveCSS('color','rgb(3, 105, 161)');
  await expect(page.locator('body')).toBeVisible();await expect(page.locator(':root')).toHaveCSS('background-color','rgb(240, 249, 255)');
  await expect(page.locator('.brand-mark')).toHaveCSS('background-image',/linear-gradient/);
  await expect(card(page,'Moonlight')).toHaveCSS('background-color','rgb(255, 255, 255)');
  await snap(page,'02-discover');await hello.click();await expect(card(page,'Moonlight').getByText('Request sent')).toBeVisible();await snap(page,'03-request-sent');
});
test('incoming and sent requests',async({page})=>{
  await mockSession(page,'requests');await expect(nav(page,'Requests')).toBeVisible();await nav(page,'Requests').click();await expect(card(page,'OceanSoul').getByRole('button',{name:'Accept'})).toBeVisible();await expect(card(page,'BlueSky').getByRole('button',{name:'Cancel'})).toBeVisible();await snap(page,'04-requests');
});
test('chat list, conversation and report dialog',async({page})=>{
  await mockSession(page,'chat');await expect(nav(page,'Chats')).toBeVisible();await nav(page,'Chats').click();await expect(card(page,'Moonlight').getByText('Pretty good! Just relaxing.')).toBeVisible();await snap(page,'05-chat-list');
  await card(page,'Moonlight').getByRole('button',{name:'Open'}).click();await expect(page.locator('.bubble.mine')).toContainText('Pretty good!');await snap(page,'06-conversation');
  await page.getByRole('button',{name:'Chat options'}).click();await page.getByRole('button',{name:'Report',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.getByRole('checkbox',{name:'Hey! How is your day going? 😊'}).check();await snap(page,'07-report');
});
test('profile and storage',async({page})=>{
  await mockSession(page);await expect(nav(page,'Profile')).toBeVisible();await nav(page,'Profile').click();await expect(page.getByRole('heading',{name:'Your profile'})).toBeVisible();await snap(page,'08-profile');
});
test('empty discovery',async({page})=>{await mockSession(page,'empty');await expect(page.getByText('No one available yet.',{exact:false})).toBeVisible();await snap(page,'09-empty');});
test('account restricted',async({page})=>{await mockSession(page,'suspended');await expect(page.getByText('Account restricted.',{exact:false})).toBeVisible();await snap(page,'10-restricted');});
test('moderation review',async({page})=>{await mockSession(page,'admin');await page.locator('#token').fill('synthetic-admin');await page.getByRole('button',{name:'Load reports'}).click();await expect(page.getByText('Synthetic reported text')).toBeVisible();await page.locator('#token').fill('');await snap(page,'11-moderation');});
