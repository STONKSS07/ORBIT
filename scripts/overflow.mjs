import { chromium } from '@playwright/test';
const b = await chromium.launch();
for (const w of [360, 390, 768, 1024]) {
  const p = await (await b.newContext({ viewport: { width: w, height: 800 } })).newPage();
  await p.goto('http://localhost:5173/#/overview'); await p.waitForSelector('.page');
  await p.click('[data-testid=load-sample]'); await p.click('[data-confirm]'); await p.waitForTimeout(400);
  const res = [];
  for (const s of ['overview','tasks','projects','notes','goals','focus','insights','settings']) {
    await p.goto('http://localhost:5173/#/' + s); await p.waitForTimeout(500);
    const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (o > 0) {
      const culprits = await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0,5).map(e => e.className.toString().slice(0,60)));
      res.push(`${s}:+${o}px ${JSON.stringify(culprits)}`);
    }
  }
  console.log(w, res.length ? res : 'no horizontal overflow');
}
await b.close();
