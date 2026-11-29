const KEY = 'smp.settings';

export interface AppSettings {
  /** Base URL of a local OMR server (omr-server/server.py), e.g. http://localhost:8765 */
  omrServerUrl?: string;
  /** OCR also reads lyrics under the staves (default true; ~5-10 % slower on pages with text). */
  ocrLyrics?: boolean;
}

export function getSettings(): AppSettings {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as AppSettings;
  } catch {
    return {};
  }
}

export function saveSettings(s: AppSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
