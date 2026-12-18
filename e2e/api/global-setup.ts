import { API_URL } from './lib/http';
export default async function () {
  const root = API_URL.replace(/\/v1$/, '');
  for (const p of [`${root}/healthz`, `${API_URL}/healthz`]) {
    try { const r = await fetch(p); if (r.status < 500) return; } catch { /* try next */ }
  }
  throw new Error(`API not reachable at ${API_URL} (healthz). Start it or set API_URL.`);
}
