import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/api/endpoints';
import type { DietVideo, DietVideoInput } from '@/api/types';
import { Card, Chip, Empty, ErrorState, PageHeader, TableSkeleton } from '@/ui/basics';
import { ConfirmDialog, Modal } from '@/ui/dialog';
import { useToast } from '@/ui/toast';
import { useAuth } from '@/auth/AuthContext';
import { errorMessage } from '@/api/client';
import { fmtDate } from '@/lib/time';

/** Accepts an 11-char id or any YouTube URL form and returns the id, or null. */
export function youtubeId(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}
const dur = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const schema = z.object({
  title: z.string().trim().min(3, 'Give the video a title.').max(120),
  dishName: z.string().trim().min(2, 'Enter the dish name.').max(120),
  region: z.string().trim().min(2, 'Enter the region, like Kerala.').max(60),
  youtube: z.string().trim().refine((v) => !!youtubeId(v), 'Paste a YouTube link or the 11-character video id.'),
  duration: z.string().trim().regex(/^\d{1,3}:[0-5]\d$/, 'Use minutes:seconds, like 6:45.'),
  tags: z.string().max(300),
  steps: z.string().max(4000),
  published: z.boolean(),
});
type Form = z.infer<typeof schema>;

export function Diet() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [pub, setPub] = useState('');
  const q = useQuery({ queryKey: ['diet', search, pub], queryFn: () => api.diet.list({ q: search || undefined, published: pub || undefined }) });
  const [editing, setEditing] = useState<DietVideo | 'new' | null>(null);
  const [toggle, setToggle] = useState<DietVideo | null>(null);
  const [del, setDel] = useState<DietVideo | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['diet'] });
  const manage = can('diet.manage');

  return (
    <>
      <PageHeader title="Diet library" sub="Meal-prep videos shown in the customer app's Diet tab. Videos play from YouTube."
        actions={manage && <button className="btn primary" onClick={() => setEditing('new')}>+ Add video</button>} />
      <div className="filters">
        <div className="field grow"><label htmlFor="dv-q">Search</label><input id="dv-q" type="search" className="input" placeholder="Title, dish or tag" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="field"><label htmlFor="dv-p">Visibility</label>
          <select id="dv-p" className="select" value={pub} onChange={(e) => setPub(e.target.value)}><option value="">All</option><option value="yes">Published</option><option value="no">Drafts</option></select></div>
      </div>
      {q.isPending ? <TableSkeleton cols={7} rows={6} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : q.data.items.length === 0 ? (
        <Card><Empty title={search || pub ? 'No videos match' : 'No videos yet'} body="Add a video with its YouTube link, dish and tags." action={manage ? <button className="btn primary" onClick={() => setEditing('new')}>Add video</button> : undefined} /></Card>
      ) : (
        <div className="table-wrap">
          <table className="t">
            <caption className="sr-only">Diet videos</caption>
            <thead><tr><th scope="col">Video</th><th scope="col">Title</th><th scope="col">Region</th><th scope="col">Tags</th><th scope="col" className="num">Length</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {q.data.items.map((v) => (
                <tr key={v.id}>
                  <td><img className="thumb" src={`https://i.ytimg.com/vi/${v.youtubeId}/mqdefault.jpg`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /></td>
                  <th scope="row" style={{ whiteSpace: 'normal' }}>{v.title}<div className="small muted">{v.dishName}{v.updatedAt && <> · updated {fmtDate(v.updatedAt)}</>}</div></th>
                  <td>{v.region}</td>
                  <td><div className="row wrap" style={{ gap: 4 }}>{v.dietTags.map((t) => <Chip key={t} tone="navy">{t.replace(/_/g, ' ')}</Chip>)}</div></td>
                  <td className="num">{dur(v.durationSec)}</td>
                  <td><Chip tone={v.published ? 'green' : 'grey'}>{v.published ? 'Published' : 'Draft'}</Chip></td>
                  <td>{manage && <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                    <button className="btn sm" onClick={() => setEditing(v)}>Edit</button>
                    <button className="btn sm dark" onClick={() => setToggle(v)}>{v.published ? 'Unpublish' : 'Publish'}</button>
                    <button className="btn sm danger" onClick={() => setDel(v)} aria-label={`Delete ${v.title}`}>Delete</button>
                  </div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <VideoEditor video={editing} onClose={() => setEditing(null)} onSaved={(m) => { refresh(); toast.success(m); }} />
      <ConfirmDialog open={!!toggle} onOpenChange={(o) => !o && setToggle(null)} title={toggle?.published ? 'Unpublish video?' : 'Publish video?'} confirmLabel={toggle?.published ? 'Unpublish' : 'Publish'} tone="dark"
        description={toggle?.published ? 'It disappears from the app at once. Diet plans that linked it show the next matching video.' : 'Customers see it in the Diet tab at once.'}
        onConfirm={async () => { if (!toggle) return; await api.diet.update(toggle.id, { published: !toggle.published }); refresh(); toast.success(toggle.published ? 'Unpublished' : 'Published'); }} />
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} title="Delete video?" confirmLabel="Delete" tone="danger"
        description={del ? `"${del.title}" is removed from the library. This cannot be undone.` : ''}
        onConfirm={async () => { if (!del) return; await api.diet.remove(del.id); refresh(); toast.success('Video deleted'); }} />
    </>
  );
}

function VideoEditor({ video, onClose, onSaved }: { video: DietVideo | 'new' | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const open = video !== null;
  const v = video && video !== 'new' ? video : null;
  const toDefaults = (x: DietVideo | null): Form => ({
    title: x?.title ?? '', dishName: x?.dishName ?? '', region: x?.region ?? '', youtube: x?.youtubeId ?? '', duration: x ? dur(x.durationSec) : '',
    tags: x?.dietTags.join(', ') ?? '', steps: x?.steps.join('\n') ?? '', published: x?.published ?? false,
  });
  const { register, handleSubmit, formState: { errors, isSubmitting }, reset, watch } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: toDefaults(v) });
  const [serverErr, setServerErr] = useState<string | null>(null);
  useEffect(() => { if (open) { reset(toDefaults(v)); setServerErr(null); } }, [open, video]); // eslint-disable-line react-hooks/exhaustive-deps
  const yid = youtubeId(watch('youtube') ?? '');
  const submit = handleSubmit(async (f) => {
    setServerErr(null);
    const [m, s] = f.duration.split(':').map(Number);
    const body: DietVideoInput = {
      title: f.title, dishName: f.dishName, region: f.region, youtubeId: youtubeId(f.youtube)!, durationSec: m * 60 + s,
      dietTags: f.tags.split(',').map((t) => t.trim().toLowerCase().replace(/\s+/g, '_')).filter(Boolean), steps: f.steps.split('\n').map((t) => t.trim()).filter(Boolean), published: f.published,
    };
    try {
      if (v) await api.diet.update(v.id, body); else await api.diet.create(body);
      onSaved(v ? 'Video saved' : 'Video added');
      onClose();
    } catch (e) { setServerErr(errorMessage(e)); }
  });
  const err = (k: keyof Form) => errors[k] && <div className="err" role="alert">{errors[k]?.message}</div>;
  return (
    <Modal open={open} onOpenChange={(o) => !o && !isSubmitting && onClose()} title={v ? 'Edit video' : 'Add video'} wide>
      <form className="col" onSubmit={submit} noValidate>
        <div className="grid-2">
          <div className="col">
            <div className="field"><label htmlFor="dv-title">Title</label><input id="dv-title" className="input" aria-invalid={!!errors.title} {...register('title')} />{err('title')}</div>
            <div className="grid-2">
              <div className="field"><label htmlFor="dv-dish">Dish</label><input id="dv-dish" className="input" aria-invalid={!!errors.dishName} {...register('dishName')} />{err('dishName')}</div>
              <div className="field"><label htmlFor="dv-region">Region</label><input id="dv-region" className="input" aria-invalid={!!errors.region} {...register('region')} />{err('region')}</div>
            </div>
            <div className="field"><label htmlFor="dv-yt">YouTube link or id</label><input id="dv-yt" className="input" placeholder="https://youtu.be/…" aria-invalid={!!errors.youtube} {...register('youtube')} />{err('youtube')}</div>
            <div className="grid-2">
              <div className="field"><label htmlFor="dv-dur">Length (m:ss)</label><input id="dv-dur" className="input" placeholder="6:45" aria-invalid={!!errors.duration} {...register('duration')} />{err('duration')}</div>
              <div className="field"><label htmlFor="dv-tags">Tags (comma separated)</label><input id="dv-tags" className="input" placeholder="diabetes, veg, breakfast" {...register('tags')} /></div>
            </div>
          </div>
          <div className="col">
            <div className="label">Preview</div>
            {yid ? <iframe className="yt" src={`https://www.youtube-nocookie.com/embed/${yid}`} title="YouTube preview" allow="encrypted-media; picture-in-picture" allowFullScreen loading="lazy" />
              : <div className="yt" style={{ display: 'grid', placeItems: 'center', color: '#C9D6F7', fontWeight: 700, fontSize: 13 }}>Paste a YouTube link to preview</div>}
            {yid && <div className="small muted">Video id {yid}</div>}
          </div>
        </div>
        <div className="field"><label htmlFor="dv-steps">Steps (one per line)</label><textarea id="dv-steps" className="textarea" {...register('steps')} /></div>
        <label className="row" style={{ fontWeight: 700 }}><input type="checkbox" {...register('published')} style={{ width: 18, height: 18 }} /> Published (visible in the app)</label>
        {serverErr && <div className="callout danger" role="alert">{serverErr}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={isSubmitting}>Cancel</button>
          <button type="submit" className="btn primary" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : v ? 'Save video' : 'Add video'}</button>
        </div>
      </form>
    </Modal>
  );
}
