import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import type { Config } from '../config.js';

/** Payment gateway adapter (Razorpay + Route). Amounts are paise. */
export interface PaymentGateway {
  readonly keyId: string;
  readonly mode: 'test' | 'live';
  createOrder(i: { amountPaise: number; receipt: string; notes?: Record<string, string> }): Promise<{ orderId: string }>;
  refund(i: { paymentId: string; amountPaise: number; notes?: Record<string, string> }): Promise<{ refundId: string; status: 'pending' | 'processed'; utr?: string }>;
  createTransfer(i: { paymentId: string; account: string; amountPaise: number; onHold: boolean }): Promise<{ transferId: string }>;
  releaseTransfer(transferId: string): Promise<void>;
  payout(i: { account: string; amountPaise: number; reference: string }): Promise<{ transferId: string; utr: string }>;
  /**
   * Create (or update the bank of) a Razorpay Route linked account. Bank details pass straight through and are never
   * stored or logged by the API.
   */
  upsertLinkedAccount(i: LinkedAccountInput): Promise<{ accountId: string }>;
}

export type LinkedAccountInput = {
  existingAccountId?: string | null;
  reference: string;
  legalName: string;
  email: string;
  phone: string;
  pan?: string | null;
  gstin?: string | null;
  bank: { accountHolder: string; accountNumber: string; ifsc: string };
};

export function signWebhook(body: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export function verifyWebhook(body: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = signWebhook(body, secret);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Checkout signature check (client callback): HMAC(order_id|payment_id, key_secret). */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, keySecret: string) {
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  return expected === signature;
}

export class FakeGateway implements PaymentGateway {
  readonly keyId = 'rzp_test_fake';
  readonly mode = 'test' as const;
  private n = 0;
  calls: { op: string; args: unknown }[] = [];
  failRefunds = false;
  private id(prefix: string) { return `${prefix}_${Date.now().toString(36)}${(++this.n).toString(36)}${crypto.randomBytes(3).toString('hex')}`; }
  async createOrder(i: { amountPaise: number; receipt: string }) { this.calls.push({ op: 'order', args: i }); return { orderId: this.id('order') }; }
  async refund(i: { paymentId: string; amountPaise: number }) {
    this.calls.push({ op: 'refund', args: i });
    if (this.failRefunds) throw new Error('gateway refund failed');
    return { refundId: this.id('rfnd'), status: 'processed' as const, utr: `UTR${crypto.randomInt(1e9, 9e9)}` };
  }
  async createTransfer(i: { paymentId: string; account: string; amountPaise: number; onHold: boolean }) { this.calls.push({ op: 'transfer', args: i }); return { transferId: this.id('trf') }; }
  async releaseTransfer(transferId: string) { this.calls.push({ op: 'release', args: transferId }); }
  async payout(i: { account: string; amountPaise: number; reference: string }) { this.calls.push({ op: 'payout', args: i }); return { transferId: this.id('trf'), utr: `UTR${crypto.randomInt(1e9, 9e9)}` }; }
  failLinking = false;
  async upsertLinkedAccount(i: LinkedAccountInput) {
    // Record only non-sensitive facts so tests can prove the full number never leaves this call.
    this.calls.push({ op: 'linked_account', args: { reference: i.reference, existing: i.existingAccountId ?? null, last4: i.bank.accountNumber.slice(-4), ifsc: i.bank.ifsc } });
    if (this.failLinking) throw new Error('linked account rejected');
    return { accountId: i.existingAccountId ?? `acc_fake${crypto.createHash('sha256').update(i.reference).digest('hex').slice(0, 10)}` };
  }
}

export class RazorpayGateway implements PaymentGateway {
  readonly mode = 'live' as const;
  private rp: any;
  constructor(private c: Pick<Config, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET'>) {
    this.rp = new Razorpay({ key_id: c.RAZORPAY_KEY_ID!, key_secret: c.RAZORPAY_KEY_SECRET! });
  }
  get keyId() { return this.c.RAZORPAY_KEY_ID!; }
  async createOrder(i: { amountPaise: number; receipt: string; notes?: Record<string, string> }) {
    const o = await this.rp.orders.create({ amount: i.amountPaise, currency: 'INR', receipt: i.receipt, notes: i.notes });
    return { orderId: o.id as string };
  }
  async refund(i: { paymentId: string; amountPaise: number; notes?: Record<string, string> }) {
    const r = await this.rp.payments.refund(i.paymentId, { amount: i.amountPaise, speed: 'normal', notes: i.notes });
    return { refundId: r.id as string, status: (r.status === 'processed' ? 'processed' : 'pending') as 'pending' | 'processed', utr: r.acquirer_data?.utr ?? undefined };
  }
  async createTransfer(i: { paymentId: string; account: string; amountPaise: number; onHold: boolean }) {
    const r = await this.rp.payments.transfer(i.paymentId, { transfers: [{ account: i.account, amount: i.amountPaise, currency: 'INR', on_hold: i.onHold ? 1 : 0 }] });
    return { transferId: (r.items?.[0]?.id ?? r.id) as string };
  }
  async releaseTransfer(transferId: string) {
    await this.rp.transfers.edit(transferId, { on_hold: 0 });
  }
  /** Route linked accounts (v2): account → route product config → settlement bank. Confirm fields with Razorpay before go-live. */
  async upsertLinkedAccount(i: LinkedAccountInput) {
    let accountId = i.existingAccountId ?? null;
    if (!accountId) {
      const acc = await this.rp.accounts.create({
        email: i.email, phone: i.phone, type: 'route', reference_id: i.reference.slice(0, 20), legal_business_name: i.legalName,
        business_type: 'partnership', contact_name: i.bank.accountHolder,
        legal_info: { ...(i.pan ? { pan: i.pan } : {}), ...(i.gstin ? { gst: i.gstin } : {}) },
      });
      accountId = acc.id as string;
    }
    const product = await this.rp.products.requestProductConfiguration(accountId, { product_name: 'route', tnc_accepted: true });
    await this.rp.products.edit(accountId, product.id, { settlements: { account_number: i.bank.accountNumber, ifsc_code: i.bank.ifsc, beneficiary_name: i.bank.accountHolder }, tnc_accepted: true });
    return { accountId: accountId! };
  }
  async payout(i: { account: string; amountPaise: number; reference: string }) {
    // Route: funds already sit in the linked account; a direct transfer settles adjustments.
    const r = await this.rp.transfers.create({ account: i.account, amount: i.amountPaise, currency: 'INR', notes: { reference: i.reference } });
    return { transferId: r.id as string, utr: (r.recipient_settlement_id ?? r.id) as string };
  }
}
