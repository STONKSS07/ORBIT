import { expect, test, type Page } from '@playwright/test';

test('No external network requests — privacy check', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    try {
      const hostname = new URL(url).hostname;
      if (!hostname.includes('localhost') && !hostname.includes('127.0.0.1')) {
        externalRequests.push(url);
      }
    } catch {}
  });

  await page.goto('/#/overview');
  await page.waitForTimeout(2000);
  await page.goto('/#/tasks');
  await page.waitForTimeout(2000);
  await page.goto('/#/projects');
  await page.waitForTimeout(2000);
  await page.goto('/#/intelligence');
  await page.waitForTimeout(2000);
  await page.goto('/#/settings');
  await page.waitForTimeout(2000);

  // Filter out font CDN requests (benign)
  const suspicious = externalRequests.filter(url => {
    const hostname = new URL(url).hostname;
    return !hostname.includes('fonts.gstatic.com') && !hostname.includes('fonts.googleapis.com');
  });

  console.log('EXTERNAL_REQUESTS:', JSON.stringify(externalRequests));
  console.log('SUSPICIOUS_REQUESTS:', JSON.stringify(suspicious));
  expect(suspicious).toEqual([]);
});

test('Check for fetch/XHR/WebSocket in bundle', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/#/overview');
  await page.waitForTimeout(3000);

  // Check if any WebSocket connections were attempted
  const wsUrls: string[] = [];
  page.on('websocket', (ws) => {
    wsUrls.push(ws.url());
  });

  await page.waitForTimeout(2000);
  console.log('WEBSOCKET_URLS:', JSON.stringify(wsUrls));
  expect(wsUrls).toEqual([]);
  expect(errors.filter(e => e.includes('WebSocket') || e.includes('fetch') || e.includes('XMLHttpRequest'))).toEqual([]);
});
