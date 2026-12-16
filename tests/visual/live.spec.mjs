import {test,expect} from '@playwright/test';
// Actual server, two fresh browser contexts, no API fixtures. Synthetic data only.
test('consent, messaging and local-only delete',async({browser,baseURL})=>{
 test.setTimeout(120_000);
 const a=await browser.newContext({baseURL,serviceWorkers:'block'}),b=await browser.newContext({baseURL,serviceWorkers:'block'});
 try {
 const pa=await a.newPage(),pb=await b.newPage();
 const suffix=Date.now().toString(36),an='Alice_'+suffix,bn='Bob_'+suffix;
 async function join(p,name){await p.goto('/#join');await p.getByRole('textbox',{name:'Username'}).fill(name);await p.getByRole('checkbox',{name:'I confirm I am 18 or older.'}).check();await p.getByRole('checkbox',{name:/I agree to the private test rules/}).check();await p.getByRole('button',{name:'Get started'}).click();await expect(p.getByRole('heading',{name:/Say hello/})).toBeVisible();}
 await join(pa,an);await join(pb,bn);
 const card=(p,n)=>p.locator('.person').filter({hasText:n});
 const nav=(p,n)=>p.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:n,exact:false});
 await expect(card(pa,bn)).toBeVisible({timeout:30000});await card(pa,bn).getByRole('button',{name:'Say hello'}).click();
 await nav(pb,'Requests').click();await expect(card(pb,an).getByRole('button',{name:'Accept'})).toBeVisible({timeout:30000});await card(pb,an).getByRole('button',{name:'Accept'}).click();
 await nav(pa,'Chats').click();await expect(card(pa,bn).getByRole('button',{name:'Open'})).toBeVisible({timeout:30000});await card(pa,bn).getByRole('button',{name:'Open'}).click();
 await pa.getByRole('textbox',{name:'Message'}).fill('Synthetic test message');await pa.getByRole('button',{name:'Send',exact:true}).click();
 await expect(pb.locator('.bubble').filter({hasText:'Synthetic test message'})).toBeVisible({timeout:30000});
 await pa.locator('.bubble').filter({hasText:'Synthetic test message'}).click();
 await pa.locator('.bubble').filter({hasText:'Synthetic test message'}).getByRole('button',{name:'Delete for me'}).click();
 await expect(pa.locator('.bubble').filter({hasText:'Synthetic test message'})).toHaveCount(0);await expect(pb.locator('.bubble').filter({hasText:'Synthetic test message'})).toBeVisible();
 await pb.reload();await nav(pb,'Chats').click();await card(pb,an).getByRole('button',{name:'Open'}).click();await expect(pb.locator('.bubble').filter({hasText:'Synthetic test message'})).toBeVisible();
 }finally{await a.close();await b.close();}
});
