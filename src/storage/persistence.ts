/** Browser storage durability + app installation. */

export interface StorageInfo {
  persisted: boolean | null; // null = unknown/unsupported
  usage: number;
  quota: number;
}

export async function storageInfo(): Promise<StorageInfo> {
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted().catch(() => null) : null;
  const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => ({}) as StorageEstimate) : ({} as StorageEstimate);
  return { persisted, usage: est.usage ?? 0, quota: est.quota ?? 0 };
}

/**
 * Ask the browser to never evict our data (library + OCR engine) under storage pressure.
 * Chrome decides silently (granted for installed apps / frequently used sites), Firefox asks the user.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

// ---- install ----
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let installEvent: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e as BeforeInstallPromptEvent;
  installListeners.forEach((f) => f());
});
window.addEventListener('appinstalled', () => {
  installEvent = null;
  void requestPersistentStorage(); // installed apps get persistent storage
  installListeners.forEach((f) => f());
});

export function isInstalled(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
export function canInstall(): boolean {
  return !!installEvent;
}
export function onInstallChange(fn: () => void): () => void {
  installListeners.add(fn);
  return () => installListeners.delete(fn);
}
export async function promptInstall(): Promise<boolean> {
  if (!installEvent) return false;
  await installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  return outcome === 'accepted';
}
