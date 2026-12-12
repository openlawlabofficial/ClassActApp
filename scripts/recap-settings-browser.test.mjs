import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5173');
  await page.getByRole('link', { name: 'Settings' }).click();
  const input = page.locator('#courtlistener-api-token');
  const status = page.locator('#courtlistener-token-status');
  assert.equal(await input.getAttribute('type'), 'password');
  assert.equal(await page.getByRole('link', { name: 'Create an account' }).getAttribute('href'), 'https://www.courtlistener.com/register/');
  await input.fill('Token invalid');
  await page.getByRole('button', { name: 'Save token', exact: true }).click();
  assert.match(await status.innerText(), /Paste only/);
  await input.fill('  browser-test-token  ');
  await page.getByRole('button', { name: 'Save token', exact: true }).click();
  assert.match(await status.innerText(), /Token saved/);
  assert.equal(await input.inputValue(), '');
  await page.reload();
  await page.getByRole('link', { name: 'Settings' }).click();
  assert.match(await status.innerText(), /Token saved/);
  const headers = [];
  await page.route('**/api/recap/search?**', async route => {
    headers.push(route.request().headers()['x-classact-courtlistener-token']);
    assert.ok(!route.request().url().includes('browser-test-token'));
    await route.fulfill({ json: { results: [] } });
  });
  const search = () => page.evaluate(async () => {
    const { searchRecap } = await import('/lib/recap-client.js');
    return searchRecap('settings-test');
  });
  await search();
  await page.locator('#courtlistener-token-remove').click();
  assert.match(await status.innerText(), /No personal token/);
  await search();
  assert.deepEqual(headers, ['browser-test-token', undefined]);
  // Failed save must preserve the previous token and report the failure.
  await page.evaluate(() => {
    window.originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
  });
  await input.fill('unsaved-token');
  await page.getByRole('button', { name: 'Save token', exact: true }).click();
  assert.match(await status.innerText(), /could not be saved/);
  await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
  await page.reload();
  await page.getByRole('link', { name: 'Settings' }).click();
  assert.match(await status.innerText(), /No personal token/);
  assert.deepEqual(errors, []);
  console.log('PASS: token settings save, reload, masking, removal, failed save, request headers and registration link');
} finally { await browser.close(); }
