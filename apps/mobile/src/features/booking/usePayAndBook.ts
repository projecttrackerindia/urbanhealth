import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { api, ApiError } from '@/api';
import { useInvalidateBookings } from '@/api/hooks';
import type { BookingSummary, CreateBookingReq, PaymentOrder } from '@/api/types';
import { useAuth } from '@/auth/store';
import { makeIdempotencyKey } from '@/api/client';
import { getPaymentGateway } from '@/lib/payments';
import { t } from '@/strings';

/**
 * Create the booking (idempotent per review screen), then pay if needed.
 * A cancelled or failed payment keeps the pending booking so "Pay" can be retried without a new booking.
 */
export function usePayAndBook() {
  const key = useRef(makeIdempotencyKey());
  const [pending, setPending] = useState<{ booking: BookingSummary; order: PaymentOrder } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const invalidate = useInvalidateBookings();
  const user = useAuth((s) => s.user);

  async function pay(booking: BookingSummary, order: PaymentOrder, method?: 'upi' | 'card') {
    const gw = getPaymentGateway(order);
    const res = await gw.pay({ booking, order, user, method });
    if (res.status === 'success') {
      setPending(null);
      invalidate(booking.id);
      router.replace({ pathname: '/book/confirmed', params: { id: res.booking.id } });
    } else {
      setPending({ booking, order });
      setError(res.status === 'cancelled' ? { code: 'cancelled', message: t.review.paymentCancelled } : { code: 'failed', message: res.message || t.review.paymentFailedSub });
    }
  }

  async function submit(req: CreateBookingReq, method?: 'upi' | 'card') {
    setBusy(true);
    setError(null);
    try {
      if (pending) { await pay(pending.booking, pending.order, method); return; }
      const res = await api.bookings.create(req, key.current);
      invalidate(res.booking.id);
      if (!res.payment) {
        router.replace({ pathname: '/book/confirmed', params: { id: res.booking.id } });
        return;
      }
      await pay(res.booking, res.payment, method);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError('unknown', t.common.errorBody);
      if (err.code === 'slot_taken' || err.code === 'slot_in_past') key.current = makeIdempotencyKey();
      setError({ code: err.code, message: err.message });
    } finally {
      setBusy(false);
    }
  }

  return { submit, busy, error, pending, clearError: () => setError(null) };
}
