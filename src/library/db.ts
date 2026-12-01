import Dexie, { type Table } from 'dexie';

export type ScoreStatus = 'ok' | 'needs-review';

export interface ScorePrefs {
  /** 'lyrics' = the lyrics-only view (see src/ui/lyricsView.ts). */
  layout?: 'page' | 'horizontal' | 'lyrics';
  /** Lyrics view: shown track (when My Voice is off or has no lyrics) and verse index. */
  lyricsTrack?: number;
  layoutBeforeLyrics?: 'page' | 'horizontal';
  lyricsVerse?: number;
  zoom?: number;
  /** 'all' or index of the single displayed track. */
  trackView?: 'all' | number;
  /** Semitones, applied to all tracks (display + playback). */
  transpose?: number;
  speed?: number;
  muted?: number[];
  solo?: number[];
  /** Tracks that light up the piano keyboard during playback (undefined = all audible tracks). */
  pianoTracks?: number[];
  metronome?: boolean;
  countIn?: boolean;
  /** User-chosen track names by track index (the MusicXML itself is not changed). */
  trackNames?: Record<string, string>;
  /** Optional "My Voice" mode (choir practice); undefined = off. */
  myVoice?: number;
  myVoiceOpts?: MyVoiceOpts;
}

export interface MyVoiceOpts {
  /** Volume factors (0–1.5) for my voice, the other voices and the accompaniment. */
  balance?: { me: number; others: number; accomp: number };
  /** Track indices treated as accompaniment (undefined = guessed from track names). */
  accompaniment?: number[];
  display?: 'all' | 'mine' | 'highlight';
  pianoFollows?: boolean;
  largeLyrics?: boolean;
  /** Loop bars (1-based, inclusive) and optional speed ramp 70% → 100%. */
  loop?: { from: number; to: number; on: boolean; ramp: boolean };
  /** View/mixer state from before My Voice was turned on, restored when it is turned off. */
  saved?: { trackView?: 'all' | number; pianoTracks?: number[]; muted?: number[]; solo?: number[] };
}

export interface ScoreRecord {
  id: string;
  title: string;
  /** Optional subtitle set by the user (shown under the title). */
  subtitle?: string;
  composer?: string;
  tracks: string[];
  /** Original file as added by the user (MusicXML, .mxl, later PDF/PNG). */
  source: Blob;
  sourceName: string;
  sourceType: string;
  /** Bytes alphaTab loads (MusicXML or compressed MusicXML). For OMR imports this is generated MusicXML. */
  data: ArrayBuffer;
  /** `data` before the first edit (e.g. splitting a track into voices), for "Undo". */
  originalData?: ArrayBuffer;
  /** SHA-256 of the original file, used to skip duplicates. */
  hash: string;
  status: ScoreStatus;
  warnings?: string[];
  addedAt: number;
  lastOpenedAt?: number;
  prefs?: ScorePrefs;
}

/**
 * A collection (setlist / song book). Membership AND order live here: `songIds` is the
 * manual order of the songs; a song may be in any number of collections. Scores carry no
 * collection field, so deleting a collection never touches a song.
 */
export interface Collection {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  songIds: string[];
}

class LibraryDB extends Dexie {
  scores!: Table<ScoreRecord, string>;
  /** Small app state, e.g. the chosen storage folder handle. */
  kv!: Table<{ key: string; value: unknown }, string>;
  collections!: Table<Collection, string>;
  constructor() {
    super('sheet-music-player'); // name kept unchanged for compatibility with existing libraries
    this.version(1).stores({
      scores: 'id, title, composer, &hash, addedAt, lastOpenedAt',
    });
    this.version(2).stores({
      scores: 'id, title, composer, &hash, addedAt, lastOpenedAt',
      kv: 'key',
    });
    // v3: collections (new table only; scores and kv are carried over untouched).
    this.version(3).stores({
      scores: 'id, title, composer, &hash, addedAt, lastOpenedAt',
      kv: 'key',
      collections: 'id, name, updatedAt',
    });
  }
}

export const db = new LibraryDB();
