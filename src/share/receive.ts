/** App side of Android "Share to": pick up files the service worker stored. */
import { SHARE_CACHE, type SharedIndex } from './protocol';

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/vnd.recordare.musicxml+xml': '.musicxml',
  'application/vnd.recordare.musicxml': '.mxl',
  'application/xml': '.xml',
  'text/xml': '.xml',
};

/** Android sometimes shares files without an extension; importers pick by extension. */
function withExtension(name: string, type: string): string {
  if (/\.[a-z0-9]{2,8}$/i.test(name)) return name;
  const ext = EXT_BY_TYPE[type] ?? (type.startsWith('image/') ? '.png' : '');
  return `${name || 'shared'}${ext}`;
}

/** The ?shared=<id> marker the service worker redirects to (hash routing: #/?shared=…). */
export function sharedMarker(): string | null {
  const m = location.hash.match(/[?&]shared=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Remove the marker so a reload doesn't try again. */
export function clearSharedMarker(): void {
  history.replaceState(null, '', `${location.pathname}${location.search}#/`);
}

/**
 * Take ALL pending shared files (normally one batch) and delete them from storage right away,
 * so a failed import can never loop.
 */
export async function takeSharedFiles(): Promise<File[]> {
  let cache: Cache;
  try {
    cache = await caches.open(SHARE_CACHE);
  } catch {
    return [];
  }
  const files: File[] = [];
  const keys = await cache.keys();
  const indexes = keys.filter((r) => r.url.endsWith('/index.json'));
  for (const req of indexes) {
    try {
      const idx = (await (await cache.match(req))!.json()) as SharedIndex;
      for (let i = 0; i < idx.files.length; i++) {
        const url = req.url.replace(/index\.json$/, String(i));
        const res = await cache.match(url);
        if (!res) continue;
        const blob = await res.blob();
        const type = idx.files[i].type || blob.type;
        files.push(new File([blob], withExtension(idx.files[i].name, type), { type }));
      }
    } catch {
      /* unreadable batch: dropped below */
    }
  }
  await Promise.all(keys.map((k) => cache.delete(k)));
  return files;
}
