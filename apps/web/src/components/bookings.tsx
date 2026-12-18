// Booking widgets shared by hospital, desk, doctor and lab screens.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { AffectedBooking, Booking, Slot } from '@/api/types';
import { catalog } from '@/api/endpoints';
import { dateShort, time, todayYmd, shiftYmd, fmt } from '@/lib/format';
import { S } from '@/strings';
import { Button, Dialog, Empty, ErrorState, Field, Input, SkeletonRows, StatusChip } from './ui';

export const modeLabel = (b: Pick<Booking, 'mode'>) => S.modes[b.mode];
export const what = (b: Booking) => (b.type === 'lab' ? (b.testNames ?? []).join(', ') || 'Lab test' : b.providerName ?? '—');
export const payLabel = (b: Booking) =>
  b.totalPaise === 0 ? 'Free follow-up' : b.payMode === 'at_clinic' ? (b.paid ? `Paid at desk · ${b.paymentMethod ?? 'cash'}` : 'Pay at clinic') : b.paid ? `Paid · ${b.paymentMethod ?? 'online'}` : b.status === 'payment_failed' ? 'Failed' : 'Awaiting payment';

/** The 409 `affected_bookings` dialog: list the patients, then cancel+refund or go back. */
export function AffectedBookingsDialog({ bookings, open, onOpenChange, onApply, applying }: { bookings: AffectedBooking[]; open: boolean; onOpenChange: (o: boolean) => void; onApply: () => void; applying?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title={S.affected.title(bookings.length)} description={S.affected.body}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>{S.affected.keep}</Button><Button variant="danger" loading={applying} onClick={onApply}>{S.affected.apply(bookings.length)}</Button></>}>
      <div className="table-wrap inner" style={{ maxHeight: 320 }}>
        <table className="dt">
          <caption className="sr-only">Affected bookings</caption>
          <thead><tr><th scope="col">Booking</th><th scope="col">Patient</th><th scope="col">When</th><th scope="col">Mode</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {bookings.map((b) => (
              <tr key={b.id}><th scope="row">{b.code}</th><td>{b.patientName}</td><td className="nowrap">{dateShort(b.startsAt)} · {time(b.startsAt)}</td><td>{S.modes[b.mode as keyof typeof S.modes] ?? b.mode}</td>
                <td><StatusChip status={b.status} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}

/** Pick a free slot of a provider on a day (uses GET /providers/:id/slots). */
export function SlotPicker({ providerId, mode, value, onChange, emptyAction }: { providerId: string; mode: 'clinic' | 'video'; value: string | null; onChange: (s: Slot) => void; emptyAction?: (day: string) => React.ReactNode }) {
  const [day, setDay] = useState(todayYmd());
  const q = useQuery({ queryKey: ['slots', providerId, day, mode], queryFn: () => catalog.slots(providerId, day, mode), enabled: !!providerId, staleTime: 0, refetchOnMount: 'always' });
  return (
    <div className="stack-sm">
      <div className="row-wrap">
        {[0, 1, 2, 3].map((d) => {
          const y = shiftYmd(todayYmd(), d);
          return <Button key={y} size="sm" variant={y === day ? 'dark' : 'ghost'} aria-pressed={y === day} onClick={() => setDay(y)}>{d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : fmt(`${y}T12:00:00+05:30`, 'EEE d')}</Button>;
        })}
        <Field label="Other date" srLabel>{(id) => <Input id={id} type="date" className="sm" style={{ width: 160 }} value={day} min={todayYmd()} onChange={(e) => e.target.value && setDay(e.target.value)} />}</Field>
      </div>
      {!providerId ? <div className="note">Pick a doctor first.</div> : q.isPending ? <SkeletonRows rows={2} h={36} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data.length ? <Empty title="No free slots on this day" icon="⏱" action={emptyAction?.(day)} /> : (
        <div className="row-wrap" role="radiogroup" aria-label="Free slots">
          {q.data.map((s) => (
            <Button key={s.startsAt} size="sm" role="radio" aria-checked={value === s.startsAt} variant={value === s.startsAt ? 'primary' : 'ghost'} onClick={() => onChange(s)}>{time(s.startsAt)}</Button>
          ))}
        </div>
      )}
    </div>
  );
}
