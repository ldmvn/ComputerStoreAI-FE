const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const sharp = require('../../ComputerStoreAI-BE/node_modules/sharp');
require('../../ComputerStoreAI-BE/node_modules/dotenv').config({ path: path.resolve(__dirname, '../../ComputerStoreAI-BE/.env') });

(async () => {
  const { prisma } = await import('../../ComputerStoreAI-BE/src/config/prisma.js');
  const { createAccessToken } = await import('../../ComputerStoreAI-BE/src/services/token.service.js');
  const { removeBannerMedia } = await import('../../ComputerStoreAI-BE/src/services/media.service.js');
  const { AUTO_SIDE_ORDER } = await import('../../ComputerStoreAI-BE/src/validators/banner.validator.js');
  const base = process.env.TEST_URL || 'http://localhost:3000';
  const api = process.env.BANNER_TEST_API || `http://localhost:${process.env.PORT || 5000}/api`;
  const marker = `banner-browser-${randomUUID()}`;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'computerstoreai-banners-'));
  const image = path.join(directory, 'banner.png');
  const video = path.join(directory, 'banner.webm');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  let user;
  const originalOrders = await prisma.banner.findMany({ where: { position: 'MAIN_HERO' }, select: { id: true, sortOrder: true } });
  const originalSideStates = await prisma.banner.findMany({ where: { group: 'SIDE' }, select: { id: true, isActive: true, position: true } });
  try {
    await sharp({ create: { width: 800, height: 350, channels: 3, background: '#f97316' } }).png().toFile(image);
    const capture = await browser.newPage();
    // Generate an actual, decodable video for upload/playback tests; never seed demo data.
    const videoBytes = await capture.evaluate(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 280;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ef4444'; context.fillRect(0, 0, 640, 280);
      const stream = canvas.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks = [];
      recorder.ondataavailable = event => chunks.push(event.data);
      const finished = new Promise(resolve => recorder.onstop = resolve);
      recorder.start();
      for (let frame = 0; frame < 12; frame++) { context.fillStyle = frame % 2 ? '#ef4444' : '#dc2626'; context.fillRect(0, 0, 640, 280); await new Promise(resolve => setTimeout(resolve, 70)); } // a still canvas may record no frames
      recorder.stop(); await finished;
      stream.getTracks().forEach(track => track.stop());
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    });
    await fs.writeFile(video, Buffer.from(videoBytes));
    await capture.close();
    if (process.env.BANNER_VIDEO_FIXTURE_OUTPUT) await fs.copyFile(video, process.env.BANNER_VIDEO_FIXTURE_OUTPUT);
    user = await prisma.user.create({ data: { fullName: marker, email: `${marker}@example.com`, phone: marker, passwordHash: 'unused-browser-test-password', role: 'ADMIN' } });
    const token = createAccessToken(user);
    const context = await browser.newContext();
    await context.addCookies([{ name: 'accessToken', value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(`${message.location().url}: ${message.text()}`); });
    await page.goto(base + '/admin/banners');
    await page.getByRole('heading', { name: 'Quản lý Banner', exact: true }).waitFor();
    const addButton = page.getByRole('button', { name: 'Thêm vào vị trí', exact: true });
    await addButton.waitFor();
    const selectSlot = async slot => {
      await page.locator('span.font-mono', { hasText: new RegExp(`^${slot}$`) }).count();
      for (const button of await page.getByRole('button', { name: /^Chọn vị trí / }).all()) {
        await button.click();
        if (await page.locator('span.font-mono').filter({ hasText: new RegExp(`^${slot}$`) }).count()) return;
      }
      throw new Error('Không chọn được vị trí ' + slot);
    };
    const row = name => page.locator('[data-banner-id]').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const stored = name => prisma.banner.findFirst({ where: { name } });

    async function add(name, { isVideo = false, position, order = 0 } = {}) {
      await addButton.click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(/^Tên banner/).fill(name);
      if (position) await dialog.getByLabel('Vị trí hiển thị', { exact: true }).selectOption(position);
      if (isVideo) await dialog.getByRole('button', { name: 'Video', exact: true }).click();
      const input = dialog.locator('input[type="file"]');
      assert.equal(await input.getAttribute('accept'), isVideo ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp');
      await input.setInputFiles(isVideo ? video : image);
      await dialog.getByText(isVideo ? 'Kích thước file thực tế: 640 × 280 px.' : 'Kích thước file thực tế: 800 × 350 px.', { exact: true }).waitFor();
      const media = dialog.locator('[data-banner-form-preview]').locator(isVideo ? 'video' : 'img').last();
      assert.ok((await media.getAttribute('src')).startsWith('blob:'), 'Preview uses the local file before upload');
      const orderInput = dialog.getByLabel(/^Thứ tự/);
      if (await orderInput.count()) await orderInput.fill(String(order));
      await dialog.getByRole('button', { name: 'Lưu banner', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
    }

    const topImage = marker + '-top-image'; const topVideo = marker + '-top-video';
    await selectSlot('MAIN_HERO');
    await add(topImage, { order: 999998 });
    await add(topVideo, { isVideo: true, order: 999999 });
    await row(topVideo).waitFor();
    assert.equal((await stored(topVideo)).mediaType, 'VIDEO');
    assert.equal((await stored(topImage)).position, 'MAIN_HERO');
    console.log('PASS browser: real image/video upload with blob preview into the main slot');

    // AUTO: chọn đúng ô phụ còn trống; hết chỗ thì không cho lưu.
    const taken = (await prisma.banner.findMany({ where: { group: 'SIDE', isActive: true }, select: { position: true } })).map(item => item.position);
    const free = AUTO_SIDE_ORDER.find(position => !taken.includes(position));
    await addButton.click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Vị trí hiển thị', { exact: true }).selectOption('AUTO');
    assert.equal(await dialog.getByRole('button', { name: 'Lưu banner', exact: true }).isEnabled(), Boolean(free), 'AUTO is blocked only when every side slot is full');
    await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    if (free) {
      await add(marker + '-auto', { position: 'AUTO' });
      const saved = await stored(marker + '-auto');
      assert.equal(saved.position, free);
      assert.equal(saved.isAutoPlaced, true);
      await row(marker + '-auto').waitFor(); // the page jumps to the slot that was used
    }
    console.log(`PASS browser: AUTO placement (${free ? 'filled ' + free : 'all slots full, save disabled'})`);

    await selectSlot('MAIN_HERO');
    await row(topVideo).getByRole('button', { name: `Chuyển ${topVideo} lên trên`, exact: true }).click();
    await page.getByText('Đã lưu thứ tự banner.', { exact: true }).waitFor();
    await page.waitForTimeout(600);
    const ordered = (await prisma.banner.findMany({ where: { name: { in: [topImage, topVideo] } }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { name: true } })).map(item => item.name);
    assert.deepEqual(ordered, [topVideo, topImage], 'Moving up is persisted');

    const before = await stored(topVideo);
    await row(topVideo).getByRole('button', { name: `Chỉnh sửa ${topVideo}`, exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Tên banner/).fill(topVideo + '-edited');
    await dialog.getByRole('button', { name: 'Cập nhật banner', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    const edited = row(topVideo + '-edited');
    await edited.waitFor();
    assert.equal((await stored(topVideo + '-edited')).mediaKey, before.mediaKey, 'Editing keeps the uploaded media');

    const onHome = async () => (await (await fetch(api + '/banners/home')).json()).mainHero.some(banner => banner.name === topVideo + '-edited');
    await edited.getByRole('button', { name: 'Tắt banner', exact: true }).click();
    await edited.getByRole('button', { name: 'Bật banner', exact: true }).waitFor();
    assert.equal(await onHome(), false, 'Disabled banner leaves the storefront');
    await edited.getByRole('button', { name: 'Bật banner', exact: true }).click();
    await edited.getByRole('button', { name: 'Tắt banner', exact: true }).waitFor();
    assert.equal(await onHome(), true);
    await edited.getByTitle('Nhấp để xem trước kích thước đầy đủ').click();
    await page.getByRole('dialog').locator('video').first().waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    console.log('PASS browser: reorder, edit without re-upload, toggle, video preview');

    // Deletion requires confirmation and survives reload.
    await edited.getByRole('button', { name: `Xóa ${topVideo}-edited`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Hủy', exact: true }).click();
    assert.ok(await edited.isVisible());
    await edited.getByRole('button', { name: `Xóa ${topVideo}-edited`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa banner', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await edited.waitFor({ state: 'detached' });
    await page.reload();
    await row(topImage).waitFor();
    assert.equal(await row(topVideo + '-edited').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS browser: confirmation/cancel/delete, persistence after reload, no console errors');
    await context.close();
  } finally {
    const banners = await prisma.banner.findMany({ where: { name: { startsWith: marker } } });
    await prisma.banner.deleteMany({ where: { id: { in: banners.map(banner => banner.id) } } });
    for (const banner of banners) await removeBannerMedia(banner.mediaKey);
    for (const banner of originalOrders) await prisma.banner.updateMany({ where: { id: banner.id }, data: { sortOrder: banner.sortOrder } });
    for (const banner of originalSideStates) await prisma.banner.updateMany({ where: { id: banner.id }, data: { isActive: banner.isActive } });
    if (user) await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
