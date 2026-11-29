const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const base = process.env.TEST_URL || 'http://localhost:3100';
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    for (const path of ['/', '/customer/products?category=laptop&search=pc', '/customer/cart', '/customer/checkout', '/customer/wishlist', '/customer/build-pc']) {
      const response = await page.goto(base + path);
      assert.equal(response.status(), 200, path);
      await page.locator('header').waitFor();
      assert.equal(await page.locator('header').count(), 1);
      assert.equal(await page.locator('footer').count(), 1);
    }
    // Account pages send a guest to the sign-in page.
    for (const path of ['/customer/profile', '/customer/profile/orders']) {
      await page.goto(base + path);
      await page.waitForURL('**/login**');
    }
    for (const [old, next] of [['/home', '/'], ['/build-pc', '/customer/build-pc'], ['/products?search=pc', '/customer/products?search=pc']]) {
      await page.goto(base + old);
      assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, next);
    }
    // These two land on guest-protected pages: check the permanent redirect itself.
    for (const [old, next] of [['/account', '/customer/profile'], ['/orders', '/customer/profile/orders'], ['/admin/payments', '/admin/orders']]) {
      const res = await page.request.get(base + old, { maxRedirects: 0 });
      assert.ok([307, 308].includes(res.status()), `${old} should redirect, got ${res.status()}`);
      assert.equal(new URL(res.headers().location, base).pathname, next);
    }
    assert.equal((await page.goto(base + '/customer/does-not-exist')).status(), 404);
    // A guest's session check answers 401 by design.
    assert.deepEqual(errors.filter(error => !error.includes('404 (Not Found)') && !error.includes('401 (Unauthorized)')), []);
    console.log('PASS: storefront routes, single shell, redirects, query preservation, expected 404, no hydration/console errors');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
