/** Sheet trainer: the metronome click (a short WebAudio blip; silent when audio is unavailable). */
let ctx: AudioContext | null = null;
/** Clicks played, newest last (capped): tests read it as `window.__sheet.clickLog`. */
export const clickLog: { accent: boolean; t: number }[] = [];

export function playClick(accent = false, volume = 0.35): void {
  clickLog.push({ accent, t: performance.now() });
  if (clickLog.length > 300) clickLog.shift();
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1500 : 1000;
    g.gain.setValueAtTime(volume * 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.06);
  } catch { /* no audio */ }
}
