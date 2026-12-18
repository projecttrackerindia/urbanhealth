import { z } from 'zod';

export const Page = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** Cursor pagination over id-ordered results (fetch limit+1). */
export function paginate<T extends { id: string }>(rows: T[], limit: number) {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  return { items, nextCursor: more ? items[items.length - 1]!.id : null };
}

export function cursorArgs(cursor: string | undefined, limit: number): { cursor?: { id: string }; skip?: number; take: number } {
  return cursor ? { cursor: { id: cursor }, skip: 1, take: limit + 1 } : { take: limit + 1 };
}

export const IdParam = z.object({ id: z.string().min(1) });
export const Ok = z.object({ ok: z.literal(true) });

export function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n') + '\n';
}
