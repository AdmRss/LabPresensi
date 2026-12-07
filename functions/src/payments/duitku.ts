import { createHash, timingSafeEqual } from 'node:crypto';
import { positiveRupiah } from './fines';

export type PaymentStatus = 'pending' | 'success' | 'failed';
export class InvalidNotification extends Error {}
export type PaymentGateway = {
  mode: 'mock' | 'sandbox';
  checkout(order: string, amount: number, email: string): Promise<string>;
  /** 'open' berarti gateway tidak dapat menutup invoice yang masih menunggu. */
  cancelCheckout(order: string, amount: number): Promise<'cancelled' | 'paid' | 'open'>;
  status(order: string, amount: number): Promise<{ status: PaymentStatus | null; gatewayState: string }>;
};
export type DuitkuAccount = { merchantCode: string; apiKey: string; callbackUrl: string; returnUrl: string };

const base = 'https://api-sandbox.duitku.com/api/merchant';
export const checkoutMinutes = 24 * 60;
const digest = (algorithm: 'md5' | 'sha256', value: string) => createHash(algorithm).update(value).digest('hex');

/** Callback Duitku berbentuk application/x-www-form-urlencoded. */
export function signedOrder(body: unknown, merchantCode: string, apiKey: string) {
  if (!merchantCode || !apiKey) throw new Error('Kredensial Duitku belum tersedia.');
  if (!body || typeof body !== 'object') throw new InvalidNotification();
  const { merchantCode: code, merchantOrderId: order, amount, signature } = body as Record<string, unknown>;
  if (code !== merchantCode || typeof order !== 'string' || !/^[\w.~-]{1,50}$/.test(order) ||
    typeof amount !== 'string' || !/^\d+(\.00)?$/.test(amount) ||
    typeof signature !== 'string' || !/^[a-f0-9]{32}$/i.test(signature)) throw new InvalidNotification();
  const expected = Buffer.from(digest('md5', merchantCode + amount + order + apiKey), 'hex');
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw new InvalidNotification();
  return { order, amount: Number(amount) };
}

export function sandboxGateway(account: DuitkuAccount, request: typeof fetch = fetch): PaymentGateway {
  const { merchantCode, apiKey, callbackUrl, returnUrl } = account;
  if (!merchantCode || !apiKey) throw new Error('Kredensial Duitku belum tersedia.');
  function post(path: string, body: object, headers: Record<string, string> = {}) {
    return request(base + path, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  }
  const status: PaymentGateway['status'] = async (order, amount) => {
    const response = await post('/transactionStatus',
      { merchantCode, merchantOrderId: order, signature: digest('md5', merchantCode + order + apiKey) });
    // Invoice yang metode bayarnya belum dipilih belum tercatat sebagai transaksi.
    if (response.status === 404 || (response.status === 400 && /transaction not found/i.test(await response.clone().text()))) {
      return { status: null, gatewayState: 'not_found' };
    }
    if (!response.ok) throw new Error('Status Sandbox belum dapat dikonfirmasi.');
    const data = await response.json();
    if (data.merchantOrderId !== order || !positiveRupiah(amount) || Number(data.amount) !== amount) {
      throw new Error('Transaksi Sandbox tidak cocok.');
    }
    switch (data.statusCode) {
      case '00': return { status: 'success', gatewayState: 'success' };
      case '01': return { status: 'pending', gatewayState: 'pending' };
      case '02': return { status: 'failed', gatewayState: 'expire' };
      default: return { status: null, gatewayState: String(data.statusCode) };
    }
  };
  return {
    mode: 'sandbox',
    status,
    async checkout(order, amount, email) {
      if (!positiveRupiah(amount)) throw new Error('Nominal tidak valid.');
      const timestamp = String(Date.now());
      // Duitku mengembalikan invoice yang sama bila order ID diulang, sehingga percobaan ulang aman.
      const response = await post('/createInvoice', { paymentAmount: amount, merchantOrderId: order,
        productDetails: 'Denda keterlambatan praktikum', email, callbackUrl, returnUrl, expiryPeriod: checkoutMinutes },
      { 'x-duitku-merchantcode': merchantCode, 'x-duitku-timestamp': timestamp,
        'x-duitku-signature': digest('sha256', merchantCode + timestamp + apiKey) });
      if (!response.ok) throw new Error('Checkout Sandbox gagal dibuat.');
      const data = await response.json();
      if (data.statusCode !== '00' || typeof data.paymentUrl !== 'string' ||
        !data.paymentUrl.startsWith('https://app-sandbox.duitku.com/')) throw new Error('URL checkout Sandbox tidak valid.');
      return data.paymentUrl as string;
    },
    async cancelCheckout(order, amount) {
      // Duitku tidak menyediakan pembatalan invoice. Pembayaran susulan ditandai untuk tinjauan manual.
      const current = await status(order, amount);
      return current.status === 'success' ? 'paid' : current.status === 'failed' ? 'cancelled' : 'open';
    },
  };
}

export function mockGateway(): PaymentGateway {
  return {
    mode: 'mock',
    async cancelCheckout() { return 'cancelled'; },
    async checkout(order) {
      return 'https://checkout.labpresensi.invalid/' + order;
    },
    async status() {
      return { status: 'success', gatewayState: 'success' };
    },
  };
}
