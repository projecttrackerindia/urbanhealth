import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useState, type ReactNode } from 'react';
import { Button, Empty, ErrorState, SkeletonRows } from './ui';
import { S } from '@/strings';

export type { ColumnDef };
type Props<T> = {
  data: T[] | undefined; columns: ColumnDef<T, any>[]; loading?: boolean; error?: unknown; onRetry?: () => void;
  empty?: ReactNode; onRowClick?: (row: T) => void; footer?: ReactNode; caption: string; plain?: boolean; rowKey?: (r: T) => string; maxHeight?: string;
};
/** Real <table> with sticky header, sortable headers, loading / empty / error states. */
export function DataTable<T>({ data, columns, loading, error, onRetry, empty, onRowClick, footer, caption, plain, rowKey, maxHeight }: Props<T>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({ data: data ?? [], columns, state: { sorting }, onSortingChange: setSorting, getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getRowId: rowKey ? (r) => rowKey(r) : undefined });
  return (
    <div className={`table-wrap ${plain ? 'plain' : ''}`} style={maxHeight ? { maxHeight } : undefined} aria-busy={loading || undefined}>
      {loading ? <SkeletonRows /> : error ? <ErrorState error={error} onRetry={onRetry} /> : (
        <table className="dt">
          <caption className="sr-only">{caption}</caption>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const sortable = h.column.getCanSort() && (h.column.columnDef.enableSorting ?? false);
                  const dir = h.column.getIsSorted();
                  const meta = h.column.columnDef.meta as { right?: boolean } | undefined;
                  return (
                    <th key={h.id} scope="col" className={`${sortable ? 'sortable' : ''} ${meta?.right ? 'r' : ''}`} aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}>
                      {h.isPlaceholder ? null : sortable ? (
                        <button onClick={h.column.getToggleSortingHandler()}>{flexRender(h.column.columnDef.header, h.getContext())}<span aria-hidden="true">{dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : '↕'}</span></button>
                      ) : flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr><td colSpan={columns.length}>{empty ?? <Empty />}</td></tr>
            ) : table.getRowModel().rows.map((r) => (
              <tr key={r.id} className={onRowClick ? 'clickable' : undefined} onClick={onRowClick ? () => onRowClick(r.original) : undefined}>
                {r.getVisibleCells().map((c, i) => {
                  const meta = c.column.columnDef.meta as { right?: boolean } | undefined;
                  const content = flexRender(c.column.columnDef.cell, c.getContext());
                  return i === 0 ? <th key={c.id} scope="row" className={meta?.right ? 'r' : undefined}>{content}</th> : <td key={c.id} className={meta?.right ? 'r' : undefined}>{content}</td>;
                })}
              </tr>
            ))}
          </tbody>
          {footer && <tfoot>{footer}</tfoot>}
        </table>
      )}
    </div>
  );
}

export function Pager({ hasPrev, hasNext, onPrev, onNext, total, shown }: { hasPrev: boolean; hasNext: boolean; onPrev: () => void; onNext: () => void; total?: number; shown: number }) {
  return (
    <nav className="pager" aria-label="Pagination">
      <span>{total != null ? S.common.showing(shown, total) : ''}</span>
      <span className="row">
        <Button size="sm" variant="ghost" disabled={!hasPrev} onClick={onPrev}>‹ {S.common.prev}</Button>
        <Button size="sm" variant="ghost" disabled={!hasNext} onClick={onNext}>{S.common.next} ›</Button>
      </span>
    </nav>
  );
}
