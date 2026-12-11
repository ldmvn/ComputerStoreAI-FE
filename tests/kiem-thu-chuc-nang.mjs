// Kiểm thử chức năng tự động bằng Playwright: 10 kịch bản trong báo cáo.
// - Kịch bản 1, 5: thao tác trên trình duyệt với web thật (chỉ đọc, không tạo dữ liệu).
// - Các kịch bản còn lại: gọi API của backend chạy trên máy, dùng cơ sở dữ liệu thử riêng.
// Chạy: node tests/kiem-thu-chuc-nang.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, request } from 'playwright';

const WEB = process.env.WEB_URL || 'https://ducmanh.store';
const BE = fileURLToPath(new URL('../../ComputerStoreAI-BE/', import.meta.url));
const ANH = BE + 'reports/kiem-thu-chuc-nang/';
const AN = process.env.AN === '1'; // AN=1: chạy ẩn, không mở cửa sổ
const CONG = 5055;
const KHOA_SEPAY = 'khoa-sepay-chi-dung-de-kiem-thu';

let browser, server, api, db, khach, admin, sanPhamId, diaChiId;

before(async () => {
  await mkdir(ANH, { recursive: true });
  const { chuanBiDb, DB_THU_URL } = await import('../../ComputerStoreAI-BE/tests/chuan-bi-db-kiem-thu.mjs');
  const duLieu = await chuanBiDb();
  ({ db, sanPhamId } = duLieu);

  // Backend thử: db riêng, tắt email và Telegram để không gửi gì ra ngoài.
  const log = createWriteStream(ANH + 'backend.log');
  server = spawn(process.execPath, ['server.js'], {
    cwd: BE,
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(CONG), DATABASE_URL: DB_THU_URL,
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', GMAIL_CLIENT_ID: '', GMAIL_CLIENT_SECRET: '',
      TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', SEPAY_WEBHOOK_SECRET: KHOA_SEPAY,
      AUTH_LOGIN_RATE_LIMIT: '100',
    },
  });
  server.stdout.pipe(log);
  server.stderr.pipe(log);

  api = await request.newContext({ baseURL: `http://127.0.0.1:${CONG}`, timeout: 180000 });
  let san = false;
  for (let i = 0; i < 60 && !san; i++) {
    san = await api.get('/api/health').then(r => r.ok()).catch(() => false);
    if (!san) await new Promise(r => setTimeout(r, 1000));
  }
  assert.ok(san, 'Backend thử không khởi động được, xem reports/kiem-thu-chuc-nang/backend.log');

  // Đăng nhập bằng một phiên tạm rồi bỏ đi, để `api` không giữ cookie của ai:
  // mỗi yêu cầu chỉ mang đúng token được truyền vào, không truyền gì tức là chưa đăng nhập.
  const dangNhap = async email => {
    const phien = await request.newContext({ baseURL: `http://127.0.0.1:${CONG}` });
    const r = await phien.post('/api/auth/login', { data: { identifier: email, password: duLieu.matKhau } });
    assert.equal(r.status(), 200, 'Không đăng nhập được tài khoản thử');
    const { token } = await r.json();
    await phien.dispose();
    return { Authorization: `Bearer ${token}` };
  };
  khach = await dangNhap('khach@kiemthu.test');
  admin = await dangNhap('admin@kiemthu.test');

  const r = await api.post('/api/addresses', {
    headers: khach,
    data: {
      fullName: 'Khach Kiem Thu', phone: '0912345601', provinceCode: '19', provinceName: 'Thái Nguyên',
      communeCode: '5443', communeName: 'Phường Phan Đình Phùng', streetAddress: 'Số 1 đường Kiểm Thử',
    },
  });
  assert.equal(r.status(), 201, await r.text());
  diaChiId = (await r.json()).address.id;

  browser = await chromium.launch({ channel: 'msedge', headless: AN, slowMo: AN ? 0 : 300 });
});

after(async () => {
  await browser?.close();
  await api?.dispose();
  await db?.$disconnect();
  server?.kill();
});

// ---------- Hàm dùng chung ----------
async function moTrang(duongDan) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
  page.setDefaultTimeout(30000);
  await page.goto(WEB + duongDan, { timeout: 60000 });
  await page.waitForTimeout(2500);
  return page;
}

async function chup(page, ten) {
  await page.waitForFunction(() => [...document.images]
    .filter(i => i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().width > 0)
    .every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await page.screenshot({ path: ANH + ten });
}

const tonKho = async () => (await db.product.findUnique({ where: { id: sanPhamId } })).stockQuantity;

function datHang(paymentMethod, them = {}) {
  return api.post('/api/orders', {
    headers: khach,
    data: { items: [{ productId: sanPhamId, quantity: 1 }], addressId: diaChiId, paymentMethod, ...them },
  });
}

async function taoDon(paymentMethod, them) {
  const r = await datHang(paymentMethod, them);
  assert.equal(r.status(), 201, await r.text());
  return (await r.json()).order;
}

// ---------- 10 kịch bản ----------
test('1. Đăng nhập sai mật khẩu: hiển thị thông báo lỗi', async () => {
  const page = await moTrang('/');
  await page.getByRole('button', { name: 'Đăng nhập' }).first().click();
  await page.fill('#modal-login-email', 'kiemthu@example.com');
  await page.fill('#modal-login-password', 'sai-mat-khau-123');
  await page.locator('form button[type=submit]', { hasText: 'Đăng nhập' }).click();
  await page.getByRole('dialog', { name: 'Đăng nhập' }).getByRole('alert').waitFor();
  await chup(page, 'TC01-dang-nhap-sai.png');
  await page.close();
});

test('2. Đặt hàng COD: tạo đơn chờ xác nhận, tồn kho giảm', async () => {
  const truoc = await tonKho();
  const don = await taoDon('COD');
  assert.equal(don.status, 'PENDING');
  assert.equal(await tonKho(), truoc - 1);
});

test('3. Thanh toán VietQR: đơn được ghi nhận đã thanh toán và tự xác nhận', async () => {
  const don = await taoDon('BANK_TRANSFER');
  const qr = await api.get(`/api/payments/orders/${don.id}/vietqr`, { headers: khach });
  assert.equal(qr.status(), 200, await qr.text());

  // Giả lập thông báo của SePay khi tiền về tài khoản (có chữ ký HMAC như thật).
  const { amount } = await db.payment.findUnique({ where: { orderId: don.id } });
  const noiDung = JSON.stringify({ id: Date.now(), transferType: 'in', transferAmount: amount, content: `DUCMANHPC DH${don.id}` });
  const thoiGian = Math.floor(Date.now() / 1000);
  const chuKy = createHmac('sha256', KHOA_SEPAY).update(`${thoiGian}.${noiDung}`).digest('hex');
  const r = await api.post('/api/payments/sepay/webhook', {
    headers: { 'Content-Type': 'application/json', 'X-SePay-Signature': `sha256=${chuKy}`, 'X-SePay-Timestamp': String(thoiGian) },
    data: Buffer.from(noiDung),
  });
  assert.equal(r.status(), 200, await r.text());

  assert.equal((await db.payment.findUnique({ where: { orderId: don.id } })).status, 'PAID');
  assert.equal((await db.order.findUnique({ where: { id: don.id } })).status, 'CONFIRMED');
});

test('4. Đặt số lượng vượt tồn kho: hệ thống từ chối tạo đơn', async () => {
  const soDonTruoc = await db.order.count();
  const r = await datHang('COD', { items: [{ productId: sanPhamId, quantity: (await tonKho()) + 1 }] });
  assert.ok(r.status() >= 400 && r.status() < 500, `Mã trả về: ${r.status()}`);
  assert.equal(await db.order.count(), soDonTruoc);
});

test('5. Chọn linh kiện không tương thích: hiển thị lỗi, không cho thêm vào giỏ', async () => {
  const page = await moTrang('/customer/build-pc/manual');
  const hopChon = page.locator('[aria-labelledby="picker-title"]');
  await page.getByRole('button', { name: 'Chọn Bộ vi xử lý' }).click();
  await hopChon.getByText('CPU Intel Core i3-14100', { exact: false }).first().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Chọn Bo mạch chủ' }).click();
  await hopChon.getByPlaceholder('Tìm kiếm sản phẩm...').fill('B550M PRO-VDH');
  await page.waitForTimeout(2000);
  await hopChon.getByText('B550M PRO-VDH', { exact: false }).first().click();
  await page.getByText(/Socket CPU không/i).first().waitFor();
  assert.ok(await page.getByRole('button', { name: 'Thêm vào giỏ hàng' }).isDisabled());
  await chup(page, 'TC05-khong-tuong-thich.png');
  await page.close();
});

test('6. Dựng cấu hình AI với ngân sách quá thấp: thông báo thiếu ngân sách', { timeout: 200000 }, async () => {
  const r = await api.post('/api/ai/build-pc', { data: { prompt: 'Build PC chơi game 3 triệu' } });
  assert.equal(r.status(), 200, await r.text());
  const { data } = await r.json();
  assert.ok(data.budgetShortfall, 'Không thấy thông báo thiếu ngân sách');
});

test('7. Hỏi chatbot về đơn hàng khi chưa đăng nhập: yêu cầu đăng nhập', { timeout: 90000 }, async () => {
  const r = await api.post('/api/ai/chat', { data: { message: 'Kiểm tra đơn hàng của tôi' } });
  assert.match(await r.text(), /đăng nhập/i);
});

test('8. Duyệt đơn trực tuyến chưa thanh toán: hệ thống từ chối', async () => {
  const don = await taoDon('BANK_TRANSFER');
  const r = await api.patch(`/api/admin/orders/${don.id}/status`, { headers: admin, data: { status: 'CONFIRMED' } });
  assert.equal(r.status(), 409, await r.text());
  assert.equal((await db.order.findUnique({ where: { id: don.id } })).status, 'PENDING');
});

test('9. Hủy đơn hàng: hoàn tồn kho và lượt mã giảm giá', async () => {
  const luotDung = async () => (await db.voucher.findUnique({ where: { code: 'KIEMTHU10' } })).usageCount;
  const khoTruoc = await tonKho();
  const luotTruoc = await luotDung();
  const don = await taoDon('COD', { voucherCode: 'KIEMTHU10' });
  assert.equal(await luotDung(), luotTruoc + 1);
  const r = await api.patch(`/api/orders/${don.id}/cancel`, { headers: khach });
  assert.equal(r.status(), 200, await r.text());
  assert.equal(await tonKho(), khoTruoc);
  assert.equal(await luotDung(), luotTruoc);
});

test('10. Tài khoản thiếu quyền mở trang quản trị: bị từ chối truy cập', async () => {
  const r = await api.get('/api/admin/dashboard', { headers: khach });
  assert.equal(r.status(), 403);
});
