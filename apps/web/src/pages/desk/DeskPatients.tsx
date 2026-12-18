import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { desk, hospital } from '@/api/endpoints';
import type { Booking, RecentPatient } from '@/api/types';
import { BookingDrawer } from '@/components/BookingDrawer';
import { modeLabel, what } from '@/components/bookings';
import { DataTable, type ColumnDef } from '@/components/DataTable';
import { Dialog, Empty, ErrorState, Field, Input, PageHeader, SkeletonRows, StatusChip } from '@/components/ui';
import { date, dateShort, maskPhone, time } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

const cols: ColumnDef<RecentPatient, any>[] = [
  { header: 'Patient', accessorKey: 'name', enableSorting: true, cell: (c) => <div className="stack-sm" style={{ gap: 0 }}><span>{c.getValue()}</span><span className="small muted">{[c.row.original.age != null ? `${c.row.original.age} y` : null, c.row.original.gender, c.row.original.relation].filter(Boolean).join(' · ')}</span></div> },
  { header: 'Phone', accessorKey: 'phone', cell: (c) => <span className="num nowrap">{maskPhone(c.getValue())}</span> },
  { header: 'Visits here', accessorKey: 'visits', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{c.getValue()}</span> },
  { header: 'Last visit', accessorKey: 'lastVisitAt', enableSorting: true, cell: (c) => (c.getValue() ? <span className="nowrap">{date(c.getValue())}</span> : '—') },
  { header: 'Next booking', accessorKey: 'nextBookingAt', cell: (c) => (c.getValue() ? <span className="nowrap">{dateShort(c.getValue())} · {time(c.getValue())}</span> : '—') },
];

/** Patients seen at this hospital (GET /desk/patients/recent); open one to see their bookings here. */
export function DeskPatients() {
  const [f, setF] = useUrlState({ q: '' });
  const [open, setOpen] = useState<RecentPatient | null>(null);
  const q = useQuery({ queryKey: ['desk', 'patients', f.q], queryFn: () => desk.recentPatients(f.q), placeholderData: (p) => p });
  return (
    <div className="stack-lg">
      <PageHeader title="Patients" sub="People who have booked at your hospital. Other family members stay private until the account holder shares them." />
      <div className="filters on-bg" role="search">
        <Field label="Find a patient" srLabel>{(id) => <Input id={id} type="search" placeholder="Name or phone number" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} />}</Field>
      </div>
      <DataTable caption="Patients" data={q.data} columns={cols} loading={q.isPending} error={q.isError ? q.error : undefined} onRetry={() => q.refetch()} onRowClick={setOpen} rowKey={(p) => p.id}
        empty={<Empty title={f.q ? 'No patient matches' : 'No patients yet'} icon="👤" />} />
      {open && <PatientDialog patient={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PatientDialog({ patient, onClose }: { patient: RecentPatient; onClose: () => void }) {
  const [view, setView] = useState<Booking | null>(null);
  // Bookings here for this patient: search by the account phone, then keep this patient's rows.
  const digits = (patient.phone ?? '').replace(/\D/g, '').slice(-10);
  const q = useQuery({ queryKey: ['desk', 'patient-bookings', patient.id], queryFn: () => hospital.bookings({ q: digits || patient.name, limit: 100 }) });
  const rows = (q.data?.items ?? []).filter((b) => b.patient.id === patient.id);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={patient.name} description={`${maskPhone(patient.phone)} · ${patient.visits} visit${patient.visits === 1 ? '' : 's'} here`}>
      {q.isPending ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !rows.length ? <Empty title="No bookings found" /> : (
        <div className="table-wrap inner" style={{ maxHeight: 380 }}>
          <table className="dt"><caption className="sr-only">Bookings of {patient.name}</caption>
            <thead><tr><th scope="col">Booking</th><th scope="col">When</th><th scope="col">With</th><th scope="col">Mode</th><th scope="col">Status</th></tr></thead>
            <tbody>{rows.map((b) => (
              <tr key={b.id} className="clickable" onClick={() => setView(b)}><th scope="row">{b.code}</th><td className="nowrap">{dateShort(b.startsAt)} · {time(b.startsAt)}</td><td>{what(b)}</td><td>{modeLabel(b)}</td><td><StatusChip status={b.status} /></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <BookingDrawer booking={view} onClose={() => setView(null)} />
    </Dialog>
  );
}
