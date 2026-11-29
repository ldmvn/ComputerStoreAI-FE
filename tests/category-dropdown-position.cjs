const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const base = process.env.TEST_URL || 'http://localhost:3000';
const banner = { id: 1, position: 'MAIN_HERO', group: 'MAIN', name: 'Test banner', mediaType: 'IMAGE', mediaUrl: '/test-banner.svg', targetUrl: null, sortOrder: 0, isActive: true, autoplayInterval: 4500, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' };

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.route('**/api/categories/menu', route => route.fulfill({ json: { categories: [{ id: 1, name: 'Laptop', slug: 'laptop', icon: 'Laptop', children: [] }] } }));
    await page.route('**/api/banners/home', route => route.fulfill({ json: { mainHero: [banner], sideSlides: {} } }));
    await page.route('**/api/product-sections/home', route => route.fulfill({ json: { sections: [] } }));
    await page.route('**/test-banner.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="700"><rect width="1600" height="700" fill="#e2e8f0"/></svg>' }));

    for (const width of [1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 1000 });
      const trigger = page.locator('header button.ui-header-action[aria-label="Danh mục"]');
      const menu = page.getByRole('menu', { name: 'Danh mục sản phẩm' });

      // Home, hero category list on screen: the button highlights it, no second list opens.
      await page.goto(base);
      await page.locator('[data-banner-position="MAIN_HERO"]').first().waitFor();
      await trigger.click();
      await page.waitForTimeout(250);
      assert.equal(await menu.count(), 0, `${width}px: home must not render a second category list`);

      // Any other page: the button opens its own dropdown just below the Header.
      await page.goto(base + '/about', { waitUntil: 'networkidle' });
      await trigger.hover();
      await menu.waitFor();
      await page.waitForTimeout(250);
      const [headerBox, triggerBox, menuBox] = await Promise.all([
        page.locator('header.site-header').boundingBox(), trigger.boundingBox(), menu.boundingBox(),
      ]);
      const gap = menuBox.y - (headerBox.y + headerBox.height);
      assert.ok(gap >= 0 && gap <= 13, `${width}px: menu should start just below Header (gap ${gap}px)`);
      await page.mouse.move(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2);
      await page.mouse.move(menuBox.x + 20, menuBox.y + 20, { steps: 10 });
      assert.ok(await menu.isVisible(), `${width}px: menu stays open while pointer moves from trigger to dropdown`);
      console.log(`PASS ${width}px: home reuses the hero list; elsewhere the dropdown sits ${Math.round(gap)}px below Header`);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
