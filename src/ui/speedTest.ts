/**
 * OCR speed test (Settings): recognizes a built-in page on this device and shows a
 * report (device, threads, WebGPU, per-stage times) that can be copied or shared.
 * Nothing is added to the library.
 */
import {
  cancelLocalOcr,
  canRunLocalOcr,
  getLastOcrDiagnostics,
  getLocalOcrStatus,
  hasMeasuredSpeed,
  recognizeLocally,
  secondsPerPage,
} from '../omr/local';
import type { OcrProgress } from '../omr/protocol';
import { h, toast } from './dom';
import { askOcrConsent, OcrPanel } from './ocrPanel';
import { sheetHandle } from './sheet';

export type SpeedTestKind = 'small' | 'page';
const SAMPLES: Record<SpeedTestKind, { file: string; label: string }> = {
  small: { file: 'samples/speedtest-small.png', label: 'small test (4 bars)' },
  page: { file: 'samples/speedtest-page.png', label: 'real scanned page' },
};

const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function webgpuInfo(): Promise<string> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return 'not available';
  try {
    const a = (await gpu.requestAdapter()) as { info?: Record<string, string>; isFallbackAdapter?: boolean } | null;
    if (!a) return 'API present, no adapter';
    const i = a.info ?? {};
    const desc = [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(' / ');
    return `available${desc ? ` (${desc})` : ''}${a.isFallbackAdapter ? ', software fallback' : ''}`;
  } catch (e) {
    return `error: ${(e as Error).message}`;
  }
}

function deviceLines(): string[] {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string; mobile?: boolean } };
  return [
    `Browser: ${navigator.userAgent}`,
    `CPU cores reported: ${navigator.hardwareConcurrency ?? '?'}`,
    `Memory reported: ${nav.deviceMemory ? `${nav.deviceMemory} GB (rounded by the browser)` : '?'}`,
    `Cross-origin isolated (threads possible): ${self.crossOriginIsolated ? 'yes' : 'no — open the app once more and retry'}`,
  ];
}

export async function runSpeedTest(kind: SpeedTestKind): Promise<void> {
  if (!canRunLocalOcr()) {
    toast('On-device OCR is not supported in this browser (needs Chrome/Edge 137+).', 6000);
    return;
  }
  const sample = SAMPLES[kind];
  const status = await getLocalOcrStatus();
  if (!status.available) {
    toast('On-device OCR is not available on this site.', 6000);
    return;
  }
  if (status.missingBytes > 0) {
    const ok = await askOcrConsent({
      missingBytes: status.missingBytes,
      totalBytes: status.totalBytes,
      pages: 1,
      secPerPage: secondsPerPage(),
      measured: hasMeasuredSpeed(),
    });
    if (!ok) return;
  }

  const blob = await (await fetch(new URL(sample.file, document.baseURI))).blob();
  const file = new File([blob], `speed-test-${kind}.png`, { type: 'image/png' });
  const panel = new OcrPanel(`Speed test: ${sample.label}`, {
    downloadBytes: status.missingBytes,
    pages: 1,
    secPerPage: kind === 'small' ? Math.max(5, secondsPerPage() / 6) : secondsPerPage(),
    onCancel: cancelLocalOcr,
  });

  // Wall-clock phases from the progress stream.
  const t0 = performance.now();
  let tDownloadEnd = 0;
  let tStartEnd = 0;
  const engineWasRunning = status.engineRunning;
  const onProgress = (p: OcrProgress) => {
    const now = performance.now();
    if (p.stage === 'start' && !tDownloadEnd) tDownloadEnd = now;
    if ((p.stage === 'ready' || p.stage === 'page') && !tStartEnd) {
      tStartEnd = now;
      if (!tDownloadEnd) tDownloadEnd = now;
    }
    panel.update(p);
  };

  let report: string;
  try {
    await recognizeLocally(file, onProgress);
    const tEnd = performance.now();
    const d = getLastOcrDiagnostics();
    const lines = [
      `Sheet Music Player — OCR speed test (${sample.label})`,
      `Date: ${new Date().toISOString()}`,
      '',
      ...deviceLines(),
      `WebGPU: ${await webgpuInfo()}`,
      `OCR threads used: ${d?.threads ?? '?'}${d && !d.isolated ? ' (single thread: not isolated)' : ''}`,
      '',
      'Wall-clock time:',
      engineWasRunning
        ? '  engine already running (no download/start-up)'
        : `  download / cache read: ${s((tDownloadEnd || t0) - t0)}${status.missingBytes > 0 ? ` (${Math.round(status.missingBytes / 1e6)} MB downloaded)` : ' (from cache)'}`,
      engineWasRunning ? '' : `  engine start-up: ${s((tStartEnd || tDownloadEnd || t0) - (tDownloadEnd || t0))}`,
      `  recognition: ${s(tEnd - (tStartEnd || t0))}`,
      `  total: ${s(tEnd - t0)}`,
    ].filter((l) => l !== '');
    if (d) {
      const rows = Object.entries(d.stats).sort((a, b) => b[1].ortMs - a[1].ortMs);
      let modelMs = 0;
      lines.push('', 'Recognition by stage (model compute / data copying):');
      for (const [name, st] of rows) {
        const copy = st.jsMs + st.pyMs;
        modelMs += st.ortMs + copy;
        lines.push(`  ${name.padEnd(10)} ${String(st.calls).padStart(4)} calls  ${s(st.ortMs).padStart(7)} compute  ${s(copy).padStart(7)} copying`);
      }
      lines.push(`  Python/OpenCV & rest: ${s(Math.max(0, d.totalMs - modelMs))}`);
      lines.push(`  worker total: ${s(d.totalMs)}`);
    }
    report = lines.join('\n');
  } catch (e) {
    report = [
      `Sheet Music Player — OCR speed test (${sample.label}) FAILED`,
      `Error: ${(e as Error).message}`,
      `After: ${s(performance.now() - t0)}`,
      '',
      ...deviceLines(),
      `WebGPU: ${await webgpuInfo()}`,
    ].join('\n');
    if ((e as Error).message === 'OCR cancelled') {
      panel.close();
      toast('Speed test cancelled');
      return;
    }
  } finally {
    panel.close();
  }
  showReport(report);
}

function showReport(text: string) {
  const scrim = h('div', { class: 'scrim' });
  const close = () => {
    scrim.remove();
    sheet.remove();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Results copied');
    } catch {
      const r = document.createRange();
      r.selectNodeContents(pre);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(r);
      toast('Select all and copy');
    }
  };
  const pre = h('pre', { class: 'speed-report' }, text);
  const share =
    typeof navigator.share === 'function'
      ? h('button', { class: 'btn', onclick: () => void navigator.share({ title: 'OCR speed test', text }).catch(() => {}) }, 'Share…')
      : null;
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': 'Speed test results' },
    sheetHandle({ id: 'speedTest', onClose: close }),
    h('div', { class: 'sheet-title' }, 'Speed test results'),
    pre,
    h(
      'div',
      { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:8px' },
      share,
      h('button', { class: 'btn primary', onclick: () => void copy() }, 'Copy results'),
      h('button', { class: 'btn', onclick: close }, 'Close'),
    ),
  );
  scrim.addEventListener('click', close);
  document.body.append(scrim, sheet);
}
