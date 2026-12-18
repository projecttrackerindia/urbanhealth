import { DEFAULTS, partnerSplit } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { Settlement } from '@/api/types';
import { can } from '@/lib/perm';
import { settlementLine } from '@/lib/settlement';
import { financialYear, gstr8Csv, gstr8Rows, invoiceFor, invoicesHtml, tdsCsv, tdsRows } from '@/lib/tax';
import { EMAIL, freshMock, signInAs } from './helpers';

const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

describe('tax exports', () => {
  it('financial year runs April to March', () => {
    expect(financialYear('2026-12-13')).toBe('2026-27');
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2027-04-01')).toBe('2027-28');
    expect(financialYear('2099-06-01')).toBe('2099-00');
  });

  it('are finance and super only', () => {
    expect(can('uh_finance', 'settlements.tax')).toBe(true);
    expect(can('uh_super', 'settlements.tax')).toBe(true);
    expect(can('uh_ops', 'settlements.tax')).toBe(false);
    expect(can('uh_support', 'settlements.tax')).toBe(false);
  });

  it('GSTR-8, TDS and invoice totals tie to the settlement lines', async () => {
    freshMock();
    await signInAs(EMAIL.finance);
    const { items, totals } = await api.settlements.list();
    const g = gstr8Rows(items);
    expect(sum(g, (r) => r.grossPaise)).toBe(totals.grossPaise);
    expect(sum(g, (r) => r.returnsPaise)).toBe(totals.refundsPaise);
    expect(sum(g, (r) => r.tcsPaise)).toBe(totals.tcsPaise);
    expect(g.every((r) => r.exempt && r.netTaxablePaise === 0 && r.tcsPaise === 0)).toBe(true); // healthcare is exempt (§6)
    expect(g.every((r) => /^\d{2}[A-Z0-9]{13}$/.test(r.gstin))).toBe(true);

    const t = tdsRows(items);
    expect(sum(t, (r) => r.tdsPaise)).toBe(totals.tdsPaise);
    expect(t.every((r) => r.rateBps === DEFAULTS.tdsBps && /^[A-Z]{5}\d{4}[A-Z]$/.test(r.pan))).toBe(true);

    const inv = items.map(invoiceFor);
    expect(sum(inv, (i) => i.taxablePaise)).toBe(totals.commissionPaise);
    expect(sum(inv, (i) => i.gstPaise)).toBe(totals.gstPaise);
    for (const i of inv) {
      expect(i.cgstPaise + i.sgstPaise + i.igstPaise).toBe(i.gstPaise);
      expect(i.totalPaise).toBe(i.taxablePaise + i.gstPaise);
    }

    const csvTotal = gstr8Csv(items).trim().split('\r\n').pop()!.split(',');
    expect(csvTotal[2]).toBe('TOTAL');
    expect(csvTotal[4]).toBe((totals.grossPaise / 100).toFixed(2));
    const tdsTotal = tdsCsv(items).trim().split('\r\n').pop()!.split(',');
    expect(tdsTotal[6]).toBe((totals.tdsPaise / 100).toFixed(2));
  });

  it('invoice numbers are unique and sequential per financial year, and survive a re-run', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.finance);
    const nums = db.settlements.map((s) => s.invoiceNo);
    expect(new Set(nums).size).toBe(nums.length);
    const fy = financialYear(db.settlements[0].periodTo);
    const seqs = db.settlements.filter((s) => financialYear(s.periodTo) === fy).map((s) => Number(s.invoiceNo.split('/').pop())).sort((a, b) => a - b);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    expect(nums[0]).toMatch(/^UH\/CI\/\d{4}-\d{2}\/\d{4}$/);
    const p = await api.settlements.list();
    const before = p.items.map((s) => s.invoiceNo);
    const after = (await api.settlements.run(p.periodFrom, p.periodTo)).items.map((s) => s.invoiceNo);
    expect(after).toEqual(before);
  });

  it('a taxable supply gets TCS at 0.5% of net taxable via partnerSplit', () => {
    const items = [{ feePaise: 100000, taxable: true }, { feePaise: 50000, taxable: false }];
    const line = settlementLine(items, 1000, DEFAULTS.tdsBps, 0);
    expect(line.tcsPaise).toBe(partnerSplit(100000, { taxable: true }).tcs);
    expect(line.tcsPaise).toBe(500);
    const s = { ...line, hospitalName: 'X', gstin: '32AAAAA0000A1Z5', pan: 'AAAAA0000A', taxablePaise: 100000, taxableRefundsPaise: 10000, periodFrom: '2026-12-07', periodTo: '2026-12-13', invoiceNo: 'UH/CI/2026-27/0001' } as Settlement;
    const [r] = gstr8Rows([s]);
    expect(r).toMatchObject({ exempt: false, netTaxablePaise: 90000, tcsPaise: 500 });
  });

  it('printable invoices escape partner text and break pages', () => {
    const s = { hospitalName: '<script>x</script>', gstin: '', pan: '', periodFrom: '2026-12-07', periodTo: '2026-12-13', bookings: 1, commissionPaise: 10000, gstPaise: 1800, invoiceNo: 'UH/CI/2026-27/0009' } as Settlement;
    const html = invoicesHtml([invoiceFor(s), invoiceFor(s)]);
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('page-break-after:always');
    expect(html).toContain('UH/CI/2026-27/0009');
    expect(html).toContain('₹118');
  });
});
