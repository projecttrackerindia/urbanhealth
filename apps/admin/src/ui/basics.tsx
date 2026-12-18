import type { ReactNode } from 'react';
import type { BookingStatus } from '@uh/shared';
import { statusLabel, statusTone, type Tone } from '@/lib/booking';
import { errorMessage } from '@/api/client';

export function Chip({ tone = 'navy', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span className={`chip ${tone}`} title={title}>{children}</span>;
}

export function StatusChip({ status }: { status: BookingStatus }) {
  return <Chip tone={statusTone(status)}>{statusLabel(status)}</Chip>;
}

export function PageHeader({ title, sub, crumbs, actions }: { title: ReactNode; sub?: ReactNode; crumbs?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {crumbs && <div className="crumbs">{crumbs}</div>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}

export function Skeleton({ h = 16, w = '100%', r }: { h?: number; w?: number | string; r?: number }) {
  return <div className="skel" style={{ height: h, width: w, borderRadius: r }} aria-hidden="true" />;
}

export function TableSkeleton({ rows = 8, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="table-wrap auto" role="status" aria-label="Loading">
      <table className="t">
        <thead><tr>{Array.from({ length: cols }, (_, i) => <th key={i}><Skeleton h={10} w={60} /></th>)}</tr></thead>
        <tbody>
          {Array.from({ length: rows }, (_, r) => (
            <tr key={r}>{Array.from({ length: cols }, (_, c) => <td key={c}><Skeleton h={14} w={c === 0 ? 56 : `${60 + ((r * 7 + c * 13) % 35)}%`} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CardSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="card" role="status" aria-label="Loading">
      <Skeleton h={20} w="40%" />
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} h={14} w={`${90 - i * 12}%`} />)}
    </div>
  );
}

export function Empty({ title, body, action, heading }: { title: string; body?: ReactNode; action?: ReactNode; heading?: 1 }) {
  return (
    <div className="state">
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><rect x="4" y="8" width="32" height="24" rx="8" fill="#E4ECFF" /><path d="M12 20h16" stroke="#2460FF" strokeWidth="3" strokeLinecap="round" /></svg>
      {heading === 1 ? <h1 className="title" style={{ fontSize: 20 }}>{title}</h1> : <div className="title">{title}</div>}
      {body && <div className="body">{body}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = 'Could not load this' }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div className="state" role="alert">
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16" fill="#FFE4E4" /><path d="M20 12v10M20 27v1" stroke="#C21F1F" strokeWidth="3" strokeLinecap="round" /></svg>
      <div className="title">{title}</div>
      <div className="body">{errorMessage(error)}</div>
      {onRetry && <button className="btn sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Card({ title, aside, children, className = '' }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || aside) && <div className="card-head">{typeof title === 'string' ? <h2>{title}</h2> : title}{aside}</div>}
      {children}
    </section>
  );
}

export function Stat({ label, value, foot, warn, tone }: { label: string; value: ReactNode; foot?: ReactNode; warn?: boolean; tone?: string }) {
  return (
    <div className={`stat ${warn ? 'warn' : ''}`}>
      <div className="label">{label}</div>
      <div className="value" style={tone ? { color: tone } : undefined}>{value}</div>
      {foot && <div className="foot">{foot}</div>}
    </div>
  );
}

export function Field({ label, htmlFor, error, children, hint, className = '' }: { label: string; htmlFor: string; error?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`field ${className}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <div className="note">{hint}</div>}
      {error && <div className="err" id={`${htmlFor}-err`} role="alert">{error}</div>}
    </div>
  );
}

export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return <div className="kv"><span>{k}</span><span>{v}</span></div>;
}
