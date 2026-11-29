/**
 * Keeps a long OCR job going as well as a web app can on Android:
 * - Screen Wake Lock while the app is visible (a screen timeout would background the app);
 * - a Web Lock held for the whole job (Chrome avoids freezing pages that hold one);
 * - the job is saved, so if Android kills the app it can be resumed on the next launch;
 * - progress in the document title (visible in the app switcher);
 * - a silent, self-replacing progress notification while it runs (if notifications are allowed),
 *   replaced by a "ready"/"failed" notification when it finishes while the app is in the background.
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
  /** One-line progress summary for the system notification (throttled, only sent when it changes). */
  status(text: string): void;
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

export const PROGRESS_TAG = 'ocr-progress';
const PROGRESS_MIN_MS = 3000;
const icon = () => new URL('icons/icon-192.png', document.baseURI).href;
/** Monochrome (white on transparent) status-bar icon for Android. */
const badge = () => new URL('icons/badge-96.png', document.baseURI).href;
const canNotify = () => notificationsSupported() && Notification.permission === 'granted';

async function closeProgress(): Promise<void> {
  if (!notificationsSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    for (const n of (await reg?.getNotifications({ tag: PROGRESS_TAG })) ?? []) n.close();
  } catch {
    /* ignore */
  }
}

/**
 * A progress notification left behind when the browser was killed mid-job is stale:
 * clear it on the next app start (the library then offers to resume the job).
 */
export function clearStaleProgressNotification(): void {
  if (runningHere === 0) void closeProgress();
}

/** Progress notification: one per job (fixed tag, so updates replace it), silent, at most every few seconds. */
function progressNotifier(label: string, onCancel?: () => void) {
  let chain: Promise<unknown> = Promise.resolve();
  let latest = '';
  let shown = '';
  let shownAt = 0;
  let timer = 0;
  let stopped = false;
  const send = () => {
    timer = 0;
    if (stopped || latest === shown || !canNotify()) return;
    shown = latest;
    shownAt = Date.now();
    const body = latest;
    chain = chain.then(async () => {
      if (stopped) return;
      try {
        const reg = await navigator.serviceWorker.ready; // Android only allows notifications via the service worker
        if (stopped) return;
        await reg.showNotification(`Reading sheet music… — ${label.replace(/^"|"$/g, '')}`, {
          body,
          icon: icon(),
      badge: badge(),
          tag: PROGRESS_TAG,
          silent: true,
          renotify: false,
          requireInteraction: false,
          data: { url: location.href, kind: PROGRESS_TAG },
          ...(onCancel ? { actions: [{ action: 'cancel-ocr', title: 'Cancel' }] } : {}),
        } as NotificationOptions);
      } catch {
        /* ignore */
      }
    });
  };
  const onMessage = (e: MessageEvent) => {
    if ((e.data as { type?: string } | null)?.type === 'cancel-ocr' && !stopped) onCancel?.();
  };
  if (onCancel && notificationsSupported()) navigator.serviceWorker.addEventListener('message', onMessage);
  return {
    update(text: string) {
      if (stopped || !text) return;
      latest = text;
      if (latest === shown || timer) return;
      const wait = shownAt + PROGRESS_MIN_MS - Date.now();
      if (wait <= 0) send();
      else timer = window.setTimeout(send, wait);
    },
    /** Stop updating and remove the notification (waits for an update in flight). */
    async stop() {
      stopped = true;
      clearTimeout(timer);
      if (onCancel && notificationsSupported()) navigator.serviceWorker.removeEventListener('message', onMessage);
      await chain;
      await closeProgress();
    },
  };
}

export async function startBackgroundSupport(file: File, label: string, onCancel?: () => void): Promise<BackgroundHandle> {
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

  const notifier = progressNotifier(label, onCancel);
  const originalTitle = document.title;
  return {
    progress(text: string) {
      if (active) document.title = `⏳ ${text} · OpenPauta`;
    },
    status(text: string) {
      if (active) notifier.update(text);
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
      await notifier.stop();
      if (outcome !== 'cancelled' && document.visibilityState === 'hidden') await notify(outcome, message);
    },
  };
}

async function notify(outcome: 'done' | 'failed', message: string) {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.ready; // Android only allows notifications via the service worker
    await reg.showNotification(outcome === 'done' ? 'OpenPauta · sheet music ready' : 'OpenPauta · reading sheet music failed', {
      body: message,
      icon: icon(),
      badge: badge(),
      tag: 'smp-ocr',
      data: { url: location.href },
    });
  } catch {
    /* ignore */
  }
}
