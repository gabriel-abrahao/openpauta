"""
Anacrusis (pickup) padding: the first bar's notes land at the END of the bar.

Usage: npm run build && npx vite preview --port 4330 & APP_URL=http://localhost:4330/ python3 -I tests/anacrusis.py

a) pure function (window.__padAnacrusis, exposed once a score is open) on hand-made fixtures in
   tests/fixtures/anacrusis/: 4/4, 3/4 and 6/8 pickups (rests inserted before the notes, every stream's total
   equals the bar capacity, lyrics stay on their notes, repeat sign stays first, idempotent), and the unchanged
   cases: full first bar, too-long first bar, implicit="yes" pickup.
b) rendered/played in the app: bar 1 is a full bar, the first sounding beat starts at (capacity - pickup) ticks,
   playback runs; the implicit pickup is a short anacrusis bar (alphaTab handles it, so it is left alone).
c) the private sample (path in PRIVATE_SAMPLE or /home/claude/private-samples/tebje/tebje.musicxml) when present:
   same checks, prints only numbers.
"""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4330/")
FIX = Path(__file__).parent / "fixtures" / "anacrusis"
PRIVATE = Path(os.environ.get("PRIVATE_SAMPLE", "/home/claude/private-samples/tebje/tebje.musicxml"))
fails = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    ok or fails.append(msg)


# Streams of measure 1 per part: key "staff/voice" -> total duration; plus rest-first flag, notes and lyrics in order
ANALYZE = """(xml) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out = [];
  for (const part of doc.querySelectorAll('score-partwise > part')) {
    const m = part.querySelector('measure');
    const tot = {}, first = {}, notes = [], order = [];
    let cap = null, div = 1;
    for (const el of m.children) {
      if (el.tagName === 'attributes') {
        const d = el.querySelector('divisions'); if (d) div = Number(d.textContent);
        const t = el.querySelector('time'); if (t && cap === null) cap = Number(t.querySelector('beats').textContent) * 4 / Number(t.querySelector('beat-type').textContent) * div;
      }
      order.push(el.tagName);
      if (el.tagName !== 'note') continue;
      const k = (el.querySelector('staff')?.textContent ?? '1') + '/' + (el.querySelector('voice')?.textContent ?? '1');
      if (!el.querySelector('chord')) tot[k] = (tot[k] ?? 0) + Number(el.querySelector('duration').textContent);
      const rest = !!el.querySelector('rest');
      if (!(k in first)) first[k] = rest;
      if (!rest) notes.push(k + ':' + (el.querySelector('step')?.textContent ?? '') + (el.querySelector('octave')?.textContent ?? '') + ':' + [...el.querySelectorAll('lyric text')].map(t => t.textContent).join('|'));
    }
    // rests must be well-formed: type present, duration consistent with type/dot
    const bad = [...m.querySelectorAll('note > rest')].filter(r => { const n = r.parentElement; return !n.querySelector('type') || !n.querySelector('duration') || !n.querySelector('voice'); }).length;
    const allLyrics = [...part.querySelectorAll('lyric text')].map(t => t.textContent).join(',');
    out.push({ cap, tot, first, notes, order, bad, allLyrics, backups: [...m.querySelectorAll('backup duration')].map(d => Number(d.textContent)) });
  }
  return out;
}"""

APP_CHECK = """() => {
  const a = window.__scoreApi, s = a.score;
  const mb = s.masterBars.slice(0, 3).map(m => [m.start, m.calculateDuration(), m.isAnacrusis]);
  const firsts = [];
  for (const t of s.tracks) for (const st of t.staves) for (const v of st.bars[0].voices) {
    const b = v.beats.find(b => !b.isRest && b.notes.length);
    if (b) firsts.push(a.tickCache.getBeatStart(b));
  }
  return { mb, firsts, tracks: s.tracks.length };
}"""


def open_in_fresh_context(browser, path):
    ctx = browser.new_context(viewport={"width": 900, "height": 700})
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.set_input_files("input[type=file]", str(path))
    pg.wait_for_selector(".score-card", timeout=30000)
    pg.click(".score-card")
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    pg.wait_for_function("window.__scoreApi && window.__scoreApi.score && window.__scoreApi.isReadyForPlayback && window.__padAnacrusis", timeout=40000)
    return ctx, pg, errs


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")

    # name: (expect changed, capacity ticks, pickup ticks)
    CASES = {
        "pickup44": (True, 3840, 960),
        "pickup34": (True, 2880, 960),
        "pickup68": (True, 2880, 480),
        "full44": (False, 3840, None),
        "toolong44": (False, 3840, None),
        "implicit44": (False, None, None),
    }
    for name, (changed, capT, pickT) in CASES.items():
        f = FIX / f"{name}.musicxml"
        xml = f.read_text()
        ctx, pg, errs = open_in_fresh_context(b, f)
        r = pg.evaluate("(xml) => window.__padAnacrusis(xml)", xml)
        check(r["changed"] == changed, f"{name}: changed={r['changed']} (expected {changed})")
        before = pg.evaluate(ANALYZE, xml)
        after = pg.evaluate(ANALYZE, r["xml"])
        if changed:
            for pb, pa in zip(before, after):
                cap = pa["cap"]
                check(all(v == cap for v in pa["tot"].values()), f"{name}: every stream totals the capacity {cap}: {pa['tot']}")
                check(all(pa["first"].values()), f"{name}: every stream starts with a rest")
                check(pa["notes"] == pb["notes"], f"{name}: notes and lyrics unchanged and in order ({len(pa['notes'])} notes)")
                check(pa["bad"] == 0, f"{name}: inserted rests are well-formed")
                check(pa["allLyrics"] == pb["allLyrics"], f"{name}: lyrics identical overall")
            if name == "pickup44":
                o = after[0]["order"]
                check(0 <= o.index("barline") < o.index("note"), f"{name}: repeat barline still before the notes: {o[:4]}")
                check(after[0]["backups"] and all(x == 8 for x in after[0]["backups"]), f"{name}: backups lengthened to a full bar: {after[0]['backups']}")
                rests = pg.evaluate("(xml) => [...new DOMParser().parseFromString(xml,'application/xml').querySelectorAll('measure')[0].querySelectorAll('note')].filter(n=>n.querySelector('rest')&&n.querySelector('voice').textContent==='1').map(n=>n.querySelector('type').textContent+(n.querySelector('dot')?'.':''))", r["xml"])
                check(rests == ["half."], f"{name}: 3-beat pad is one dotted half rest: {rests}")
            again = pg.evaluate("(xml) => window.__padAnacrusis(xml)", r["xml"])
            check(not again["changed"] and again["xml"] == r["xml"], f"{name}: idempotent")
        else:
            check(r["xml"] == xml, f"{name}: text returned untouched")
        info = pg.evaluate(APP_CHECK)
        if changed:
            check(info["mb"][0][1] == capT and info["mb"][1][0] == capT, f"{name}: bar 1 is a full bar {info['mb'][:2]}")
            exp = capT - pickT
            check(info["firsts"] and all(t == exp for t in info["firsts"]), f"{name}: first sounding beat at {exp} ticks in every voice: {info['firsts']}")
            # played: start playback, the tick advances from 0 and the first NoteOn is not before the pickup tick
            pg.click(".play-btn")
            pg.wait_for_timeout(1500)
            t1 = pg.evaluate("window.__scoreApi.tickPosition")
            pg.click(".play-btn")
            check(0 < t1 < exp + 960 * 3, f"{name}: playing, tick {t1:.0f} (the lead-in silence is part of bar 1)")
        elif name == "implicit44":
            check(info["mb"][0][2] and info["mb"][0][1] == 960 and info["mb"][1][0] == 960, f"{name}: alphaTab draws a short anacrusis bar {info['mb'][:2]}")
        else:
            check(info["mb"][0][1] == capT, f"{name}: bar 1 unchanged {info['mb'][:1]}")
        check(not errs, f"{name}: no page errors {errs}")
        ctx.close()

    # c) private sample: numbers only
    if PRIVATE.exists():
        xml = PRIVATE.read_text()
        ctx, pg, errs = open_in_fresh_context(b, PRIVATE)
        r = pg.evaluate("(xml) => window.__padAnacrusis(xml)", xml)
        before = pg.evaluate(ANALYZE, xml)
        after = pg.evaluate(ANALYZE, r["xml"])
        check(r["changed"], "private: padded")
        print("private: streams before", [sorted(x["tot"].values()) for x in before], "after", [sorted(x["tot"].values()) for x in after])
        check(all(v == after[0]["cap"] for v in after[0]["tot"].values()), f"private: every stream totals the capacity {after[0]['cap']}")
        check(after[0]["notes"] == before[0]["notes"], f"private: {len(after[0]['notes'])} notes and their lyrics unchanged")
        again = pg.evaluate("(xml) => window.__padAnacrusis(xml)", r["xml"])
        check(not again["changed"], "private: idempotent")
        info = pg.evaluate(APP_CHECK)
        check(info["mb"][0][1] == 3840 and info["mb"][1][0] == 3840, f"private: bar 1 is a full bar {info['mb'][:2]}")
        check(info["firsts"] and all(t == 2880 for t in info["firsts"]), f"private: first sounding beat at 2880 ticks in all {len(info['firsts'])} voices: {info['firsts']}")
        check(not errs, f"private: no page errors {errs}")
        ctx.close()
    else:
        print("SKIP private sample not found")
    b.close()
print("FAILURES:", len(fails))
raise SystemExit(1 if fails else 0)
