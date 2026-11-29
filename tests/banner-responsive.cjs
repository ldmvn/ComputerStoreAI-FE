// Bố cục banner trang chủ: banner chính, 2 banner phải (từ 1280px), tối đa 4 banner dưới (từ 768px).
// Dữ liệu banner được giả lập nên không đụng tới cơ sở dữ liệu.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('../../ComputerStoreAI-BE/node_modules/sharp');

const RIGHT = ['SIDE_RIGHT_TOP', 'SIDE_RIGHT_BOTTOM'];
const BOTTOM = ['BOTTOM_LEFT', 'SIDE_RIGHT_MIDDLE', 'BOTTOM_RIGHT', 'BOTTOM_4'];
const KEY = { SIDE_RIGHT_TOP: 'sideRightTop', SIDE_RIGHT_BOTTOM: 'sideRightBottom', BOTTOM_LEFT: 'bottomLeft', SIDE_RIGHT_MIDDLE: 'sideRightMiddle', BOTTOM_RIGHT: 'bottomRight', BOTTOM_4: 'bottom4' };

// Những ô phải nhìn thấy ở một bề rộng, theo các ô đang có banner.
function expectedSlots(width, filled) {
  const bottom = BOTTOM.filter(position => filled.includes(position));
  return ['MAIN_HERO',
    ...(width >= 1280 ? RIGHT.filter(position => filled.includes(position)) : []),
    // Tablet chỉ ẩn banner dưới giữa khi hàng dưới có đúng 3 banner.
    ...(width >= 768 ? bottom.filter(position => !(width < 1280 && bottom.length === 3 && position === 'SIDE_RIGHT_MIDDLE')) : []),
  ].sort();
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const base = process.env.TEST_URL || 'http://localhost:3000';
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'banner-responsive-'));
  const errors = [];
  try {
    const png = await sharp({ create: { width: 800, height: 350, channels: 3, background: '#fb923c' } }).png().toBuffer();
    const fixture = (id, position) => ({ id, position, name: position + id, group: position === 'MAIN_HERO' ? 'MAIN' : 'SIDE', mediaType: 'IMAGE', mediaUrl: `/media/banners/${RIGHT.includes(position) ? 'right' : position === 'MAIN_HERO' ? 'main' : 'bottom'}-responsive.png`, targetUrl: '/customer/products', altText: position, sortOrder: id, autoplayInterval: 1000, isActive: true, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' });
    const data = { mainHero: [fixture(1, 'MAIN_HERO'), fixture(2, 'MAIN_HERO')], ...Object.fromEntries([...RIGHT, ...BOTTOM].map((position, i) => [KEY[position], fixture(3 + i, position)])) };

    async function isolate(context) {
      await context.route('**/product-sections/home', route => route.fulfill({ json: { sections: [] } }));
    }
    const visibleSlots = page => page.locator('[data-banner-position]').evaluateAll(items => items.filter(el => el.getClientRects().length).map(el => el.dataset.bannerPosition).sort());
    const noOverflow = async (page, label) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: no horizontal overflow`);
    async function boxes(page) {
      const result = {};
      for (const position of ['MAIN_HERO', ...RIGHT, ...BOTTOM]) {
        const slot = page.locator(`[data-banner-position="${position}"]`);
        result[position] = await slot.count() ? await slot.boundingBox() : null;
      }
      return result;
    }
    async function checkGeometry(page, width, filled) {
      const b = await boxes(page);
      const label = `${width}px`;
      await noOverflow(page, label);
      for (const box of Object.values(b).filter(Boolean)) assert.ok(box.width > 100 && box.height > 35 && box.x >= 0 && box.x + box.width <= width + 1, `${label}: slot inside the viewport`);
      const hero = b.MAIN_HERO;
      if (width < 768) assert.ok(Math.abs(hero.width / hero.height - 2) < 0.02, `${label}: 2:1 hero (${hero.width / hero.height})`);
      else if (width < 1280) assert.ok(Math.abs(hero.height - Math.min(hero.width * 7 / 16, width >= 1024 ? 440 : Infinity)) < 1.5, `${label}: 16:7 hero, capped at 440px (${hero.height})`);
      else assert.ok(hero.height >= 479, `${label}: hero fills the top row (${hero.height})`);
      const shown = expectedSlots(width, filled);
      const bottom = BOTTOM.filter(position => shown.includes(position)).map(position => b[position]);
      for (const box of bottom) assert.ok(box.y >= hero.y + hero.height, `${label}: bottom banners sit below the hero`);
      const columns = width >= 1280 ? bottom.length : Math.min(bottom.length, 2);
      for (let row = 0; row < bottom.length; row += Math.max(columns, 1)) {
        const items = bottom.slice(row, row + columns);
        for (const box of items) assert.ok(Math.abs(box.y - items[0].y) < 1 && Math.abs(box.width - items[0].width) < 1.5, `${label}: equal bottom columns`);
      }
      const right = RIGHT.filter(position => shown.includes(position)).map(position => b[position]);
      if (right.length) {
        for (const box of right) assert.ok(box.x >= hero.x + hero.width && Math.abs(box.height - right[0].height) < 1.5, `${label}: right column`);
        assert.ok(Math.abs(right[0].y - hero.y) < 1, `${label}: right column starts at the hero top`);
        // Cột phải luôn chia 2 hàng: có đủ 2 banner thì cao bằng banner chính, có 1 banner thì chiếm hàng trên.
        if (right.length === 2) assert.ok(Math.abs(right[1].y + right[1].height - hero.y - hero.height) < 1.5, `${label}: two right banners span the hero height`);
        else assert.ok(right[0].height < hero.height / 2, `${label}: a single right banner keeps half height`);
      }
      return b;
    }

    const context = await browser.newContext();
    await isolate(context);
    let payload = data, hold = false, release;
    await context.route('**/banners/home', async route => { if (hold) await new Promise(resolve => { release = resolve; }); await route.fulfill({ json: payload }); });
    const requests = { right: 0, bottom: 0 };
    await context.route('**/media/banners/*-responsive.png', route => {
      const kind = /(right|bottom)-responsive/.exec(route.request().url())?.[1];
      if (kind) requests[kind]++;
      return route.fulfill({ contentType: 'image/png', body: png });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const all = [...RIGHT, ...BOTTOM];

    for (const width of [320, 375, 430, 767, 768, 1023, 1024, 1279, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      requests.right = requests.bottom = 0;
      hold = true; release = undefined; payload = data;
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-banner-position] .skeleton-shimmer:visible').first().waitFor();
      assert.deepEqual(await visibleSlots(page), expectedSlots(width, all), `${width}px: loading slots`);
      const loading = await checkGeometry(page, width, all);
      while (!release) await page.waitForTimeout(20);
      hold = false; release();
      await page.locator('section[aria-label="Banner khuyến mãi"][aria-busy="false"]').waitFor();
      await page.locator('[data-banner-position="MAIN_HERO"] img.opacity-100:not([aria-hidden])').waitFor();
      await page.waitForTimeout(300);
      const loaded = await checkGeometry(page, width, all);
      for (const position of expectedSlots(width, all)) assert.ok(Math.abs(loaded[position].height - loading[position].height) < 1.5 && Math.abs(loaded[position].y - loading[position].y) < 1.5, `${width}px: media does not move ${position} (${JSON.stringify(loading[position])} -> ${JSON.stringify(loaded[position])})`);
      if (width < 1280) assert.equal(requests.right, 0, `${width}px: hidden right column loads no media`);
      if (width < 768) assert.equal(requests.bottom, 0, `${width}px: hidden bottom row loads no media`);
      console.log(`PASS ${width}px: visible slots, ratios, loading stability, no hidden media requests`);
    }
    await page.setViewportSize({ width: 375, height: 900 });
    await page.screenshot({ path: path.join(directory, 'mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: path.join(directory, 'desktop.png'), fullPage: true });

    // Không có banner chính thì ẩn cả khu vực banner.
    for (const width of [375, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      payload = { ...data, mainHero: [] };
      await page.goto(base + '/');
      await page.locator('section[aria-label="Banner khuyến mãi"]').waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-banner-position]').count(), 0);
    }
    console.log('PASS: missing hero hides the whole banner area');

    // Mọi tổ hợp có/không của 6 ô phụ.
    for (const width of [375, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      payload = { ...data, mainHero: [data.mainHero[0]] };
      await page.goto(base + '/');
      await page.locator('section[aria-label="Banner khuyến mãi"][aria-busy="false"]').waitFor();
      for (let mask = 0; mask < 64; mask++) {
        payload = { ...data, mainHero: [data.mainHero[0]] };
        const filled = all.filter((_, bit) => mask & (1 << bit));
        for (const position of all) if (!filled.includes(position)) payload[KEY[position]] = null;
        const response = page.waitForResponse('**/banners/home');
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await response;
        const expected = expectedSlots(width, filled);
        await page.waitForFunction(list => JSON.stringify([...document.querySelectorAll('[data-banner-position]')].filter(el => el.getClientRects().length).map(el => el.dataset.bannerPosition).sort()) === JSON.stringify(list), expected, { timeout: 5000 })
          .catch(async () => assert.deepEqual(await visibleSlots(page), expected, `${width}px mask ${mask}`));
        await checkGeometry(page, width, filled);
        assert.equal(await page.getByRole('button', { name: /^Banner chính:/ }).count(), 0, 'Single hero has no carousel controls');
      }
      console.log(`PASS ${width}px: all 64 optional-slot combinations`);
    }
    await context.close();

    // Ô phụ có 2 banner thì tự chuyển.
    const slidesContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await isolate(slidesContext);
    const sideSlides = Object.fromEntries(all.map((position, i) => [position, [fixture(20 + i * 2, position), fixture(21 + i * 2, position)]]));
    await slidesContext.route('**/banners/home', route => route.fulfill({ json: { ...data, sideSlides } }));
    await slidesContext.route('**/media/banners/*.png', route => route.fulfill({ contentType: 'image/png', body: png }));
    const slidesPage = await slidesContext.newPage();
    slidesPage.on('pageerror', error => errors.push(error.message));
    await slidesPage.goto(base + '/');
    for (const position of RIGHT) {
      const slide = slidesPage.locator(`[data-banner-position="${position}"] [aria-roledescription="slide"]`);
      const before = await slide.getAttribute('aria-label');
      assert.ok(before.includes('/ 2:'));
      await slidesPage.waitForFunction(({ position, previous }) => document.querySelector(`[data-banner-position="${position}"] [aria-roledescription="slide"]`).getAttribute('aria-label') !== previous, { position, previous: before }, { timeout: 4000 });
    }
    for (const position of BOTTOM) {
      const dots = slidesPage.locator(`[data-banner-position="${position}"] [role="tablist"] button`);
      assert.equal(await dots.count(), 2, `${position}: two dots`);
      const before = await slidesPage.locator(`[data-banner-position="${position}"] [aria-current="true"]`).getAttribute('aria-label');
      await slidesPage.waitForFunction(({ position, previous }) => document.querySelector(`[data-banner-position="${position}"] [aria-current="true"]`).getAttribute('aria-label') !== previous, { position, previous: before }, { timeout: 4000 });
    }
    await slidesContext.close();
    console.log('PASS: right and bottom slots with two banners advance automatically');

    // Cảm ứng thật của Chromium.
    const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await isolate(touchContext);
    await touchContext.route('**/banners/home', route => route.fulfill({ json: { ...data, mainHero: data.mainHero.map(banner => ({ ...banner, autoplayInterval: 10000 })) } }));
    await touchContext.route('**/media/banners/*-responsive.png', route => route.fulfill({ contentType: 'image/png', body: png }));
    const touchPage = await touchContext.newPage();
    touchPage.on('pageerror', error => errors.push(error.message));
    await touchPage.goto(base + '/');
    const cdp = await touchContext.newCDPSession(touchPage);
    const dispatch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const slider = touchPage.getByRole('region', { name: 'Banner chính', exact: true });
    await touchPage.getByRole('button', { name: 'Banner chính: chọn banner 1', exact: true }).click();
    const box = await slider.boundingBox();
    const current = () => slider.locator('[aria-roledescription="slide"]').getAttribute('aria-label');
    const original = await current();
    const y = box.y + box.height / 2;
    assert.equal(await touchPage.getByRole('button', { name: 'Banner chính: banner tiếp theo' }).isVisible(), false);
    await dispatch('touchStart', box.x + box.width * 0.8, y);
    await dispatch('touchMove', box.x + box.width * 0.5, y);
    await dispatch('touchMove', box.x + box.width * 0.2, y);
    await dispatch('touchEnd');
    await touchPage.waitForTimeout(150);
    assert.notEqual(await current(), original, 'Swipe left advances');
    assert.equal(new URL(touchPage.url()).pathname, '/', 'Swipe does not follow the banner link');
    await dispatch('touchStart', box.x + box.width * 0.2, y);
    await dispatch('touchMove', box.x + box.width * 0.8, y);
    await dispatch('touchEnd');
    await touchPage.waitForTimeout(150);
    assert.equal(await current(), original, 'Swipe right goes back');
    await touchPage.waitForTimeout(800);
    // Chromium emits no click for the first tap after a synthetic swipe: spend it on an empty spot.
    await touchPage.touchscreen.tap(5, 5);
    await touchPage.waitForTimeout(500);
    const tap = await slider.boundingBox();
    await touchPage.touchscreen.tap(tap.x + tap.width / 2, tap.y + tap.height / 2);
    await touchPage.waitForURL('**/customer/products');
    await touchContext.close();
    console.log('PASS touch: swipe both ways, hidden arrows, a tap still follows the banner link');

    assert.deepEqual(errors, []);
    console.log('Screenshots:', directory);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
