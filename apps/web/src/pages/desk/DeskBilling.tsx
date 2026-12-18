import { useQuery } from '@tanstack/react-query';
import { STATUS_LABEL, type BookingStatus } from '@uh/shared';
import { desk } from '@/api/endpoints';
import type { WDeskBilling } from '@/api/wire';
import { DataTable, type ColumnDef } from '@/components/DataTable';
import { Button, Chip, ErrorState, Field, Input, Kpi, PageHeader, PageSkeleton, StatusChip } from '@/components/ui';
import { downloadText, toCsv } from '@/lib/csv';
import { istToUtc, longDay, money, time, todayYmd } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

type Row = WDeskBilling['items'][number];
const METHOD: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card' };
const payCell = (r: Row) => r.payMode === 'online' ? <Chip tone="info">Paid in app</Chip>
  : r.paid ? <Chip tone="ok">{METHOD[r.method ?? 'cash']}</Chip>
  : r.totalPaise === 0 ? <Chip>Free follow-up</Chip>
  : r.status === 'no_show' ? <Chip>Not collected · missed</Chip> : <Chip tone="warn">To collect</Chip>;
const cols: ColumnDef<Row, any>[] = [
  { header: 'Time', accessorKey: 'startsAt', enableSorting: true, cell: (c) => <span className="num">{time(c.getValue())}</span> },
  { header: 'Booking', accessorKey: 'code' },
  { header: 'Patient', accessorKey: 'patientName', enableSorting: true },
  { header: 'Doctor', accessorKey: 'providerName' },
  { header: 'Status', accessorKey: 'status', cell: (c) => <StatusChip status={c.getValue() as BookingStatus} /> },
  { header: 'Payment', id: 'pay', cell: (c) => payCell(c.row.original) },
  { header: 'Amount', accessorKey: 'totalPaise', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
];

/** Pay-at-clinic money for a day (GET /desk/billing): collected by cash / UPI / card, and what is still to collect. */
export function DeskBilling() {
  const [{ date }, setF] = useUrlState({ date: todayYmd() });
  const q = useQuery({ queryKey: ['desk', 'billing', date], queryFn: () => desk.billing(date), refetchInterval: 30_000 });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data.totals;
  const exportCsv = () => downloadText(`desk-collections-${date}.csv`, toCsv([['time_ist', 'booking', 'patient', 'doctor', 'status', 'pay_mode', 'paid', 'method', 'amount_inr'],
    ...q.data.items.map((r) => [time(r.startsAt), r.code, r.patientName, r.providerName ?? '', STATUS_LABEL[r.status as BookingStatus] ?? r.status, r.payMode, r.paid ? 'yes' : 'no', r.method ?? '', (r.totalPaise / 100).toFixed(2)])]));
  return (
    <div className="stack-lg">
      <PageHeader title="Billing" sub={`Collections at the desk · ${longDay(istToUtc(date, '12:00'))}`}
        actions={<>
          <Field label="Date" srLabel>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setF({ date: e.target.value || todayYmd() })} style={{ width: 170, background: '#fff', boxShadow: 'none' }} />}</Field>
          <Button onClick={exportCsv} disabled={!q.data.items.length}>Export CSV</Button>
        </>} />
      <div className="grid-4">
        <Kpi label="Collected at desk" value={money(t.collectedPaise)} tone="green" />
        <Kpi label="Cash" value={money(t.cashPaise)} />
        <Kpi label="UPI · Card" value={`${money(t.upiPaise)} · ${money(t.cardPaise)}`} />
        <Kpi label="Still to collect" value={money(t.pendingPaise)} tone={t.pendingPaise ? 'warn' : undefined} />
      </div>
      <DataTable caption="Collections" data={q.data.items} columns={cols} rowKey={(r) => r.bookingId}
        empty={<div className="empty"><h3>No clinic visits on this day</h3></div>}
        footer={q.data.items.length ? <tr><th scope="row" colSpan={6}>Total collected at desk · paid in app {money(t.onlinePaise)}</th><td className="r num">{money(t.collectedPaise)}</td></tr> : undefined} />
      <div className="note">Money is collected when you check a patient in. Hand over cash to accounts at the end of the day; UPI and card settle to the hospital's account directly.</div>
    </div>
  );
}
