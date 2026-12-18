// Payment adapter. Production uses Razorpay Checkout (react-native-razorpay, needs a dev build);
// test mode calls POST /v1/payments/test/complete so the flow works in Expo Go, web and the mock.
import { NativeModules, Platform } from 'react-native';
import { api } from '@/api';
import type { Booking, BookingSummary, PaymentOrder, User } from '@/api/types';
import { config } from './config';

export type PaymentResult = { status: 'success'; booking: Booking } | { status: 'cancelled' } | { status: 'failed'; message: string };
export interface PaymentGateway {
  readonly name: 'razorpay' | 'test';
  pay(input: { booking: Pick<BookingSummary, 'id' | 'code'>; order: PaymentOrder; user: User | null; method?: 'upi' | 'card' }): Promise<PaymentResult>;
}

export const testGateway: PaymentGateway = {
  name: 'test',
  async pay({ booking, order }) {
    try {
      const res = await api.payments.testComplete({ bookingId: booking.id, outcome: 'captured' });
      return res.booking.status === 'payment_failed' ? { status: 'failed', message: 'Payment failed' } : { status: 'success', booking: res.booking };
    } catch (e) {
      return { status: 'failed', message: (e as Error).message };
    }
  },
};

/** Waits for the webhook to confirm the booking after checkout returns. */
async function pollConfirmed(bookingId: string, timeoutMs = 20_000): Promise<Booking | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const b = await api.bookings.get(bookingId);
    if (b.status !== 'pending_payment') return b;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

export const razorpayGateway: PaymentGateway = {
  name: 'razorpay',
  async pay({ booking, order, user, method }) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RazorpayCheckout = require('react-native-razorpay').default;
    let paid: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
    try {
      paid = await RazorpayCheckout.open({
        key: config.razorpayKeyId || order.keyId,
        order_id: order.razorpayOrderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'Urban Health',
        description: `Booking ${booking.code}`,
        prefill: { contact: user?.phone ?? '', email: user?.email ?? '', name: user?.name ?? '', method },
        theme: { color: '#2460FF' },
      });
    } catch (e: any) {
      // Razorpay rejects with code 0/2 when the user closes the sheet.
      if (e?.code === 0 || e?.code === 2 || /cancel/i.test(e?.description ?? '')) return { status: 'cancelled' };
      return { status: 'failed', message: e?.description ?? 'Payment failed' };
    }
    // Tell the API right away (signature-checked); the webhook confirms too, so a failure here is not fatal.
    await api.payments.verify({ razorpayOrderId: paid.razorpay_order_id, razorpayPaymentId: paid.razorpay_payment_id, razorpaySignature: paid.razorpay_signature }).catch(() => {});
    const confirmed = await pollConfirmed(booking.id);
    if (!confirmed) return { status: 'failed', message: 'We are still confirming your payment. Check My bookings in a minute.' };
    return confirmed.status === 'payment_failed' ? { status: 'failed', message: 'Payment failed' } : { status: 'success', booking: confirmed };
  },
};

export function getPaymentGateway(order?: PaymentOrder): PaymentGateway {
  const nativeAvailable = Platform.OS !== 'web' && !!NativeModules.RNRazorpayCheckout;
  if (config.paymentsMode === 'razorpay' && nativeAvailable && !order?.testMode) return razorpayGateway;
  return testGateway;
}
