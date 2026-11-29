// Mirrors backend/src/payments/validators/paymentStatus.validator.js and the
// Payment/PaymentAttempt Prisma models (backend/prisma/schema.prisma).

export type PaymentMethod = 'COD' | 'BANK_TRANSFER' | 'MOMO' | 'VNPAY';

export type PaymentStatus =
  | 'PENDING'
  | 'AWAITING_VERIFICATION'
  | 'PROCESSING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUNDED';

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: 'Chờ thanh toán',
  AWAITING_VERIFICATION: 'Đang chờ đối soát',
  PROCESSING: 'Đang xử lý',
  PAID: 'Đã thanh toán',
  FAILED: 'Thanh toán thất bại',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Đã hết hạn',
  REFUNDED: 'Đã hoàn tiền',
};

export type PaymentAttempt = {
  id: number;
  status: PaymentStatus;
  merchantReference: string;
  providerTransactionId: string | null;
  transferContent: string | null;
  bankBin: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  reportedAt: string | null;
  paidAt: string | null;
  createdAt: string;
};

export type Payment = {
  id: number;
  method: PaymentMethod;
  status: PaymentStatus;
  amount: number;
  currency: string;
  paidAt: string | null;
  attempts: PaymentAttempt[];
};

// Một lần thử qua cổng bị hủy hoặc lỗi không đóng khoản thanh toán (khách vẫn trả lại được),
// nên để hiển thị cho khách thì lấy trạng thái của lần thử mới nhất.
export function displayPaymentStatus(payment: Pick<Payment, 'status' | 'attempts'>): PaymentStatus {
  const latest = payment.attempts?.[0]?.status;
  const open = payment.status === 'PENDING' || payment.status === 'PROCESSING';
  return open && (latest === 'FAILED' || latest === 'CANCELLED' || latest === 'EXPIRED') ? latest : payment.status;
}
