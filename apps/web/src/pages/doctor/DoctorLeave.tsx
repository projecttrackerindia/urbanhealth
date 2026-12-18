import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { doctor } from '@/api/endpoints';
import { isApiError } from '@/api/http';
import type { AffectedBooking } from '@/api/types';
import { AffectedBookingsDialog } from '@/components/bookings';
import { LeaveDialog, type LeaveInput } from '@/components/LeaveDialog';
import { Button, Card, PageHeader, errorText } from '@/components/ui';
import { useToast } from '@/components/toast';
import { dateTime } from '@/lib/format';

export function DoctorLeave() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [affected, setAffected] = useState<{ v: LeaveInput; bookings: AffectedBooking[] } | null>(null);
  const [done, setDone] = useState<{ from: string; to: string; cancelled: number }[]>([]);
  const m = useMutation({
    mutationFn: ({ v, apply }: { v: LeaveInput; apply: boolean }) => doctor.leave(v, apply),
    onSuccess: (r) => {
      setAffected(null); setOpen(false); setDone((d) => [{ from: r.leave.from, to: r.leave.to, cancelled: r.cancelled }, ...d]);
      toast.ok(r.cancelled ? `Leave added. ${r.cancelled} patient(s) told on WhatsApp and refunded.` : 'Leave added');
      void qc.invalidateQueries({ queryKey: ['doctor'] });
    },
    onError: (e, vars) => {
      if (isApiError(e) && e.status === 409 && e.code === 'affected_bookings') { setOpen(false); setAffected({ v: vars.v, bookings: (e.details as { bookings: AffectedBooking[] }).bookings }); }
      else toast.error(errorText(e));
    },
  });
  return (
    <div className="stack-lg">
      <PageHeader title="Leave" sub="Block time off. If patients are booked in that time you see them first; they are told on WhatsApp and refunded in full." actions={<Button variant="primary" onClick={() => setOpen(true)}>+ Add leave</Button>} />
      <Card title="Added in this session">
        {!done.length ? <div className="muted strong">No leave added yet. Your hospital admin can see and edit all leave.</div> : done.map((d, i) => (
          <div key={i} className="kv"><span>{dateTime(d.from)} → {dateTime(d.to)}</span><span>{d.cancelled} cancelled</span></div>
        ))}
      </Card>
      <LeaveDialog open={open} onOpenChange={setOpen} busy={m.isPending && !affected} onSubmit={(v) => m.mutate({ v, apply: false })} title="Add leave" />
      <AffectedBookingsDialog open={!!affected} onOpenChange={(o) => !o && setAffected(null)} bookings={affected?.bookings ?? []} applying={m.isPending}
        onApply={() => affected && m.mutate({ v: affected.v, apply: true })} />
    </div>
  );
}
