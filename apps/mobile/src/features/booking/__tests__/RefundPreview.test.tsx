import { render, screen } from '@testing-library/react-native';
import { RefundPreview, refundPreview } from '../RefundPreview';

const now = new Date('2026-12-18T04:30:00Z'); // 10:00 IST
const at = (hoursFromNow: number) => new Date(now.getTime() + hoursFromNow * 3_600_000).toISOString();
const booking = (hours: number, over: Partial<Parameters<typeof refundPreview>[0]> = {}) => ({
  feePaise: 50000, platformFeePaise: 1900, discountPaise: 0, totalPaise: 51900, payMode: 'online' as const,
  startsAt: at(hours), payment: { id: 'p', status: 'captured' as const, amountPaise: 51900, method: 'upi', capturedAt: null }, ...over,
});

describe('refundPreview (shared refundFor)', () => {
  it('4+ hours before: full fee back, platform fee kept', () => {
    const r = refundPreview(booking(5), now);
    expect(r).toMatchObject({ refundPaise: 50000, percent: 100, includesPlatformFee: false, nothingPaid: false });
  });
  it('exactly 4 hours before still gives the full refund', () => {
    expect(refundPreview(booking(4), now).percent).toBe(100);
  });
  it('between 1 and 4 hours: 50%', () => {
    expect(refundPreview(booking(2), now)).toMatchObject({ refundPaise: 25000, percent: 50 });
  });
  it('under 1 hour: nothing', () => {
    expect(refundPreview(booking(0.5), now)).toMatchObject({ refundPaise: 0, percent: 0 });
  });
  it('discount is not refunded', () => {
    expect(refundPreview(booking(6, { discountPaise: 10000 }), now).refundPaise).toBe(40000);
  });
  it('pay at clinic or free follow-up: nothing was paid', () => {
    expect(refundPreview(booking(6, { payMode: 'at_clinic', payment: null }), now)).toMatchObject({ refundPaise: 0, nothingPaid: true });
    expect(refundPreview(booking(6, { totalPaise: 0 }), now).nothingPaid).toBe(true);
  });
});

describe('<RefundPreview />', () => {
  it('shows a full refund with the amount', async () => {
    await render(<RefundPreview booking={booking(8)} now={now} />);
    expect(screen.getByTestId('refund-title')).toHaveTextContent('Full refund');
    expect(screen.getByTestId('refund-amount')).toHaveTextContent('₹500');
    expect(screen.getByText(/platform fee is not refunded/)).toBeOnTheScreen();
  });
  it('shows 50% inside 4 hours', async () => {
    await render(<RefundPreview booking={booking(3)} now={now} />);
    expect(screen.getByTestId('refund-title')).toHaveTextContent('50% refund');
    expect(screen.getByTestId('refund-amount')).toHaveTextContent('₹250');
  });
  it('shows no refund in the last hour', async () => {
    await render(<RefundPreview booking={booking(0.25)} now={now} />);
    expect(screen.getByTestId('refund-title')).toHaveTextContent('No refund');
    expect(screen.getByTestId('refund-amount')).toHaveTextContent('₹0');
  });
});
