// Deep links, push-notification routing and outbound links (YouTube, maps, calendar, files).
import { Linking, Platform, Share } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import type { AppNotification, DietVideo } from '@/api/types';

export const SCHEME = 'urbanhealth';

/**
 * Turns a notification's data (or a urbanhealth:// / https://urbanhealth.in URL) into an app route.
 * Known routes: /booking/:id, /booking/:id/video, /prescription/:id, /reports, /provider/:id, /notifications, /support.
 */
export function routeFromLink(input: string | AppNotification['data'] | null | undefined): string | null {
  if (!input) return null;
  if (typeof input === 'string') {
    let path = input.trim();
    path = path.replace(/^urbanhealth:\/\/\/?/, '/').replace(/^https?:\/\/(www\.)?urbanhealth\.in(\/app)?/, '');
    if (!path.startsWith('/')) path = `/${path}`;
    const clean = path.split('?')[0].replace(/\/+$/, '') || '/';
    const ok = [/^\/booking\/[\w-]+(\/(video|cancel))?$/, /^\/prescription\/[\w-]+$/, /^\/provider\/[\w-]+$/, /^\/reports$/, /^\/notifications$/, /^\/support$/, /^\/lab$/, /^\/diet(\/plan)?$/, /^\/bookings$/, /^\/$/];
    return ok.some((r) => r.test(clean)) ? clean : null;
  }
  if (typeof input.path === 'string') return routeFromLink(input.path);
  if (input.prescriptionId) return `/prescription/${input.prescriptionId}`;
  if (input.bookingId) return `/booking/${input.bookingId}`;
  if (input.reportId) return '/reports';
  if (input.providerId) return `/provider/${input.providerId}`;
  return null;
}

export function youtubeUrl(v: Pick<DietVideo, 'youtubeId' | 'dishName' | 'title'>) {
  return v.youtubeId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(v.youtubeId)}`
    : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${v.title} recipe`)}`;
}

/** Opens the YouTube app if installed (universal link), else an in-app browser. */
export async function openYouTube(v: Pick<DietVideo, 'youtubeId' | 'dishName' | 'title'>) {
  const url = youtubeUrl(v);
  try {
    if (Platform.OS === 'web') { await Linking.openURL(url); return; }
    await Linking.openURL(url);
  } catch {
    await WebBrowser.openBrowserAsync(url);
  }
}

export function mapsUrl(lat: number, lng: number, label: string) {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}&query_place_id=${encodeURIComponent(label)}`;
}
export const openMaps = (lat: number, lng: number, label: string) => Linking.openURL(mapsUrl(lat, lng, label));

export function calendarUrl(title: string, startsAt: string, endsAt: string, details: string, location: string) {
  const f = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${f(startsAt)}/${f(endsAt)}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(location)}`;
}
export const openCalendar = (...a: Parameters<typeof calendarUrl>) => WebBrowser.openBrowserAsync(calendarUrl(...a));

export async function callPhone(phone: string) {
  await Linking.openURL(`tel:${phone.replace(/\s/g, '')}`);
}

export async function shareOnWhatsApp(text: string) {
  const wa = `whatsapp://send?text=${encodeURIComponent(text)}`;
  try {
    if (Platform.OS !== 'web' && (await Linking.canOpenURL(wa))) return Linking.openURL(wa);
  } catch { /* fall through */ }
  if (Platform.OS === 'web') return Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
  return Share.share({ message: text });
}

/** Back if there is history (normal in-app flow), else go to a sensible parent (deep link / web reload). */
export function goBack(fallback: string) {
  // Imported lazily so this module stays usable in tests without the router.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { router } = require('expo-router') as typeof import('expo-router');
  if (router.canGoBack()) router.back();
  else router.replace(fallback as never);
}
