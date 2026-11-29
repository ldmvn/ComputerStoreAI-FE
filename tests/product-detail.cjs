const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const backend = path.resolve(__dirname, '../../ComputerStoreAI-BE');
require(path.join(backend, 'node_modules/dotenv')).config({ path: path.join(backend, '.env') });
const base = process.env.TEST_URL || 'http://localhost:3000';

(async () => {
  const { prisma } = await import(pathToFileURL(path.join(backend, 'src/config/prisma.js')));
  const marker = `detail-ui-${randomUUID().slice(0, 8)}`;
  const artifacts = path.resolve(__dirname, '../../docs/product-detail-screenshots'); fs.mkdirSync(artifacts, { recursive: true });
  let browser, category, brand, product, empty, section;
  try {
    const source = await prisma.productImage.findMany({ take: 2, select: { imageUrl: true } });
    const firstImage = source[0]?.imageUrl || `/media/products/${marker}-first.svg`;
    const secondImage = source[1]?.imageUrl || `${firstImage}?second`;
    category = await prisma.category.create({ data: { name: 'Máy tính để bàn kiểm thử', slug: `legacy-${marker}-category` } });
    brand = await prisma.brand.create({ data: { name: 'Thương hiệu kiểm thử', slug: `legacy-${marker}-brand` } });
    product = await prisma.product.create({ data: { name: 'PC DUCMANH Ryzen 7 • 32GB DDR5 • RTX 5070', slug: `${marker}-pc`, sku: marker.toUpperCase(), category: 'outdated category', categoryId: category.id, brand: 'outdated brand', brandId: brand.id,
      price: 16000000, originalPrice: 20000000, stockQuantity: 3, shortDescription: 'Cấu hình cân bằng cho công việc và chơi game.', description: 'Mô tả lấy từ database.\n' + 'Nội dung chi tiết sản phẩm, dễ đọc trên mọi thiết bị. '.repeat(40) + '<script>window.productDescriptionExecuted=true</script><img src="/missing.png" onerror="window.productDescriptionExecuted=true">',
      images: { create: [{ imageUrl: secondImage, altText: 'Góc nhìn thứ hai', sortOrder: 0 }, { imageUrl: firstImage, altText: 'Ảnh sản phẩm chính', sortOrder: 5, isPrimary: true }, ...[3, 4, 5, 6, 7].map(index => ({ imageUrl: `${firstImage}?angle=${index}`, altText: `Góc nhìn ${index}`, sortOrder: index + 10 }))] },
      highlightSpecs: { create: [0, 1, 2, 3, 4, 5].map(i => ({ content: `Điểm nổi bật ${i + 1}`, sortOrder: i })) },
      specifications: { create: [{ name: 'Ghi chú nội bộ', value: 'Không hiển thị', sortOrder: 99, isHidden: true }, { name: 'Màu sắc', value: 'Đen', sortOrder: 0 }, { name: 'CPU', value: 'Ryzen 7 7800X3D', sortOrder: 1 }, { name: 'RAM', value: '32GB DDR5', sortOrder: 2 }, { name: 'GPU', value: 'RTX 5070', sortOrder: 3 }, { name: 'SSD', value: '1TB NVMe', sortOrder: 4 }, { name: 'Mainboard', value: 'B650', sortOrder: 5 }, { name: 'Nguồn', value: '850W', sortOrder: 6 }, { name: 'Kích thước', value: 'Giá trị thông số dài\nDòng thứ hai ' + 'x'.repeat(180), sortOrder: 7 }] },
    } });
    empty = await prisma.product.create({ data: { name: `${marker} Hết hàng`, slug: `${marker}-empty`, sku: `${marker}-EMPTY`, price: 1000000, stockQuantity: 0 } });
    section = await prisma.productSection.create({ data: { name: `${marker} Section`, slug: marker, items: { create: { productId: product.id } } } });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    // Only used when the workspace has no uploaded images.
    await context.route(`**/${marker}-first.svg*`, route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect x="100" y="40" width="200" height="320" rx="12" fill="#334155"/><circle cx="200" cy="140" r="55" fill="#fb923c"/><circle cx="200" cy="270" r="55" fill="#f97316"/></svg>' }));
    const page = await context.newPage(); const errors = [];
    page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000);
    await page.goto(`${base}/customer/products?search=${encodeURIComponent(product.name)}`);
    await page.getByRole('link', { name: `Xem chi tiết ${product.name}`, exact: true }).click();
    await page.waitForURL(`${base}/products/${product.slug}`);
    await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
    const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb', exact: true }); assert.ok((await breadcrumb.innerText()).includes(category.name)); assert.ok(!(await page.getByTestId('product-detail').innerText()).includes('legacy-'));
    const pricing = page.getByTestId('product-pricing');
    for (const text of ['16.000.000đ', '-20%', 'Tiết kiệm 4.000.000đ']) await pricing.getByText(text, { exact: true }).waitFor();
    assert.equal(await pricing.locator('del').innerText(), '20.000.000đ');
    const statistics = page.getByTestId('product-statistics');
    await statistics.getByRole('button', { name: 'Xem 0 đánh giá sản phẩm', exact: true }).waitFor();
    await statistics.getByText('Mã SP:', { exact: true }).waitFor();
    await statistics.getByText(product.sku, { exact: true }).waitFor();
    await statistics.getByText('0 Bình luận', { exact: true }).waitFor();
    await statistics.getByText('1 Lượt xem', { exact: true }).waitFor();
    assert.equal(await prisma.productView.count({ where: { productId: product.id } }), 1, 'First successful page visit persists exactly one view, including StrictMode');
    const mainImage = page.getByTestId('product-main-image').locator('img'); assert.equal(await mainImage.getAttribute('alt'), 'Ảnh sản phẩm chính');
    const primaryImageSrc = await mainImage.getAttribute('src');
    assert.equal(await mainImage.evaluate(el => getComputedStyle(el).objectFit), 'contain');
    await page.getByRole('tab', { name: 'Ảnh 2: Góc nhìn thứ hai', exact: true }).click(); assert.equal(await mainImage.getAttribute('alt'), 'Góc nhìn thứ hai');
    await page.getByRole('tab', { name: 'Ảnh 1: Ảnh sản phẩm chính', exact: true }).click();
    const highlights = page.getByRole('region', { name: 'Thông số nổi bật', exact: true });
    assert.equal(await highlights.locator('li').count(), 5, 'Five highlights before expanding');
    await highlights.getByRole('button', { name: 'Xem thêm', exact: true }).click();
    assert.equal(await highlights.locator('li').count(), 6);
    const table = page.locator('#product-specifications').getByRole('table');
    assert.deepEqual(await table.locator('th').allTextContents(), ['Màu sắc', 'CPU', 'RAM', 'GPU', 'SSD', 'Mainboard', 'Nguồn', 'Kích thước'], 'Specifications follow database sortOrder and omit hidden rows');
    assert.ok((await table.locator('td').last().innerText()).includes('Giá trị thông số dài\nDòng thứ hai'), 'Multiline specification retains line breaks');
    await page.getByRole('button', { name: 'Xem thêm mô tả', exact: true }).click(); await page.getByRole('button', { name: 'Thu gọn mô tả', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => Boolean(window.productDescriptionExecuted)), false, 'Scripts and event handlers in the description never run');
    assert.equal(await page.locator('#product-description-content').locator('script, [onerror]').count(), 0);
    await page.reload(); await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
    const detailNavigation = page.getByRole('navigation', { name: 'Nội dung chi tiết sản phẩm', exact: true });
    assert.equal(await detailNavigation.getByRole('link').count(), 3);
    const menuImage = detailNavigation.getByRole('link', { name: 'Hình ảnh sản phẩm', exact: true }).locator('img');
    assert.equal(await menuImage.getAttribute('src'), primaryImageSrc, 'Menu uses current product primary image');
    for (const [label, id] of [['Hình ảnh sản phẩm', 'product-gallery'], ['Đánh giá sản phẩm', 'product-reviews']]) {
      await detailNavigation.getByRole('link', { name: label, exact: true }).click();
      await page.waitForFunction(target => document.activeElement?.id === target, id);
    }
    await detailNavigation.getByRole('link', { name: 'Thông số kỹ thuật', exact: true }).click();
    const modal = page.getByRole('dialog'); await modal.waitFor();
    assert.ok((await modal.innerText()).includes('Ryzen 7 7800X3D'));
    assert.ok(!(await modal.innerText()).includes('Ghi chú nội bộ'), 'Hidden specification stays hidden in the modal');
    await page.keyboard.press('Escape'); await modal.waitFor({ state: 'detached' });
    assert.equal(page.url(), `${base}/products/${product.slug}`, 'Detail navigation never changes routes');
    assert.equal(await page.getByRole('region', { name: 'Ảnh sản phẩm', exact: true }).count(), 1, 'Only one product gallery');
    await page.screenshot({ path: path.join(artifacts, 'desktop.png'), fullPage: true });
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(300);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px no horizontal overflow`);
      const gallery = await page.getByRole('region', { name: 'Ảnh sản phẩm', exact: true }).boundingBox();
      const title = await page.getByRole('heading', { name: product.name, exact: true }).boundingBox();
      const description = await page.locator('#product-description').boundingBox();
      const specifications = await page.locator('#product-specifications').boundingBox();
      const priceBounds = await pricing.boundingBox();
      if (width >= 1024) {
        assert.ok(title.x >= gallery.x + gallery.width, `${width}px gallery and purchase column side by side`);
        assert.ok(specifications.x >= description.x + description.width, `${width}px specifications are in the right column`);
      } else {
        assert.ok(title.y > gallery.y + gallery.height, `${width}px gallery above product info`);
        assert.ok(description.y > priceBounds.y + priceBounds.height && specifications.y >= description.y + description.height, `${width}px single column: price, description, specifications`);
      }
      assert.ok(priceBounds.y > title.y + title.height, `${width}px price follows the title`);
      assert.equal(await detailNavigation.evaluate(element => element.scrollWidth > element.clientWidth), false, `${width}px menu has no horizontal overflow`);
      if (width === 390) await page.screenshot({ path: path.join(artifacts, 'mobile.png'), fullPage: true });
    }
    await prisma.productReview.createMany({ data: [
      { productId: product.id, rating: 4, content: 'Browser test published review', isPublished: true },
      { productId: product.id, rating: 5, content: 'Browser test published review', isPublished: true },
      { productId: product.id, rating: 1, content: 'Browser test unpublished review' },
    ] });
    await prisma.productComment.createMany({ data: [
      { productId: product.id, content: 'Browser test published comment', isPublished: true },
      { productId: product.id, content: 'Browser test published comment', isPublished: true },
      { productId: product.id, content: 'Browser test unpublished comment' },
    ] });
    const viewsBeforeReload = await prisma.productView.count({ where: { productId: product.id } });
    await page.reload(); await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
    await statistics.getByRole('button', { name: 'Xem 2 đánh giá, điểm 4.5 trên 5', exact: true }).waitFor();
    await statistics.getByText('2 Bình luận', { exact: true }).waitFor();
    await statistics.getByText(`${viewsBeforeReload + 1} Lượt xem`, { exact: true }).waitFor();
    assert.equal(await prisma.productView.count({ where: { productId: product.id } }), viewsBeforeReload + 1, 'Reload records one new page visit');
    await statistics.getByRole('button', { name: 'Xem 2 đánh giá, điểm 4.5 trên 5', exact: true }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'product-reviews');
    const detail = page.getByTestId('product-detail');
    await detail.getByRole('button', { name: 'Thêm vào giỏ hàng', exact: true }).first().click();
    await page.getByText('Đã thêm sản phẩm vào giỏ hàng', { exact: true }).first().waitFor();
    await detail.getByRole('button', { name: 'Mua ngay', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: 'Đóng cửa sổ đăng nhập' }).click();
    await page.goto(`${base}/customer/cart`);
    await page.getByRole('link', { name: product.name, exact: true }).first().waitFor();
    await page.goto(`${base}/products/${empty.slug}`); await page.getByRole('heading', { name: empty.name, exact: true }).waitFor(); await page.getByTestId('product-detail').getByText('Hết hàng', { exact: true }).first().waitFor();
    for (const name of ['Mua ngay', 'Thêm vào giỏ hàng']) assert.equal(await page.getByTestId('product-detail').getByRole('button', { name, exact: true }).first().isDisabled(), true, name);
    await page.getByText('Chưa có ảnh sản phẩm', { exact: true }).first().waitFor();
    assert.equal(await page.getByTestId('product-detail').locator('del').count(), 0);
    assert.equal(await page.locator('#product-specifications').count(), 0, 'No empty specification table');
    assert.equal(await page.getByRole('region', { name: 'Thông số nổi bật', exact: true }).count(), 0, 'No empty highlight card');
    await statistics.getByRole('button', { name: 'Xem 0 đánh giá sản phẩm', exact: true }).waitFor();
    assert.equal(await detailNavigation.locator('img').count(), 0, 'Switching product removes previous product thumbnail');
    // Exercise first-image fallback using the current product's actual API images.
    let expectedFallback;
    await context.route(`**/api/products/${product.slug}`, async route => {
      const response = await route.fetch(); const body = await response.json();
      body.product.primaryImage = null;
      body.product.images.reverse();
      expectedFallback = body.product.images[0].imageUrl;
      await route.fulfill({ response, json: body });
    });
    await page.goto(`${base}/products/${product.slug}`); await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
    assert.ok((await menuImage.getAttribute('src')).endsWith(expectedFallback), 'Missing primary image uses first API image');
    await context.unroute(`**/api/products/${product.slug}`);
    await page.goto(`${base}/products/${marker}-missing`); await page.getByRole('heading', { name: 'Không tìm thấy sản phẩm', exact: true }).waitFor();
    let fail = true;
    await context.route(`**/api/products/${product.slug}`, async route => { if (fail) return route.fulfill({ status: 500, json: { message: 'Lỗi kiểm thử' } }); return route.continue(); });
    await page.goto(`${base}/products/${product.slug}`); await page.getByRole('heading', { name: 'Không tải được sản phẩm', exact: true }).waitFor(); fail = false; await page.getByRole('button', { name: 'Thử lại', exact: true }).click(); await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
    await context.unroute(`**/api/products/${product.slug}`);
    let release; const gate = new Promise(resolve => { release = resolve; });
    await context.route(`**/api/products/${product.slug}`, async route => { await gate; await route.continue(); });
    await page.goto(`${base}/products/${product.slug}`); await page.getByRole('status', { name: 'Đang tải chi tiết sản phẩm' }).waitFor(); release(); await page.getByRole('heading', { name: product.name, exact: true }).waitFor(); await context.unroute(`**/api/products/${product.slug}`);
    await page.goto(base); const homeSection = page.locator(`section[aria-labelledby="home-products-${section.id}"]`); await homeSection.getByRole('link', { name: `Xem chi tiết ${product.name}`, exact: true }).click(); await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
    const imagePattern = `**${firstImage}`;
    await context.route(imagePattern, route => route.fulfill({ status: 404, body: '' }));
    await page.reload(); await page.getByTestId('product-main-image').getByRole('img', { name: 'Ảnh không khả dụng' }).waitFor();
    await page.waitForFunction(() => !document.querySelector('a[href="#product-gallery"] img'));
    await context.unroute(imagePattern);
    assert.deepEqual(errors, []);
    console.log('PASS real API product detail: statistics and views, gallery, highlights, specifications (hidden rows), safe description, navigation, 320–1440px, cart, guest buy-now, out-of-stock and error states');
  } finally {
    if (browser) await browser.close();
    if (section) await prisma.productSection.deleteMany({ where: { id: section.id } });
    if (product || empty) await prisma.product.deleteMany({ where: { id: { in: [product?.id, empty?.id].filter(Boolean) } } });
    if (category) await prisma.category.deleteMany({ where: { id: category.id } });
    if (brand) await prisma.brand.deleteMany({ where: { id: brand.id } });
    await prisma.$disconnect();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
