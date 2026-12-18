import * as RD from '@radix-ui/react-dialog';
import { forwardRef, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import type { BookingStatus } from '@uh/shared';
import { isApiError } from '@/api/http';
import { statusLabel } from '@/lib/format';
import { S } from '@/strings';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'dark' | 'success' | 'danger' | 'ghost' | 'outline' | 'link' | 'default'; size?: 'sm' | 'lg'; block?: boolean; loading?: boolean };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = 'default', size, block, loading, className = '', children, disabled, type = 'button', ...rest }, ref) {
  const cls = ['btn', variant !== 'default' && variant, size, block && 'block', className].filter(Boolean).join(' ');
  return <button ref={ref} type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{loading ? S.common.working : children}</button>;
});

export type Tone = 'ok' | 'warn' | 'info' | 'bad' | 'neutral' | 'violet';
export const Chip = ({ tone = 'neutral', children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) => <span className={`chip ${tone === 'neutral' ? '' : tone}${dot ? ' dot' : ''}`}>{children}</span>;

const STATUS_TONE: Record<BookingStatus, Tone> = {
  pending_payment: 'warn', payment_failed: 'bad', confirmed: 'info', checked_in: 'violet', with_doctor: 'ok', waiting_room: 'violet', in_call: 'ok', completed: 'neutral',
  collector_assigned: 'info', collector_on_way: 'violet', collector_arrived: 'violet', sample_collected: 'ok', processing: 'warn', report_ready: 'neutral', sample_rejected: 'bad',
  cancelled_by_patient: 'bad', cancelled_by_clinic: 'bad', no_show: 'warn', rescheduled: 'neutral',
};
export const StatusChip = ({ status }: { status: BookingStatus }) => <Chip tone={STATUS_TONE[status]}>{statusLabel(status)}</Chip>;

export const Card = ({ title, action, children, className = '', ...rest }: { title?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string } & Omit<React.HTMLAttributes<HTMLElement>, 'title'>) => (
  <section className={`card ${className}`} {...rest}>
    {(title || action) && <div className="card-head">{typeof title === 'string' ? <h2>{title}</h2> : title}{action}</div>}
    {children}
  </section>
);
export const Kpi = ({ label, value, tone }: { label: string; value: ReactNode; tone?: 'warn' | 'blue' | 'green' }) => (
  <div className={`kpi ${tone === 'warn' ? 'warn' : ''}`}><div className="label">{label}</div><div className={`value ${tone && tone !== 'warn' ? tone : ''}`}>{value}</div></div>
);
export const PageHeader = ({ title, sub, actions, crumbs }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; crumbs?: ReactNode }) => (
  <header className="stack-sm">
    {crumbs && <nav className="crumbs" aria-label="Breadcrumb">{crumbs}</nav>}
    <div className="page-head">
      <div className="stack-sm" style={{ gap: 2 }}><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>
      {actions && <div className="row-wrap">{actions}</div>}
    </div>
  </header>
);

// ---------- Form fields
type FieldProps = { label: string; error?: string; hint?: ReactNode; children: (id: string, describedBy?: string) => ReactNode; srLabel?: boolean };
export function Field({ label, error, hint, children, srLabel }: FieldProps) {
  const id = useId();
  const d = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label htmlFor={id} className={srLabel ? 'sr-only' : undefined}>{label}</label>
      {children(id, d)}
      {error ? <div className="err" id={`${id}-err`} role="alert">{error}</div> : hint ? <div className="hint" id={`${id}-hint`}>{hint}</div> : null}
    </div>
  );
}
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ invalid, className = '', ...p }, ref) {
  return <input ref={ref} className={`input ${className}`} aria-invalid={invalid || undefined} {...p} />;
});
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(function Select({ invalid, className = '', ...p }, ref) {
  return <select ref={ref} className={`select ${className}`} aria-invalid={invalid || undefined} {...p} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ invalid, className = '', ...p }, ref) {
  return <textarea ref={ref} className={`textarea ${className}`} aria-invalid={invalid || undefined} {...p} />;
});
export const Checkbox = ({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) => (
  <label className="check"><input type="checkbox" {...p} />{label}</label>
);
export function Segmented<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: { value: V; label: string }[]; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

// ---------- States
export const Skeleton = ({ h = 16, w = '100%', r }: { h?: number; w?: number | string; r?: number }) => <div className="skeleton" style={{ height: h, width: w, borderRadius: r }} aria-hidden="true" />;
export const SkeletonRows = ({ rows = 6, h = 40 }: { rows?: number; h?: number }) => (
  <div className="stack-sm" role="status" aria-busy="true" aria-label={S.common.loading} data-testid="loading" style={{ padding: 12 }}>
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} h={h} />)}
    <span className="sr-only">{S.common.loading}</span>
  </div>
);
export const PageSkeleton = () => (
  <div className="stack-lg" role="status" aria-busy="true" aria-label={S.common.loading} data-testid="loading">
    <Skeleton h={34} w={280} />
    <div className="grid-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={92} r={22} />)}</div>
    <Skeleton h={320} r={26} />
    <span className="sr-only">{S.common.loading}</span>
  </div>
);
export const Empty = ({ title = S.common.emptyTitle, children, icon = '∅', action }: { title?: string; children?: ReactNode; icon?: string; action?: ReactNode }) => (
  <div className="empty"><div className="ic" aria-hidden="true">{icon}</div><h3>{title}</h3>{children && <div>{children}</div>}{action}</div>
);
export const errorText = (e: unknown) => (isApiError(e) ? e.message : e instanceof Error ? e.message : S.common.errorTitle);
export const ErrorState = ({ error, onRetry }: { error: unknown; onRetry?: () => void }) => (
  <div className="error-box" role="alert">
    <div className="ic" aria-hidden="true">!</div>
    <h3>{S.common.errorTitle}</h3>
    <div>{errorText(error)}</div>
    {onRetry && <Button onClick={onRetry} variant="dark">{S.common.retry}</Button>}
  </div>
);
/** Loading / error / empty wrapper for a TanStack query result. */
export function QueryView<D>({ q, isEmpty, empty, skeleton, children }: {
  q: { isPending: boolean; isError: boolean; error: unknown; data: D | undefined; refetch: () => unknown };
  isEmpty?: (d: D) => boolean; empty?: ReactNode; skeleton?: ReactNode; children: (d: D) => ReactNode;
}) {
  if (q.isPending) return <>{skeleton ?? <SkeletonRows />}</>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (isEmpty?.(q.data as D)) return <>{empty ?? <Empty />}</>;
  return <>{children(q.data as D)}</>;
}

// ---------- Dialogs
export function Dialog({ open, onOpenChange, title, description, children, wide, footer }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; description?: ReactNode; children?: ReactNode; wide?: boolean; footer?: ReactNode;
}) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="overlay" />
        <RD.Content className={`dialog ${wide ? 'wide' : ''}`} aria-describedby={description ? undefined : undefined}>
          <RD.Title className="dialog-title">{title}</RD.Title>
          {description ? <RD.Description className="dialog-desc">{description}</RD.Description> : <RD.Description className="sr-only">{typeof title === 'string' ? title : ''}</RD.Description>}
          {children}
          {footer && <div className="actions">{footer}</div>}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = S.common.confirm, danger, onConfirm, loading, children }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; loading?: boolean; children?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}
      footer={<><Button onClick={() => onOpenChange(false)} variant="ghost">{S.common.cancel}</Button><Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button></>}>
      {children}
    </Dialog>
  );
}
/** Small hook for the common "confirm then run" pattern. */
export function useConfirm<T = void>() {
  const [target, setTarget] = useState<T | null>(null);
  return { target, open: target !== null, ask: (t: T) => setTarget(t), close: () => setTarget(null), setOpen: (o: boolean) => { if (!o) setTarget(null); } };
}
