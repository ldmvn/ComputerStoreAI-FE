const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const role of [null, 'USER', 'ADMIN']) {
      const context = await browser.newContext();
      if (role) {
        await context.addInitScript(() => sessionStorage.setItem('accessToken', 'test-token'));
        await context.route('**/auth/me', (route) => route.fulfill({ json: { user: { id: 1, fullName: 'Người dùng có tên rất dài để kiểm tra responsive', email: 'responsive@example.com', role } } }));
      }
      const page = await context.newPage();
      await page.goto(`${process.env.TEST_URL || 'http://localhost:3100'}/`);
      const header = page.locator('header');
      const account = header.getByRole('button', { name: role ? /^Tài khoản:/ : 'Đăng nhập', exact: !role });
      await account.waitFor();
      for (const width of [320, 360, 430, 640, 768, 1024, 1366, 1920]) {
        await page.setViewportSize({ width, height: 960 });
        {
          const actions = [header.locator('a[href="/customer/wishlist"]'), header.locator('a[href="/customer/cart"]')];
          assert.equal(await header.getByRole('link', { name: 'Dashboard', exact: true }).count(), role === 'ADMIN' ? 1 : 0);
          if (role === 'ADMIN') actions.push(header.getByRole('link', { name: 'Dashboard', exact: true }));
          actions.push(account);
          const logo = await header.locator('img').boundingBox();
          let previousRight = logo.x + logo.width;
          for (const action of actions) {
            assert.ok(await action.isVisible(), `${role} ${width}: ${action} is not visible`);
            const box = await action.boundingBox();
            assert.ok(box.x >= previousRight - 1 && box.x + box.width <= width, `${role} ${width}: action overlap/overflow`);
            assert.ok(Math.abs(box.y + box.height / 2 - logo.y - logo.height / 2) < 2, `${role} ${width}: single top row`);
            assert.ok(await action.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), 'Action is not obscured');
            previousRight = box.x + box.width;
          }
          const search = await header.locator('input[type="search"]').boundingBox();
          if (width < 768) {
            assert.ok(search.y >= logo.y + logo.height && search.width >= Math.min((await header.boundingBox()).width - 80, 560), `Wide second search row (${search.width}px at ${width}px)`);
          } else {
            assert.ok(Math.abs(search.y + search.height / 2 - logo.y - logo.height / 2) < 2, 'Desktop search stays on first row');
            assert.ok(search.width >= 100 && search.width <= 501, `Desktop search width ${search.width}`);
          }
          assert.ok(await header.evaluate((el) => el.scrollWidth <= el.clientWidth), 'No header horizontal overflow');
          if (role) {
            await account.click();
            const panel = await page.getByRole('navigation', { name: 'Menu tài khoản' }).locator('..').boundingBox();
            assert.ok(panel.x >= 0 && panel.x + panel.width <= width, 'Account dropdown fits');
            await page.keyboard.press('Escape');
          }
        }
      }
      console.log(`PASS ${role || 'guest'}: 320–1920px, visible actions, search rows, no overlap, dropdown bounds`);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
