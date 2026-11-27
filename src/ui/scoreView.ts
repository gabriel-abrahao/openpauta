import * as alphaTab from '@coderline/alphatab';
import { getScore, touchScore } from '../library/library';
import { h } from './dom';

/**
 * Score view. Phase 2 only renders the score (page layout, no playback).
 * Display modes, playback, mixer and settings come in phases 3–6.
 */
export function renderScore(root: HTMLElement, id: string): () => void {
  let api: alphaTab.AlphaTabApi | null = null;
  let disposed = false;

  const title = h('h1', { class: 'score-heading' }, 'Loading…');
  const status = h('div', { class: 'status' }, 'Loading score…');
  const surface = h('div', { class: 'at-surface' });
  const viewport = h('div', { class: 'score-viewport' }, surface);

  root.replaceChildren(
    h('header', { class: 'topbar' }, h('a', { class: 'btn', href: '#/' }, '‹ Library'), title),
    h('main', { class: 'score-page' }, status, viewport),
  );

  void (async () => {
    const rec = await getScore(id);
    if (disposed) return;
    if (!rec) {
      title.textContent = 'Not found';
      status.textContent = 'This score is no longer in your library.';
      return;
    }
    title.textContent = rec.title;
    document.title = `${rec.title} · Sheet Music Player`;
    void touchScore(id);

    api = new alphaTab.AlphaTabApi(surface, {
      core: { fontDirectory: new URL('font/', document.baseURI).href },
      display: { layoutMode: alphaTab.LayoutMode.Page, scale: window.innerWidth < 600 ? 0.8 : 1 },
      player: { playerMode: alphaTab.PlayerMode.Disabled, scrollElement: viewport },
    });
    api.error.on((e) => {
      status.textContent = `Could not display score: ${(e as Error).message ?? e}`;
      status.hidden = false;
    });
    api.renderFinished.on(() => {
      status.hidden = true;
    });
    api.scoreLoaded.on((score) => {
      // Render all tracks together.
      api?.renderTracks(score.tracks);
    });
    api.load(new Uint8Array(rec.data));
  })();

  return () => {
    disposed = true;
    api?.destroy();
    api = null;
    document.title = 'Sheet Music Player';
  };
}
