import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { BOOKING_STATUSES } from '@uh/shared';
import { hospital } from '@/api/endpoints';
import type { Booking } from '@/api/types';
import { BookingDrawer } from '@/components/BookingDrawer';
import { modeLabel, payLabel, what } from '@/components/bookings';
import { DataTable, Pager, type ColumnDef } from '@/components/DataTable';
import { Button, Field, Input, PageHeader, Select, StatusChip } from '@/components/ui';
import { toCsv, downloadText } from '@/lib/csv';
import { dateShort, money, statusLabel, time, todayYmd, ymd } from '@/lib/format';
import { useCursor, useUrlState } from '@/lib/useUrlState';

const cols: ColumnDef<Booking, any>[] = [
  { header: 'ID', accessorKey: 'code', enableSorting: true },
  { header: 'Patient', id: 'patient', accessorFn: (b) => b.patient.name, enableSorting: true },
  { header: 'Doctor or test', id: 'what', accessorFn: (b) => `${what(b)} · ${modeLabel(b).toLowerCase()}` },
  { header: 'Date', id: 'date', accessorFn: (b) => b.startsAt, enableSorting: true, cell: (c) => <span className="nowrap num">{dateShort(c.getValue())} · {time(c.getValue())}</span> },
  { header: 'Payment', id: 'pay', cell: (c) => <span className="nowrap">{payLabel(c.row.original)}</span> },
  { header: 'Total', accessorKey: 'totalPaise', meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
  { header: 'Status', accessorKey: 'status', cell: (c) => <StatusChip status={c.getValue()} /> },
];

export function HospitalBookings() {
  const [f, setF] = useUrlState({ q: '', date: todayYmd(), status: '', type: '', providerId: '' });
  const cur = useCursor();
  const [open, setOpen] = useState<Booking | null>(null);
  const providers = useQuery({ queryKey: ['hospital', 'providers', 'all'], queryFn: () => hospital.providers({ limit: 200 }) });
  const q = useQuery({ queryKey: ['hospital', 'bookings', f, cur.cursor], queryFn: () => hospital.bookings({ ...f, date: f.date === 'any' ? '' : f.date, cursor: cur.cursor, limit: 25 }), placeholderData: (p) => p });
  const exportCsv = () => {
    const rows = q.data?.items ?? [];
    downloadText(`bookings-${f.date || 'all'}.csv`, toCsv([['code', 'patient', 'what', 'mode', 'starts_at_ist', 'status', 'payment', 'total_inr'],
      ...rows.map((b) => [b.code, b.patient.name, what(b), b.mode, `${ymd(b.startsAt)} ${time(b.startsAt)}`, statusLabel(b.status), payLabel(b), (b.totalPaise / 100).toFixed(2)])]));
  };
  return (
    <div className="stack-lg">
      <PageHeader title="Bookings" sub={q.data?.total != null ? `${q.data.total} booking${q.data.total === 1 ? '' : 's'}` : undefined} actions={<Button onClick={exportCsv} disabled={!q.data?.items.length}>Export CSV</Button>} />
      <div className="filters on-bg" role="search">
        <Field label="Search" srLabel>{(id) => <Input id={id} type="search" placeholder="Booking ID, patient or phone" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} />}</Field>
        <Field label="Date" srLabel>{(id) => <Input id={id} type="date" value={f.date === 'any' ? '' : f.date} onChange={(e) => setF({ date: e.target.value || 'any' })} style={{ width: 170, flex: 'none' }} />}</Field>
        <Field label="Doctor" srLabel>{(id) => <Select id={id} value={f.providerId} onChange={(e) => setF({ providerId: e.target.value })}><option value="">All doctors</option>{providers.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
        <Field label="Type" srLabel>{(id) => <Select id={id} value={f.type} onChange={(e) => setF({ type: e.target.value })}><option value="">All types</option><option value="doctor">Doctor</option><option value="diet">Dietitian</option><option value="lab">Lab</option></Select>}</Field>
        <Field label="Status" srLabel>{(id) => <Select id={id} value={f.status} onChange={(e) => setF({ status: e.target.value })}><option value="">All statuses</option>{BOOKING_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</Select>}</Field>
        {f.date !== 'any' && <Button size="sm" variant="link" onClick={() => setF({ date: 'any' })}>Any date</Button>}
      </div>
      <DataTable caption="Bookings" data={q.data?.items} columns={cols} loading={q.isPending} error={q.isError ? q.error : undefined} onRetry={() => q.refetch()} onRowClick={setOpen} rowKey={(b) => b.id}
        empty={<div className="empty"><h3>No bookings match these filters</h3></div>} />
      <Pager hasPrev={cur.hasPrev} hasNext={!!q.data?.nextCursor} onPrev={cur.prev} onNext={() => cur.next(q.data!.nextCursor!)} total={q.data?.total} shown={q.data?.items.length ?? 0} />
      <BookingDrawer booking={open} onClose={() => setOpen(null)} />
    </div>
  );
}
