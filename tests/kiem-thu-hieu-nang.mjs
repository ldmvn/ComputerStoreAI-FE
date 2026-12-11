// Kiểm thử hiệu năng quy mô nhỏ: 10 người dùng đồng thời trong 30 giây.
// Chỉ gọi các API đọc dữ liệu, không tạo hay sửa gì trên hệ thống.
// Chạy: node tests/kiem-thu-hieu-nang.mjs
const WEB = process.env.WEB_URL || 'https://ducmanh.store';
const SO_NGUOI = Number(process.argv[2]) || 10; // ví dụ: node tests/kiem-thu-hieu-nang.mjs 50
const SO_GIAY = 30;
const NGHI_MS = 200; // mỗi người nghỉ giữa hai lần bấm

const KICH_BAN = [
  { ten: 'Danh sách sản phẩm', duongDan: '/api/products?limit=12' },
  { ten: 'Tìm kiếm sản phẩm', duongDan: '/api/products?search=ryzen&limit=12' },
  {
    ten: 'Kiểm tra tương thích', duongDan: '/api/v1/build-pc/validate',
    body: { items: [{ slot: 'cpu', productId: 117, quantity: 1 }, { slot: 'mainboard', productId: 220, quantity: 1 }] },
  },
];

const ketQua = KICH_BAN.map(() => ({ thoiGian: [], loi: 0 }));

async function goi(i) {
  const { duongDan, body } = KICH_BAN[i];
  const batDau = performance.now();
  try {
    const r = await fetch(WEB + duongDan, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    await r.arrayBuffer();
    if (!r.ok) ketQua[i].loi++;
  } catch {
    ketQua[i].loi++;
  }
  ketQua[i].thoiGian.push(performance.now() - batDau);
}

async function nguoiDung(so, hetGio) {
  for (let lan = so; Date.now() < hetGio; lan++) {
    await goi(lan % KICH_BAN.length);
    await new Promise(r => setTimeout(r, NGHI_MS));
  }
}

console.log(`Kiểm thử hiệu năng ${WEB}`);
console.log(`${SO_NGUOI} người dùng đồng thời, trong ${SO_GIAY} giây...\n`);
const batDau = Date.now();
await Promise.all(Array.from({ length: SO_NGUOI }, (_, i) => nguoiDung(i, batDau + SO_GIAY * 1000)));
const giay = (Date.now() - batDau) / 1000;

function thongKe(ten, thoiGian, loi) {
  const s = [...thoiGian].sort((a, b) => a - b);
  const ms = x => `${Math.round(x)} ms`;
  return {
    'Chức năng': ten,
    'Số yêu cầu': s.length,
    'Trung bình': ms(s.reduce((a, b) => a + b, 0) / s.length),
    '95% dưới': ms(s[Math.ceil(s.length * 0.95) - 1]),
    'Chậm nhất': ms(s.at(-1)),
    'Lỗi': loi,
  };
}

const tatCa = ketQua.flatMap(k => k.thoiGian);
const tongLoi = ketQua.reduce((a, k) => a + k.loi, 0);
console.table([
  ...KICH_BAN.map((k, i) => thongKe(k.ten, ketQua[i].thoiGian, ketQua[i].loi)),
  thongKe('Tổng cộng', tatCa, tongLoi),
]);
console.log(`Thông lượng: ${(tatCa.length / giay).toFixed(1)} yêu cầu/giây`);
console.log(`Tỉ lệ lỗi  : ${(tongLoi / tatCa.length * 100).toFixed(2)}%`);
