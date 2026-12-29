import { chromium } from '@playwright/test';
const base = process.env.BASE || 'http://localhost:5173';
const out = process.env.OUT || '/home/user/shots';
const w = Number(process.env.W || 1440), h = Number(process.env.H || 900);
const tag = process.env.TAG || 'd';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.goto(base + '/#/overview');
await page.waitForSelector('.page');
await page.screenshot({ path: `${out}/${tag}-00-empty.png` });
await page.click('[data-testid=load-sample]');
await page.click('[data-confirm]');
await page.waitForTimeout(600);
if (process.env.THEME === 'light') {
  await page.goto(base + '/#/settings');
  await page.getByRole('radio', { name: 'Light' }).click();
  await page.waitForTimeout(300);
}
for (const s of ['overview','tasks','projects','notes','goals','focus','insights','settings']) {
  await page.goto(base + '/#/' + s);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${tag}-${s}.png`, fullPage: process.env.FULL === '1' });
}
console.log('ERRORS:', JSON.stringify(errors, null, 1));
await browser.close();
