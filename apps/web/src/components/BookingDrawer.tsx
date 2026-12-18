import * as RD from '@radix-ui/react-dialog';
import type { Booking } from '@/api/types';
import { dateTime, money, maskPhone } from '@/lib/format';
import { S } from '@/strings';
import { Button, StatusChip } from './ui';
import { modeLabel, payLabel, what } from './bookings';

/** Read-only booking side panel used by list screens. */
export function BookingDrawer({ booking, onClose, actions }: { booking: Booking | null; onClose: () => void; actions?: React.ReactNode }) {
  return (
    <RD.Root open={!!booking} onOpenChange={(o) => !o && onClose()}>
      <RD.Portal>
        <RD.Overlay className="overlay" />
        <RD.Content className="drawer">
          {booking && (<>
            <div className="row between"><RD.Title className="dialog-title" style={{ fontSize: 22, fontWeight: 800 }}>{booking.code}</RD.Title><StatusChip status={booking.status} /></div>
            <RD.Description className="muted" style={{ margin: 0, fontWeight: 600 }}>{S.types[booking.type]} · {modeLabel(booking)} · {dateTime(booking.startsAt)}</RD.Description>
            <dl className="dl">
              <dt>Patient</dt><dd>{booking.patient.name}{booking.patient.age ? `, ${booking.patient.age}` : ''}</dd>
              <dt>Phone</dt><dd className="num">{maskPhone(booking.patient.phone)}</dd>
              <dt>{booking.type === 'lab' ? 'Tests' : 'With'}</dt><dd>{what(booking)}</dd>
              {booking.reason && (<><dt>Reason</dt><dd>{booking.reason}</dd></>)}
              {booking.tokenNo && (<><dt>Token</dt><dd>{booking.tokenNo}</dd></>)}
              {booking.address && (<><dt>Address</dt><dd>{booking.address}</dd></>)}
              {booking.collectorName && (<><dt>Collector</dt><dd>{booking.collectorName}</dd></>)}
              <dt>Payment</dt><dd>{payLabel(booking)}</dd>
              <dt>Fee</dt><dd className="num">{money(booking.feePaise)}</dd>
              {booking.platformFeePaise > 0 && (<><dt>Platform fee</dt><dd className="num">{money(booking.platformFeePaise)}</dd></>)}
              {booking.discountPaise > 0 && (<><dt>Discount</dt><dd className="num">−{money(booking.discountPaise)}</dd></>)}
              <dt>Total</dt><dd className="num">{money(booking.totalPaise)}</dd>
              {booking.cancelReason && (<><dt>Cancel reason</dt><dd>{booking.cancelReason}</dd></>)}
              {booking.followUpOfId && (<><dt>Follow-up</dt><dd>Free follow-up visit</dd></>)}
            </dl>
            {actions}
            <Button variant="ghost" onClick={onClose} style={{ marginTop: 'auto' }}>{S.common.close}</Button>
          </>)}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}
