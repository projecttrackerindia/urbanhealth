import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type Tone = 'info' | 'ok' | 'bad';
type Toast = { id: number; text: string; tone: Tone };
const Ctx = createContext<(text: string, tone?: Tone) => void>(() => {});
let n = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const dismiss = (id: number) => setItems((x) => x.filter((t) => t.id !== id));
  const push = useCallback((text: string, tone: Tone = 'ok') => {
    const id = ++n;
    // Phones: one compact toast at a time (newest replaces older), 3 s.
    const narrow = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;
    setItems((x) => (narrow ? [{ id, text, tone }] : [...x.slice(-3), { id, text, tone }]));
    setTimeout(() => dismiss(id), narrow ? 3000 : tone === 'bad' ? 8000 : 6000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span>{t.text}</span>
            <button aria-label="Dismiss" onClick={() => dismiss(t.id)}>×</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useToast = () => {
  const push = useContext(Ctx);
  return useMemo(() => ({ ok: (t: string) => push(t, 'ok'), info: (t: string) => push(t, 'info'), error: (t: string) => push(t, 'bad') }), [push]);
};
