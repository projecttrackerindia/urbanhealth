import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { doctor } from '@/api/endpoints';
import { LeaveDialog, type LeaveInput } from '@/components/LeaveDialog';
import { Button, Card, ConfirmDialog, PageHeader, errorText } from '@/components/ui';
import { useToast } from '@/components/toast';
import { dateTime } from '@/lib/format';

export function DoctorLeave() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<LeaveInput | null>(null);
  const [done, setDone] = useState<{ from: string; to: string; cancelled: number }[]>([]);
  const m = useMutation({
    mutationFn: (v: LeaveInput) => doctor.leave(v),
    onSuccess: (r) => {
      setPending(null); setDone((d) => [{ from: r.leave.from, to: r.leave.to, cancelled: r.cancelled }, ...d]);
      toast.ok(r.cancelled ? `Leave added. ${r.cancelled} patient(s) told on WhatsApp and refunded.` : 'Leave added');
      void qc.invalidateQueries({ queryKey: ['doctor'] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <div className="stack-lg">
      <PageHeader title="Leave" sub="Block time off. Patients booked in that time are cancelled, told on WhatsApp and refunded in full." actions={<Button variant="primary" onClick={() => setOpen(true)}>+ Add leave</Button>} />
      <Card title="Added in this session">
        {!done.length ? <div className="muted strong">No leave added yet. Your hospital admin can see and edit all leave.</div> : done.map((d, i) => (
          <div key={i} className="kv"><span>{dateTime(d.from)} → {dateTime(d.to)}</span><span>{d.cancelled} cancelled</span></div>
        ))}
      </Card>
      <LeaveDialog open={open} onOpenChange={setOpen} onSubmit={(v) => { setOpen(false); setPending(v); }} title="Add leave" />
      <ConfirmDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)} danger loading={m.isPending} confirmLabel="Add leave and cancel bookings"
        title="Cancel bookings in this period?" description={pending ? `Any patient booked between ${dateTime(pending.from)} and ${dateTime(pending.to)} is cancelled as a clinic cancellation and refunded in full. This cannot be undone.` : ''}
        onConfirm={() => pending && m.mutate(pending)} />
    </div>
  );
}
