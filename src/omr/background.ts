/**
 * Keeps a long OCR job going as well as a web app can on Android:
 * - Screen Wake Lock while the app is visible (a screen timeout would background the app);
 * - a Web Lock held for the whole job (Chrome avoids freezing pages that hold one);
 * - the job is saved, so if Android kills the app it can be resumed on the next launch;
 * - progress in the document title (visible in the app switcher);
 * - an optional notification when it finishes while the app is in the background.
 */
import { db } from '../library/db';

const JOB_KEY = 'ocrJob';

export interface SavedJob {
  file: File;
  label: string;
  startedAt: number;
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

export interface BackgroundHandle {
  progress(text: string): void;
  finish(outcome: 'done' | 'failed' | 'cancelled', message: string): Promise<void>;
}

let runningHere = 0; // jobs running in this page (a saved job is only "interrupted" if none is)

export async function getInterruptedJob(): Promise<SavedJob | null> {
  if (runningHere > 0) return null;
  const row = await db.kv.get(JOB_KEY).catch(() => undefined);
  return (row?.value as SavedJob | undefined) ?? null;
}

export async function discardInterruptedJob(): Promise<void> {
  await db.kv.delete(JOB_KEY).catch(() => {});
}

export function notificationsSupported(): boolean {
  return 'Notification' in window && 'serviceWorker' in navigator;
}

/** Ask for permission (must be called from a click). */
export async function enableNotifications(): Promise<boolean> {
  if (!notificationsSupported()) return false;
  if (Notification.permission === 'granted') return true;
  return (await Notification.requestPermission()) === 'granted';
}

export async function startBackgroundSupport(file: File, label: string): Promise<BackgroundHandle> {
  // Save the job first (if the app is killed, the next launch offers to resume).
  await db.kv.put({ key: JOB_KEY, value: { file, label, startedAt: Date.now() } satisfies SavedJob }).catch(() => {});

  runningHere++;
  let active = true;
  let wake: WakeLockSentinelLike | null = null;
  const wakeLock = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
  const acquireWake = async () => {
    if (!active || !wakeLock || document.visibilityState !== 'visible') return;
    try {
      wake = await wakeLock.request('screen');
    } catch {
      /* e.g. battery saver */
    }
  };
  const onVisibility = () => void acquireWake(); // the browser releases it when hidden; take it back on return
  document.addEventListener('visibilitychange', onVisibility);
  await acquireWake();

  let releaseLock: (() => void) | null = null;
  try {
    void navigator.locks?.request('smp-ocr-job', () => new Promise<void>((res) => (releaseLock = res)));
  } catch {
    /* unsupported */
  }

  const originalTitle = document.title;
  return {
    progress(text: string) {
      if (active) document.title = `⏳ ${text} · Pauta`;
    },
    async finish(outcome, message) {
      if (!active) return;
      active = false;
      runningHere--;
      document.removeEventListener('visibilitychange', onVisibility);
      await wake?.release().catch(() => {});
      releaseLock?.();
      document.title = originalTitle;
      await db.kv.delete(JOB_KEY).catch(() => {});
      if (outcome !== 'cancelled' && document.visibilityState === 'hidden') await notify(outcome, message);
    },
  };
}

async function notify(outcome: 'done' | 'failed', message: string) {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.ready; // Android only allows notifications via the service worker
    await reg.showNotification(outcome === 'done' ? 'Pauta · sheet music ready' : 'Pauta · reading sheet music failed', {
      body: message,
      icon: new URL('icons/icon-192.png', document.baseURI).href,
      tag: 'smp-ocr',
      data: { url: location.href },
    });
  } catch {
    /* ignore */
  }
}
