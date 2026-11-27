/**
 * Minimal typings + helpers for the File System Access API (folder picker).
 * Available in Chrome/Edge on desktop; not on Android or iOS.
 */
export interface FsWritable {
  write(data: BufferSource | Blob | string): Promise<void>;
  close(): Promise<void>;
}
export interface FsFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FsWritable>;
}
export interface FsDirHandle {
  kind: 'directory';
  name: string;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FsDirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FsFileHandle>;
  removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void>;
  queryPermission(opts: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission(opts: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  values(): AsyncIterable<FsDirHandle | FsFileHandle>;
}

export function folderPickerSupported(): boolean {
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export function pickFolder(): Promise<FsDirHandle> {
  return (window as unknown as { showDirectoryPicker(o: object): Promise<FsDirHandle> }).showDirectoryPicker({
    id: 'sheet-music-player',
    mode: 'readwrite',
    startIn: 'documents',
  });
}

/** Resolve "a/b/c.ext" below dir, optionally creating folders. */
async function parentOf(dir: FsDirHandle, path: string, create: boolean): Promise<[FsDirHandle, string]> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let d = dir;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return [d, name];
}

export async function readFile(dir: FsDirHandle, path: string): Promise<File | null> {
  try {
    const [d, name] = await parentOf(dir, path, false);
    return await (await d.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

export async function writeFile(dir: FsDirHandle, path: string, data: BufferSource | Blob | string): Promise<void> {
  const [d, name] = await parentOf(dir, path, true);
  const w = await (await d.getFileHandle(name, { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

export async function removeFile(dir: FsDirHandle, path: string): Promise<void> {
  try {
    const [d, name] = await parentOf(dir, path, false);
    await d.removeEntry(name);
  } catch {
    /* already gone */
  }
}
