import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Filters live in the URL (shareable, back-button friendly). Changing a filter resets the cursor. */
export function useUrlState<K extends string>(defaults: Record<K, string>) {
  const [sp, setSp] = useSearchParams();
  const values = useMemo(() => {
    const o = {} as Record<K, string>;
    for (const k of Object.keys(defaults) as K[]) o[k] = sp.get(k) ?? defaults[k];
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp]);
  const set = useCallback((patch: Partial<Record<K | 'cursor' | 'prev', string>>, keepCursor = false) => {
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      if (!keepCursor) { n.delete('cursor'); n.delete('prev'); }
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '' || v === (defaults as Record<string, string>)[k]) n.delete(k); else n.set(k, v as string);
      }
      return n;
    }, { replace: true });
  }, [setSp, defaults]);
  return [values, set] as const;
}

/** Cursor pagination synced to ?cursor=&prev= (prev is a stack of earlier cursors). */
export function useCursor() {
  const [sp, setSp] = useSearchParams();
  const cursor = sp.get('cursor') ?? '';
  const stack = (sp.get('prev') ?? '').split('.').filter((x) => x !== '');
  const go = (n: URLSearchParams) => setSp(n);
  return {
    cursor,
    hasPrev: !!cursor,
    next: (nextCursor: string) => { const n = new URLSearchParams(sp); n.set('prev', [...stack, cursor || '0'].join('.')); n.set('cursor', nextCursor); go(n); },
    prev: () => {
      const n = new URLSearchParams(sp); const s = [...stack]; const c = s.pop();
      if (c && c !== '0') n.set('cursor', c); else n.delete('cursor');
      if (s.length) n.set('prev', s.join('.')); else n.delete('prev');
      go(n);
    },
  };
}
