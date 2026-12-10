import {test,expect} from '@playwright/test';
test('static content works without JavaScript',async({browser})=>{const context=await browser.newContext({javaScriptEnabled:false});try{const page=await context.newPage();await page.goto('/');await expect(page.getByRole('heading',{level:1})).toContainText('技術イベント');await expect(page.locator('#member-count')).toHaveText('221');await expect(page.locator('#visual')).toHaveAttribute('data-renderer','static');}finally{await context.close();}});
test('reduced motion avoids worker and displays cached count',async({page})=>{await page.emulateMedia({reducedMotion:'reduce'});await page.route('**/api/members',route=>route.fulfill({json:{count:172,updatedAt:'2026-12-09T10:00:00Z',stale:true}}));await page.goto('/');await expect(page.locator('#member-count')).toHaveText('172');await expect(page.locator('#visual')).toHaveAttribute('data-renderer','static');await expect(page.locator('#count-label')).toContainText('最終取得');});
test('API failure keeps dated snapshot on mobile',async({page})=>{await page.setViewportSize({width:375,height:812});await page.emulateMedia({reducedMotion:'reduce'});await page.route('**/api/members',route=>route.fulfill({status:503,body:'unavailable'}));await page.goto('/');await expect(page.locator('#member-count')).toHaveText('221');await expect(page.locator('#count-label')).toContainText('2026.12.10');expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);});
test('failed worker retains usable static page',async({page})=>{await page.route('**/graphics-worker.mjs',route=>route.abort());const failed=page.waitForEvent('requestfailed',{predicate:r=>r.url().endsWith('/graphics-worker.mjs')});await page.goto('/');await failed;await expect(page.getByRole('heading',{level:1})).toBeVisible();await expect(page.locator('#visual')).toHaveAttribute('data-renderer','static');});
test('configured invitation points to Discord',async({page})=>{await page.goto('/');await expect(page.getByRole('link',{name:'Discordに参加する'}).first()).toHaveAttribute('href','https://discord.gg/test-invite');});
test('GPU worker initializes (explicit opt-in)',async({page})=>{test.skip(process.env.GPU_TEST!=='1','requires GPU-enabled browser');await page.goto('/');await expect(page.locator('#visual')).toHaveAttribute('data-renderer','webgpu',{timeout:15000});});

test('renderer starts on a fresh canvas after reduced-motion is toggled',async({page})=>{
 await page.addInitScript(()=>{
  let starts=0;
  Object.defineProperty(window,'__workerStarts',{get:()=>starts});
  class FakeWorker {
   onmessage:any;onerror:any;onmessageerror:any;active=true;
   constructor(){starts++;}
   postMessage(data:any){if(data.type==='init')setTimeout(()=>{if(this.active)this.onmessage?.({data:{type:'ready'}});},20);}
   terminate(){this.active=false;}
  }
  Object.defineProperty(window,'Worker',{value:FakeWorker,configurable:true});
 });
 await page.goto('/');await expect(page.locator('#visual')).toHaveAttribute('data-renderer','webgpu');
 await page.emulateMedia({reducedMotion:'reduce'});await expect(page.locator('#visual')).toHaveAttribute('data-renderer','static');
 await page.emulateMedia({reducedMotion:'no-preference'});await expect(page.locator('#visual')).toHaveAttribute('data-renderer','webgpu');
 expect(await page.evaluate(()=>(window as any).__workerStarts)).toBe(2);
});

test('shared events preview renders compact cards and safe detail links',async({page})=>{
 test.skip(process.env.PUBLIC_CATALOG_ENABLED!=='true','catalog build flag required');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.route('**/api/events/summary',route=>route.fulfill({json:{latest:[{slug:'event-12345678-1234-1234-1234-123456789abc',name:'Go勉強会',start:'2027-01-20T10:00+09:00',category:'meetup',location:'大阪',support:'yes'},{slug:'https://evil.example/',name:'invalid event'}]}}));
 await page.goto('/');
 await expect(page.locator('#latest-events .event-row')).toHaveCount(1);
 await expect(page.getByRole('link',{name:/Go勉強会/})).toHaveAttribute('href','/events/event-12345678-1234-1234-1234-123456789abc/');
 await expect(page.getByRole('link',{name:/Go勉強会/})).toContainText('学生支援あり');
 await expect(page.locator('#latest-events')).not.toContainText('invalid event');
 await expect(page.locator('#event-query')).toBeVisible();
});
test('shared events empty and failed states remain explicit',async({page})=>{
 test.skip(process.env.PUBLIC_CATALOG_ENABLED!=='true','catalog build flag required');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.route('**/api/events/summary',route=>route.fulfill({json:{latest:[]}}));
 await page.goto('/');await expect(page.locator('#latest-status')).toContainText('公開済みの共有イベントはまだありません');
 await page.unroute('**/api/events/summary');
 await page.route('**/api/events/summary',route=>route.fulfill({status:503}));
 await page.reload();await expect(page.locator('#latest-status')).toContainText('イベントを取得できませんでした');
});
