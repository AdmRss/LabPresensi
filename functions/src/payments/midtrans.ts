import { createHash, timingSafeEqual } from 'node:crypto';
import { positiveRupiah } from './fines';

export type PaymentStatus = 'pending' | 'success' | 'failed';
export class InvalidNotification extends Error {}
export type PaymentGateway = {
  mode: 'mock' | 'sandbox';
  checkout(order: string, amount: number): Promise<string>;
  status(order: string, amount: number): Promise<{ status: PaymentStatus | null; gatewayState: string }>;
};

export function signedOrder(body: unknown, key: string) {
  if (!key) throw new Error('Secret Sandbox belum tersedia.');
  if (!body || typeof body !== 'object') throw new InvalidNotification();
  const { order_id: order, status_code: code, gross_amount: amount, signature_key: signature } =
    body as Record<string, unknown>;
  if (typeof order !== 'string' || !/^[\w.~-]{1,50}$/.test(order) || typeof code !== 'string' ||
    !/^\d{3}$/.test(code) || typeof amount !== 'string' || !/^\d+(\.00)?$/.test(amount) ||
    typeof signature !== 'string' || !/^[a-f0-9]{128}$/i.test(signature)) throw new InvalidNotification();
  const expected = createHash('sha512').update(order + code + amount + key).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw new InvalidNotification();
  return { order, amount: Number(amount) };
}

export function gatewayStatus(data: Record<string, unknown>): PaymentStatus | null {
  switch (data.transaction_status) {
    case 'capture':
    case 'settlement':
      if (data.fraud_status === 'deny') return 'failed';
      if (data.fraud_status === 'challenge') return 'pending';
      if (data.fraud_status !== 'accept' && (data.transaction_status === 'capture' || data.fraud_status != null)) return null;
      return data.status_code === '200' ? 'success' : null;
    case 'pending': return 'pending';
    case 'deny': case 'cancel': case 'expire': case 'failure': return 'failed';
    default: return null;
  }
}

export function sandboxGateway(key: string, request: typeof fetch = fetch): PaymentGateway {
  if (!key) throw new Error('Secret Sandbox belum tersedia.');
  const headers = { Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'),
    Accept: 'application/json', 'Content-Type': 'application/json' };
  return {
    mode: 'sandbox',
    async checkout(order: string, amount: number) {
      if (!positiveRupiah(amount)) throw new Error('Nominal tidak valid.');
      const response = await request('https://app.sandbox.midtrans.com/snap/v1/transactions', {
        method: 'POST', headers, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ transaction_details: { order_id: order, gross_amount: amount },
          page_expiry: { duration: 24, unit: 'hours' } }),
      });
      if (!response.ok) throw new Error('Checkout Sandbox gagal dibuat.');
      const data = await response.json();
      if (typeof data.redirect_url !== 'string' || !/^https:\/\/app\.sandbox\.midtrans\.com\/snap\//.test(data.redirect_url)) {
        throw new Error('URL checkout Sandbox tidak valid.');
      }
      return data.redirect_url as string;
    },
    async status(order: string, amount: number) {
      const response = await request('https://api.sandbox.midtrans.com/v2/' + encodeURIComponent(order) + '/status',
        { headers, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Status Sandbox belum dapat dikonfirmasi.');
      const data = await response.json();
      if (data.order_id !== order || !positiveRupiah(amount) || typeof data.gross_amount !== 'string' ||
        !/^\d+(\.00)?$/.test(data.gross_amount) || Number(data.gross_amount) !== amount ||
        (data.currency != null && data.currency !== 'IDR')) throw new Error('Transaksi Sandbox tidak cocok.');
      return { status: gatewayStatus(data), gatewayState: String(data.transaction_status) };
    },
  };
}

export function mockGateway(): PaymentGateway {
  return {
    mode: 'mock',
    async checkout(order) {
      return 'https://checkout.labpresensi.invalid/' + order;
    },
    async status() {
      return { status: 'success', gatewayState: 'settlement' };
    },
  };
}
