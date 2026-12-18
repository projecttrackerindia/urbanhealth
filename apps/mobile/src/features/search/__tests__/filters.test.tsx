import { act, renderHook } from '@testing-library/react-native';
import { useDebounced } from '@/lib/useDebounced';
import { activeFilterCount, chipModels, clearFilters, defaultFilters, toSearchParams, toggleMode, toggleToday } from '../filters';

describe('search filters → GET /search params', () => {
  it('sends only type for the default state', () => {
    expect(toSearchParams(defaultFilters())).toEqual({ type: 'doctor' });
  });
  it('maps every filter and trims the query', () => {
    const f = defaultFilters({ q: '  anil ', specialty: 'heart', mode: 'video', gender: 'female', language: 'ml', feeMax: 50000, availableToday: true, sort: 'fee' });
    expect(toSearchParams(f)).toEqual({ type: 'doctor', q: 'anil', specialty: 'heart', mode: 'video', gender: 'female', language: 'ml', feeMax: 50000, availableToday: true, sort: 'fee' });
  });
  it('clinic and video are mutually exclusive and toggle off', () => {
    let f = toggleMode(defaultFilters(), 'video');
    expect(f.mode).toBe('video');
    f = toggleMode(f, 'clinic');
    expect(f.mode).toBe('clinic');
    expect(toggleMode(f, 'clinic').mode).toBeUndefined();
  });
  it('counts active filters and clears them but keeps the query', () => {
    const f = toggleToday(defaultFilters({ q: 'kurian', gender: 'male', sort: 'rating' }));
    expect(activeFilterCount(f)).toBe(3);
    expect(clearFilters(f)).toEqual(defaultFilters({ q: 'kurian' }));
  });
  it('builds chip labels and selection for the horizontal chip row', () => {
    const chips = chipModels(defaultFilters({ availableToday: true, feeMax: 50000, specialty: 'heart' }), 'Heart');
    expect(chips.map((c) => c.key)).toEqual(['today', 'video', 'clinic', 'specialty', 'fee', 'language', 'gender', 'sort']);
    expect(chips.find((c) => c.key === 'today')).toMatchObject({ label: 'Today ✓', selected: true });
    expect(chips.find((c) => c.key === 'fee')).toMatchObject({ label: 'Up to ₹500', selected: true });
    expect(chips.find((c) => c.key === 'specialty')?.label).toBe('Heart');
    expect(chipModels(defaultFilters({ language: 'kn' })).find((c) => c.key === 'language')?.label).toBe('Kannada');
  });
  it('dietitian search has no speciality chip', () => {
    expect(chipModels(defaultFilters({ type: 'diet' })).some((c) => c.key === 'specialty')).toBe(false);
  });
});

describe('useDebounced', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  it('only emits after the user stops typing', async () => {
    const { result, rerender } = await renderHook(({ v }: { v: string }) => useDebounced(v, 350), { initialProps: { v: '' } });
    await rerender({ v: 'a' });
    await rerender({ v: 'an' });
    await act(async () => { jest.advanceTimersByTime(200); });
    expect(result.current).toBe('');
    await rerender({ v: 'ani' });
    await act(async () => { jest.advanceTimersByTime(349); });
    expect(result.current).toBe('');
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(result.current).toBe('ani');
  });
});
