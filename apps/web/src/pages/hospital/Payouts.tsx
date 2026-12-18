import { useMutation, useQuery } from '@tanstack/react-query';
import { hospital } from '@/api/endpoints';
import type { Settlement } from '@/api/types';
import { DataTable, type ColumnDef } from '@/components/DataTable';
import { Button, Card, Chip, ErrorState, Kpi, PageHeader, PageSkeleton, errorText, type Tone } from '@/components/ui';
import { useToast } from '@/components/toast';
import { downloadText } from '@/lib/csv';
import { date, dateShort, money, ymd } from '@/lib/format';

const TONE: Record<Settlement['status'], Tone> = { draft: 'neutral', approved: 'info', paid: 'ok', on_hold: 'warn' };
const LABEL: Record<Settlement['status'], string> = { draft: 'Draft', approved: 'Approved', paid: 'Paid', on_hold: 'On hold' };
const sum = (rows: Settlement[], k: keyof Settlement) => rows.reduce((a, r) => a + (r[k] as number), 0);

export function Payouts() {
  const q = useQuery({ queryKey: ['hospital', 'payouts'], queryFn: hospital.payouts });
  const toast = useToast();
  const dl = useMutation({
    mutationFn: async (s: Settlement) => ({ s, csv: await hospital.statementCsv(s.id) }),
    onSuccess: ({ s, csv }) => { downloadText(`statement-${ymd(s.periodFrom)}.csv`, csv); toast.ok('Statement downloaded'); },
    onError: (e) => toast.error(errorText(e)),
  });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data.settlements;
  const paid = rows.filter((r) => r.status === 'paid');
  const cols: ColumnDef<Settlement, any>[] = [
    { header: 'Week', id: 'wk', accessorFn: (s) => s.periodFrom, cell: (c) => <span className="nowrap">{dateShort(c.row.original.periodFrom)} – {dateShort(c.row.original.periodTo)}</span> },
    { header: 'Bookings', accessorKey: 'bookings', meta: { right: true } },
    { header: 'Fees', accessorKey: 'grossPaise', meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: 'Commission', accessorKey: 'commissionPaise', meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: 'GST on it', accessorKey: 'gstPaise', meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: 'TCS', accessorKey: 'tcsPaise', meta: { right: true }, cell: (c) => <span className="num">{c.getValue() ? money(c.getValue()) : 'Exempt'}</span> },
    { header: 'TDS', accessorKey: 'tdsPaise', meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: 'Refunds', accessorKey: 'refundsPaise', meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: 'Payout', accessorKey: 'netPaise', meta: { right: true }, cell: (c) => <strong className="num">{money(c.getValue())}</strong> },
    { header: 'Status', accessorKey: 'status', cell: (c) => <div className="stack-sm" style={{ gap: 2 }}><Chip tone={TONE[c.row.original.status]}>{LABEL[c.row.original.status]}</Chip>{c.row.original.utr ? <span className="small muted num nowrap">UTR {c.row.original.utr}</span> : c.row.original.status === 'approved' ? <span className="small muted nowrap">Pays Tuesday</span> : null}</div> },
    { header: '', id: 'dl', cell: (c) => <Button size="sm" variant="link" onClick={() => dl.mutate(c.row.original)} loading={dl.isPending && dl.variables?.id === c.row.original.id} aria-label={`Download statement for week of ${dateShort(c.row.original.periodFrom)}`}>CSV</Button> },
  ];
  return (
    <div className="stack-lg">
      <PageHeader title="Payouts" sub="Weekly settlement Monday to Sunday, paid on Tuesday after finance approval" />
      <div className="grid-3">
        <Kpi label="Next payout" value={q.data.next ? money(q.data.next.amountPaise) : '—'} tone="green" />
        <Kpi label="Payout date" value={q.data.next ? date(q.data.next.date) : '—'} />
        <Kpi label="Paid so far" value={money(sum(paid, 'netPaise'))} />
      </div>
      <Card title="Statements">
        <DataTable plain caption="Settlement statements" data={rows} columns={cols} rowKey={(s) => s.id} empty={<div className="empty"><h3>No settlements yet</h3><div>Your first statement appears the Monday after your first completed booking.</div></div>}
          footer={rows.length ? (
            <tr><th scope="row">Total</th><td className="r num">{sum(rows, 'bookings')}</td><td className="r num">{money(sum(rows, 'grossPaise'))}</td><td className="r num">{money(sum(rows, 'commissionPaise'))}</td>
              <td className="r num">{money(sum(rows, 'gstPaise'))}</td><td className="r num">{money(sum(rows, 'tcsPaise'))}</td><td className="r num">{money(sum(rows, 'tdsPaise'))}</td>
              <td className="r num">{money(sum(rows, 'refundsPaise'))}</td><td className="r num">{money(sum(rows, 'netPaise'))}</td><td /><td /></tr>
          ) : undefined} />
        <div className="note">Payout = fees − commission − 18% GST on commission − TDS (s.194-O) − refunds. Consultations and diagnostic tests are exempt healthcare services, so no GST TCS is deducted. Your CA confirms the rules.</div>
      </Card>
    </div>
  );
}
