const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const backend = path.resolve(__dirname, '../../ComputerStoreAI-BE');
require(path.join(backend, 'node_modules/dotenv')).config({ path: path.join(backend, '.env') });
const base = process.env.TEST_URL || 'http://localhost:3000';
(async () => {
  const { prisma } = await import(pathToFileURL(path.join(backend, 'src/config/prisma.js')));
  const { slugifyBrand } = await import(pathToFileURL(path.join(backend, 'src/validators/brand.validator.js')));
  const name = `Thương hiệu kiểm thử ${randomUUID().slice(0, 8)}`;
  const oldSlug = `legacy-${createHash('md5').update(name.toLowerCase()).digest('hex')}`;
  let browser, brand;
  try {
    brand = await prisma.brand.create({ data: { name, slug: oldSlug } });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    // The page no longer draws a filter badge: check what the API resolves and that no technical value is shown.
    const open = async query => {
      const answer = page.waitForResponse(res => res.url().includes('/api/products?'));
      await page.goto(base + '/customer/products?' + query);
      const data = await (await answer).json();
      await page.getByRole('group', { name: 'Sắp xếp sản phẩm' }).first().waitFor();
      await page.waitForTimeout(500);
      assert.equal(/legacy-|brandId|does-not-exist|internal-brand-key/.test(await page.locator('body').innerText()), false, query + ': no raw technical value on screen');
      return data;
    };
    assert.equal((await open('brand=' + oldSlug)).filters.brand.name, name);
    await prisma.brand.update({ where: { id: brand.id }, data: { slug: slugifyBrand(name) } });
    for (const query of ['brand=' + slugifyBrand(name), 'brandId=' + brand.id, 'brand=' + oldSlug]) {
      const data = await open(query + '&minPrice=2147483647');
      assert.equal(data.filters.brand.name, name, query);
      assert.equal(data.meta.total, 0);
    }
    assert.equal((await open('brand=does-not-exist&minPrice=2147483647')).meta.total, 0);
    await context.route('**/api/products?**', route => route.fulfill({ json: { products: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 }, filters: { brand: { id: 789, name: 'Thương hiệu từ database', slug: 'internal-brand-key' } } } }));
    await open('brand=internal-brand-key');
    assert.deepEqual(errors, []);
    console.log('PASS brand filter: slug, ID, legacy and unknown queries resolve correctly; no raw technical values on screen');
  } finally { if (browser) await browser.close(); if (brand) await prisma.brand.deleteMany({ where: { id: brand.id } }); await prisma.$disconnect(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
