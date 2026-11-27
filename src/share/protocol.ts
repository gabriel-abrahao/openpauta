/** Shared between the service worker (receives shares) and the app (imports them). */
export const SHARE_CACHE = 'smp-shared';

export interface SharedIndex {
  id: string;
  at: number;
  files: { name: string; type: string }[];
}

export const sharedIndexUrl = (scope: string, id: string) => new URL(`__shared/${id}/index.json`, scope).href;
export const sharedFileUrl = (scope: string, id: string, i: number) => new URL(`__shared/${id}/${i}`, scope).href;
