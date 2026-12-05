"""Ear trainer sound + sheet (src/ear/audio.ts, sheet.ts, alphaTex.ts) at #/ear-dev, driven through window.__ear.audio."""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4173/")
OUT = os.environ.get("EAR_SHOTS", "/tmp")
fails = []
def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    ok or fails.append(msg)

HOST_JS = """() => { let h = document.getElementById('sh'); if (h) { h.remove(); }
  h = document.createElement('div'); h.id = 'sh'; h.style.cssText = 'position:fixed;left:0;top:0;width:100%;background:#FFFDF8;z-index:99';
  document.body.appendChild(h); window.A = window.__ear.audio; window.sheet = window.A.createEarSheet(h); return true }"""

# Render a question and wait for the sheet's 'ear-sheet-rendered' event (returns elapsed ms).
SHOW_JS = """async ([call]) => { const h = document.getElementById('sh'); const t0 = performance.now();
  await Promise.race([new Promise(r => { h.addEventListener('ear-sheet-rendered', r, { once: true }); eval(call) }), new Promise(r => setTimeout(r, 4000))]);
  const dt = performance.now() - t0; await new Promise(r => setTimeout(r, 700)); return dt }"""

INFO_JS = """() => { const h = document.getElementById('sh'); const svg = h.querySelector('svg');
  const heads = [...svg.querySelectorAll('text')].filter(t => /[\\uE0A2-\\uE0A4]/.test(t.textContent)).length;
  const acc = [...svg.querySelectorAll('text')].map(t => t.textContent).filter(c => /[\\uE260\\uE262\\uE264\\uE263\\uE261]/.test(c)).join('');
  const lines = [...svg.querySelectorAll(':scope > rect')].filter(r => +r.getAttribute('height') < 3 && +r.getAttribute('width') > 60);
  const top = Math.min(...lines.map(r => r.getBoundingClientRect().top));
  return { heads, accidentals: [...acc].map(c => c.codePointAt(0).toString(16)),
    lines: lines.length, top, hostH: h.getBoundingClientRect().height, hostW: h.getBoundingClientRect().width,
    svgRight: Math.max(...[...h.querySelectorAll('svg')].map(s => s.getBoundingClientRect().right)),
    names: [...h.querySelectorAll('.ear-sheet-name')].map(n => n.textContent),
    caption: h.querySelector('.ear-sheet-caption').textContent,
    popping: h.querySelectorAll('.ear-pop').length,
    scrollW: document.documentElement.scrollWidth } }"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2)
    pg = ctx.new_page()
    errors, sf_reqs = [], []
    pg.on("pageerror", lambda e: errors.append("pageerror " + str(e)))
    pg.on("console", lambda m: errors.append("console " + m.text[:200]) if m.type == "error" else None)
    pg.on("request", lambda r: sf_reqs.append(r.url) if "sonivox.sf2" in r.url else None)
    pg.goto(URL + "#/ear-dev")
    pg.wait_for_function("window.__ear && window.__ear.ready && window.__ear.audio", timeout=60000)
    pg.click("body")  # a real user gesture, as the Play button would be

    # ---------- audio ----------
    pg.evaluate("window.au = window.__ear.audio.createEarAudio()")
    n0 = len(sf_reqs)
    t = pg.evaluate("async () => { const t = performance.now(); await au.preload('piano'); return performance.now() - t }")
    n1 = len(sf_reqs)
    check(n1 - n0 <= 1, f"first preload fetched the soundfont at most once ({n1 - n0} request, {t:.0f} ms)")
    pg.evaluate("au.preload('piano')"); pg.evaluate("au.preload('guitar')")
    pg.evaluate("async () => { await au.preload('piano'); await au.preload('guitar') }")
    check(len(sf_reqs) == n1, f"second preload (piano, guitar) did not refetch the soundfont ({len(sf_reqs) - n1} extra requests)")

    DUR = """async ([k, i, bpm]) => { const A = window.__ear.audio; const q = A.sampleQuestion(k);
      const t0 = performance.now(); await au.play(q, { instrument: i, tempoBpm: bpm }); const dt = performance.now() - t0;
      return { dt, exp: A.playDurationMs(q, bpm), prep: au.stats.lastPrepareMs } }"""
    kinds = [("m3up", "ascending"), ("ninthDown", "descending"), ("tritoneTogether", "together"), ("cBlock", "block"),
             ("cArp", "arpeggio"), ("cBoth", "arpeggio+block"), ("fsDim7Arp", "arpeggio")]
    for inst in ("piano", "guitar"):
        for k, style in kinds:
            r = pg.evaluate(DUR, [k, inst, 160])
            ok = r["exp"] - 150 <= r["dt"] <= r["exp"] + 1200
            check(ok, f"{inst} {k} ({style}) play() resolved in {r['dt']:.0f} ms (expected ~{r['exp']:.0f}, prepare {r['prep']:.0f} ms)")
    # tempo scales the duration
    a = pg.evaluate(DUR, ["cArp", "piano", 72]); c = pg.evaluate(DUR, ["cArp", "piano", 144])
    check(1.6 < a["dt"] / c["dt"] < 2.3, f"72 bpm takes ~2x as long as 144 bpm ({a['dt']:.0f} vs {c['dt']:.0f} ms)")

    # stop() cuts off immediately and resolves the pending play()
    r = pg.evaluate("""async () => { const q = window.__ear.audio.sampleQuestion('cArp'); const t0 = performance.now();
      const pr = au.play(q, { instrument: 'piano', tempoBpm: 72 }); await new Promise(r => setTimeout(r, 900));
      const ts = performance.now(); au.stop(); await pr; return { total: performance.now() - t0, afterStop: performance.now() - ts } }""")
    check(r["afterStop"] < 250 and r["total"] < 2500, f"stop() interrupted a 4.2 s playback after {r['total']:.0f} ms (resolved {r['afterStop']:.0f} ms after stop)")

    # replay quickly, twice, and Next-style restart while playing
    r = pg.evaluate("""async () => { const q = window.__ear.audio.sampleQuestion('m3up'); const s = { instrument: 'piano', tempoBpm: 144 };
      const out = []; for (let n = 0; n < 2; n++) { const t0 = performance.now(); await au.play(q, s); out.push([performance.now() - t0, au.stats.lastPrepareMs]) }
      const p1 = au.play(q, s); await new Promise(r => setTimeout(r, 250)); const t1 = performance.now(); const p2 = au.play(q, s);
      await Promise.all([p1, p2]); return { out, restart: performance.now() - t1, loads: au.stats.loads, plays: au.stats.plays } }""")
    check(all(o[0] < 2200 for o in r["out"]), f"two quick replays both finished ({[round(o[0]) for o in r['out']]} ms)")
    check(r["out"][1][1] < 60, f"replay prepare latency {r['out'][1][1]:.1f} ms (same score is reused, no re-render)")
    check(r["restart"] < 2300, f"restart while playing finished ({r['restart']:.0f} ms)")

    # one sound per request, the right one (real engine events in au.log): sequential plays, then rapid-fire requests
    r = pg.evaluate("""async () => { const A = window.__ear.audio; const s = { instrument: 'piano', tempoBpm: 240 };
      const a3 = A.createEarAudio(); await a3.preload('piano');
      const qs = ['m3up', 'cBlock', 'ninthDown', 'm3up'].map((k) => A.sampleQuestion(k));
      for (const q of qs) await a3.play(q, s);                                    // 4 sequential plays -> 4 starts
      const seqStarts = a3.stats.starts, seqPlays = a3.log.filter((e) => e.ev === 'play()').length;
      const w = (ms) => new Promise((r) => setTimeout(r, ms));
      const b0 = a3.log.filter((e) => e.ev === 'play()').length, s0 = a3.stats.starts;
      a3.play(qs[0], s); a3.play(qs[1], s); const last = a3.play(qs[2], s);       // same tick: only the last is ever started
      await last; await w(300);
      const burstPlays = a3.log.filter((e) => e.ev === 'play()').length - b0, burstStarts = a3.stats.starts - s0;
      const b1 = a3.log.filter((e) => e.ev === 'play()').length;
      a3.play(qs[0], s); await w(40); a3.play(qs[1], s); await w(40); a3.stop(); a3.play(qs[3], s); await w(1500); a3.stop(); await w(300);
      const out = { seqStarts, seqPlays, burstPlays, burstStarts, stale: a3.stats.stale, mism: a3.log.filter((e) => e.ev === 'play()' && e.want !== e.tex).length,
                    interleaved: a3.log.filter((e) => e.ev === 'play()').length - b1, cancelledOk: a3.stats.cancelled >= 0, stalePost: a3.stats.stale };
      a3.destroy(); return out }""")
    check(r["seqPlays"] == 4 and r["seqStarts"] == 4, f"4 sequential plays -> 4 engine play() and 4 real starts ({r['seqPlays']}/{r['seqStarts']})")
    check(r["burstPlays"] == 1 and r["burstStarts"] == 1, f"3 play() requests in one tick -> exactly one engine start ({r['burstPlays']}/{r['burstStarts']})")
    check(r["stale"] == 0 and r["mism"] == 0, f"no stale start, the engine always held the planned score (stale {r['stale']}, mismatches {r['mism']})")

    # first play right after creation, without preload (AudioContext starts from the gesture)
    r = pg.evaluate("""async () => { const a2 = window.__ear.audio.createEarAudio(); const q = window.__ear.audio.sampleQuestion('m3up');
      const t0 = performance.now(); const pr = a2.play(q, { instrument: 'guitar', tempoBpm: 160 }); await pr;
      const r = { dt: performance.now() - t0, start: a2.stats.lastStartMs }; a2.destroy(); return r }""")
    check(r["dt"] < 3500, f"cold first play (no preload) works: time to start {r['start']:.0f} ms, finished after {r['dt']:.0f} ms")
    check(pg.locator(".ear-audio-host").count() == 1, "destroy() removed the hidden host of that instance (only the shared test instance remains)")

    # ---------- the sounds themselves: offline render with the app's audio export path ----------
    P = pg.evaluate("async () => { const A = window.__ear.audio; return { piano: await A.renderPcm(A.sampleQuestion('m3up'), 'piano'), guitar: await A.renderPcm(A.sampleQuestion('m3up'), 'guitar'), "
                    "pb: await A.renderPcm(A.sampleQuestion('cBlock'), 'piano'), gb: await A.renderPcm(A.sampleQuestion('cBlock'), 'guitar') } }")
    for k, v in P.items():
        check(v["peak"] > 0.05 and v["rms"] > 0.01 and v["peak"] <= 1.0 and v["seconds"] > 3, f"{k}: not silent, finite (peak {v['peak']:.2f}, rms {v['rms']:.3f}, {v['seconds']:.1f} s)")
    pp, gg = P["piano"], P["guitar"]
    check(abs(pp["f0"] - 329.6) < 8, f"piano first note E4 ~330 Hz (peak at {pp['f0']:.0f} Hz)")
    check(abs(gg["f0"] - 329.6) < 8 or abs(gg["f0"] / 329.6 - round(gg["f0"] / 329.6)) < 0.03, f"guitar first note is E4 (strongest partial {gg['f0']:.0f} Hz)")
    d_cent = abs(pp["centroid"] - gg["centroid"]) / pp["centroid"]
    n = min(len(pp["env"]), len(gg["env"]))
    pe = [x / max(pp["env"]) for x in pp["env"][:n]]; ge = [x / max(gg["env"]) for x in gg["env"][:n]]
    d_env = sum(abs(x - y) for x, y in zip(pe, ge)) / n
    check(d_cent > 0.1 or d_env > 0.05, f"piano and guitar differ (centroid {pp['centroid']:.0f} vs {gg['centroid']:.0f} Hz, envelope diff {d_env:.2f})")
    check(gg["decay25"] < 3.0, f"guitar decays like a pluck, not an organ (falls to 25 % in {gg['decay25']:.1f} s)")

    # ---------- sheet ----------
    pg.evaluate(HOST_JS)
    ms = pg.evaluate(SHOW_JS, ["sheet.clear()"]); info = pg.evaluate(INFO_JS)
    check(info["heads"] == 0 and info["lines"] == 5, f"clear(): staff with 0 noteheads, {info['lines']} lines ({ms:.0f} ms)")
    pg.screenshot(path=f"{OUT}/ear_audio_blank.png")
    top0, h0 = info["top"], info["hostH"]
    CASES = [("m3up", 2, ["E4", "G4"], 'Minor 3rd · up'), ("ninthDown", 2, ["G5", "F4"], 'Major 9th · down'),
             ("tritoneTogether", 2, None, 'Tritone'), ("cBlock", 3, None, 'C major'), ("cArp", 3, ["C4", "E4", "G4"], 'C major · arpeggio'),
             ("cBoth", 6, ["C4", "E4", "G4"], 'C major · both'), ("fsDim7Arp", 4, ["F♯3", "A3", "C4", "E♭4"], 'F♯ dim7'),
             ("fsDim7Block", 4, None, 'F♯ dim7 block'), ("dblFlat", 4, None, 'dbl flat'), ("lowLedger", 2, ["A2", "E3"], 'low'), ("highLedger", 2, ["E6", "A5"], 'high')]
    times = []
    for k, heads, names, cap in CASES:
        ms = pg.evaluate(SHOW_JS, [f"sheet.reveal(A.sampleQuestion('{k}'), {cap!r})"]); info = pg.evaluate(INFO_JS); times.append(ms)
        ok = info["heads"] == heads and info["caption"] == cap
        if names is not None: ok = ok and info["names"] == names
        check(ok, f"reveal {k}: {info['heads']} noteheads (want {heads}), caption {info['caption']!r}, names {info['names']}")
        check(abs(info["top"] - top0) < 1.0 and info["hostH"] == h0, f"  {k}: staff pinned (top {info['top']:.1f} vs {top0:.1f}), host height {info['hostH']:.0f} constant")
        check(info["svgRight"] <= info["hostW"] + 1 and info["scrollW"] <= 360, f"  {k}: fits 360 px (svg right {info['svgRight']:.0f}, page scrollWidth {info['scrollW']})")
        if k in ("m3up", "cBlock"): pg.screenshot(path=f"{OUT}/ear_audio_{'interval' if k == 'm3up' else 'chord'}.png")
        if k == "ninthDown": pg.screenshot(path=f"{OUT}/ear_audio_ninth.png")
        if k == "fsDim7Arp": pg.screenshot(path=f"{OUT}/ear_audio_dim7.png")
        if k == "lowLedger": pg.screenshot(path=f"{OUT}/ear_audio_low.png")
    check(max(times) < 300, f"re-render under 300 ms (max {max(times):.0f}, mean {sum(times)/len(times):.0f} ms; includes the 700 ms settle? no: measured to render event)")
    info = pg.evaluate(INFO_JS)
    # accidentals follow the spelling (F#3 sharp, Eb4 flat)
    pg.evaluate(SHOW_JS, ["sheet.reveal(A.sampleQuestion('fsDim7Arp'), 'x')"]); info = pg.evaluate(INFO_JS)
    check(info["accidentals"] == ["e262", "e260"], f"spelled accidentals: sharp then flat {info['accidentals']}")
    pg.evaluate(SHOW_JS, ["sheet.reveal(A.sampleQuestion('bSharpEdge'), 'x')"]); info = pg.evaluate(INFO_JS)
    check(info["names"] == ["G♯3", "B♯3"] and info["accidentals"] == ["e262", "e262"], f"B#3 is spelled B#3, not C4: names {info['names']}")
    # back to blank
    pg.evaluate(SHOW_JS, ["sheet.clear()"]); info = pg.evaluate(INFO_JS)
    check(info["heads"] == 0 and info["names"] == [] and info["caption"] == "" and abs(info["top"] - top0) < 1, "clear() after a reveal empties notes, names and caption; staff did not move")
    # animation: notes animate in, and not under reduced motion
    pg.evaluate("sheet.reveal(A.sampleQuestion('cArp'), 'x')"); pg.wait_for_timeout(120)
    anim = pg.evaluate("[...document.querySelectorAll('#sh .ear-pop')].map(e => getComputedStyle(e).animationName)")
    check(len(anim) == 3 and all(a == "ear-pop-in" for a in anim), f"noteheads animate in ({len(anim)} animated groups)")
    ctx2 = b.new_context(viewport={"width": 360, "height": 640}, reduced_motion="reduce")
    pg2 = ctx2.new_page(); pg2.goto(URL + "#/ear-dev"); pg2.wait_for_function("window.__ear && window.__ear.ready && window.__ear.audio")
    pg2.evaluate(HOST_JS); pg2.evaluate(SHOW_JS, ["sheet.reveal(A.sampleQuestion('cArp'), 'x')"]); i2 = pg2.evaluate(INFO_JS)
    check(i2["popping"] == 0 and i2["heads"] == 3, f"reduced motion: no animation classes ({i2['popping']}), notes still shown")
    ctx2.close()
    # destroy cleans up
    pg.evaluate("sheet.destroy()")
    check(pg.evaluate("document.getElementById('sh').children.length") == 0, "sheet.destroy() empties the host")
    pg.evaluate("au.destroy()")
    check(pg.locator(".ear-audio-host").count() == 0, "audio.destroy() removed the hidden alphaTab host")

    errs = [e for e in errors if "favicon" not in e]
    check(not errs, f"no console/page errors {errs[:3]}")
    b.close()
print("FAILURES:", len(fails))
raise SystemExit(1 if fails else 0)
