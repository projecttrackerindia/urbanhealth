import * as D from '@radix-ui/react-dialog';
import { useEffect, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { MIN_REASON } from '@/lib/perm';
import { errorMessage } from '@/api/client';

export function Modal({ open, onOpenChange, title, description, wide, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="overlay" />
        <D.Content className={`dialog ${wide ? 'wide' : ''}`} aria-describedby={description ? undefined : undefined}>
          <D.Title asChild><h2>{title}</h2></D.Title>
          {description ? <D.Description className="desc">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export type ExtraField = { name: string; label: string; placeholder?: string; type?: 'text' | 'number'; schema: z.ZodTypeAny; hint?: ReactNode; defaultValue?: string };

/**
 * Confirm an action. With `reason`, a reason is required (audited writes, contract §7).
 * `fields` adds inputs (e.g. UTR, amount). onConfirm may throw; the error shows inline.
 */
export function ConfirmDialog(props: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; confirmLabel: string;
  tone?: 'primary' | 'danger' | 'dark'; reason?: boolean | { label?: string; placeholder?: string; optional?: boolean };
  fields?: ExtraField[]; children?: ReactNode; onConfirm: (v: Record<string, string>) => Promise<unknown> | unknown;
}) {
  const { open, onOpenChange, title, description, confirmLabel, tone = 'primary', reason, fields = [], children, onConfirm } = props;
  const reasonCfg = reason ? (typeof reason === 'object' ? reason : {}) : null;
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) shape[f.name] = f.schema;
  if (reasonCfg) shape.reason = reasonCfg.optional ? z.string().max(500).optional().or(z.literal('')) : z.string().trim().min(MIN_REASON, `Write at least ${MIN_REASON} characters. This is saved in the audit log.`).max(500);
  const schema = z.object(shape);
  const defaults: Record<string, string> = { reason: '' };
  for (const f of fields) defaults[f.name] = f.defaultValue ?? '';
  const { register, handleSubmit, formState, reset } = useForm<Record<string, string>>({ resolver: zodResolver(schema), defaultValues: defaults });
  const [serverErr, setServerErr] = useState<string | null>(null);
  useEffect(() => { if (open) { reset(defaults); setServerErr(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = handleSubmit(async (v) => {
    setServerErr(null);
    try { await onConfirm(v); onOpenChange(false); } catch (e) { setServerErr(errorMessage(e)); }
  });
  const errs = formState.errors;
  return (
    <Modal open={open} onOpenChange={(o) => !formState.isSubmitting && onOpenChange(o)} title={title} description={description}>
      <form onSubmit={submit} className="col" noValidate>
        {children}
        {fields.map((f) => (
          <div className="field" key={f.name}>
            <label htmlFor={`cf-${f.name}`}>{f.label}</label>
            <input id={`cf-${f.name}`} className="input" type={f.type ?? 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} step={f.type === 'number' ? 'any' : undefined}
              placeholder={f.placeholder} aria-invalid={!!errs[f.name]} {...register(f.name)} />
            {errs[f.name] ? <div className="err" role="alert">{String(errs[f.name]?.message)}</div> : f.hint && <div className="note">{f.hint}</div>}
          </div>
        ))}
        {reasonCfg && (
          <div className="field">
            <label htmlFor="cf-reason">{reasonCfg.label ?? (reasonCfg.optional ? 'Note (optional)' : 'Reason (required, saved in the audit log)')}</label>
            <textarea id="cf-reason" className="textarea" placeholder={reasonCfg.placeholder ?? 'Why are you doing this?'} aria-invalid={!!errs.reason} {...register('reason')} />
            {errs.reason && <div className="err" role="alert">{String(errs.reason.message)}</div>}
          </div>
        )}
        {serverErr && <div className="callout danger" role="alert">{serverErr}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={() => onOpenChange(false)} disabled={formState.isSubmitting}>Cancel</button>
          <button type="submit" className={`btn ${tone === 'danger' ? 'danger solid' : tone}`} disabled={formState.isSubmitting}>{formState.isSubmitting ? 'Working…' : confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Small hook to drive a ConfirmDialog from a button. */
export function useDialog<T = undefined>() {
  const [state, setState] = useState<{ open: boolean; data?: T }>({ open: false });
  return {
    open: state.open, data: state.data,
    show: (data?: T) => setState({ open: true, data }),
    set: (o: boolean) => setState((s) => ({ ...s, open: o })),
  };
}
