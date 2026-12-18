// Search filter state → GET /search params (CONTRACT §7). Pure so it is unit-tested.
import type { Gender, SearchParams, SearchSort } from '@/api/types';
import { rupees } from '@uh/shared';
import { t } from '@/strings';
import { languageName } from '@/lib/languages';

export type Filters = {
  q: string;
  type: 'doctor' | 'diet';
  specialty?: string;
  mode?: 'clinic' | 'video';
  gender?: Gender;
  /** ISO 639-1 code, e.g. 'ml'. */
  language?: string;
  feeMax?: number; // paise
  availableToday: boolean;
  sort: SearchSort;
};

export const defaultFilters = (over: Partial<Filters> = {}): Filters => ({ q: '', type: 'doctor', availableToday: false, sort: 'relevance', ...over });

export const FEE_STEPS = [30000, 50000, 80000, 100000];
export { FILTER_LANGUAGES as LANGUAGES } from '@/lib/languages';
export const SORTS: SearchSort[] = ['relevance', 'next_slot', 'distance', 'fee', 'rating'];

export function toSearchParams(f: Filters): SearchParams {
  const p: SearchParams = { type: f.type };
  const q = f.q.trim();
  if (q) p.q = q;
  if (f.specialty) p.specialty = f.specialty;
  if (f.mode) p.mode = f.mode;
  if (f.gender) p.gender = f.gender;
  if (f.language) p.language = f.language;
  if (f.feeMax) p.feeMax = f.feeMax;
  if (f.availableToday) p.availableToday = true;
  if (f.sort !== 'relevance') p.sort = f.sort;
  return p;
}

/** Clinic and Video are mutually exclusive; tapping the active one clears it. */
export const toggleMode = (f: Filters, mode: 'clinic' | 'video'): Filters => ({ ...f, mode: f.mode === mode ? undefined : mode });
export const toggleToday = (f: Filters): Filters => ({ ...f, availableToday: !f.availableToday });

export function activeFilterCount(f: Filters) {
  return [f.specialty, f.mode, f.gender, f.language, f.feeMax, f.availableToday || undefined, f.sort !== 'relevance' || undefined].filter(Boolean).length;
}

export const clearFilters = (f: Filters): Filters => defaultFilters({ q: f.q, type: f.type });

export type ChipModel = { key: string; label: string; selected: boolean; kind: 'toggle' | 'menu' };
export function chipModels(f: Filters, specialtyName?: string): ChipModel[] {
  return [
    { key: 'today', label: f.availableToday ? `${t.search.today} ✓` : t.search.today, selected: f.availableToday, kind: 'toggle' },
    { key: 'video', label: t.search.video, selected: f.mode === 'video', kind: 'toggle' },
    { key: 'clinic', label: t.search.clinic, selected: f.mode === 'clinic', kind: 'toggle' },
    ...(f.type === 'doctor' ? [{ key: 'specialty', label: specialtyName ?? t.search.specialty, selected: !!f.specialty, kind: 'menu' as const }] : []),
    { key: 'fee', label: f.feeMax ? t.search.feeUpTo(rupees(f.feeMax)) : t.search.fee, selected: !!f.feeMax, kind: 'menu' },
    { key: 'language', label: f.language ? languageName(f.language) : t.search.language, selected: !!f.language, kind: 'menu' },
    { key: 'gender', label: f.gender ? t.genders[f.gender] : t.search.gender, selected: !!f.gender, kind: 'menu' },
    { key: 'sort', label: f.sort === 'relevance' ? t.search.sort : t.search.sorts[f.sort], selected: f.sort !== 'relevance', kind: 'menu' },
  ];
}
