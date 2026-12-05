"""Ear trainer wheel + progress strip. Opens #/ear-dev (src/ear/dev/wheel.ts hook) and checks geometry, picks, states,
animations, reduced motion and the progress strip. Screenshots go to $OUT_DIR (default /tmp/ear-wheel).
Usage: python3 tests/run.py ear"""
import os, math, sys
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4173/").rstrip("/") + "/#/ear-dev"
OUT = os.environ.get("OUT_DIR", "/tmp/ear-wheel")
os.makedirs(OUT, exist_ok=True)
VIEWS = [(360, 640), (390, 844)]
fails, notes = [], []

def check(cond, msg):
    if not cond: fails.append(msg); print("FAIL:", msg)
    return cond

GEOM = """() => {
  const svg = document.querySelector('.ear-wheel'); const r = svg.getBoundingClientRect();
  const s = r.width / 380, cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const ws = [...svg.querySelectorAll('.wedge')]; const n = ws.length;
  return { s, cx, cy, n, svgW: r.width, svgL: r.left, svgR: r.right,
    sw: document.scrollingElement.scrollWidth, iw: innerWidth,
    wedges: ws.map((g, i) => { const b = g.querySelector('.shape').getBoundingClientRect(); const t = g.querySelector('.label').getBoundingClientRect();
      return { id: g.dataset.id, w: b.width, h: b.height, t: [t.left, t.top, t.right, t.bottom], txt: g.querySelector('.label').textContent }; }) };
}"""

def geometry_checks(page, n, vw, tag):
    g = page.evaluate(GEOM)
    check(g["n"] == n, f"{tag}: wedge count {g['n']} != {n}")
    check(g["sw"] <= g["iw"], f"{tag}: horizontal scroll {g['sw']} > {g['iw']}")
    check(g["svgL"] >= 8 - 0.5 and g["svgR"] <= vw - 8 + 0.5, f"{tag}: wheel outside margins {g['svgL']:.0f}..{g['svgR']:.0f}")
    s, cx, cy = g["s"], g["cx"], g["cy"]
    ro, ri = 168 * s, 62 * s
    mid_arc = 2 * math.pi * ((ro + ri) / 2) / n
    touch_min = 1e9
    clipped = []
    for i, w in enumerate(g["wedges"]):
        a0, a1 = i * 2 * math.pi / n, (i + 1) * 2 * math.pi / n
        am = (a0 + a1) / 2
        # touch size: the wedge is a sector; use min(radial length, arc width at mid radius) and the bbox
        radial = ro - ri
        touch = min(radial, mid_arc) if n > 2 else min(w["w"], w["h"])
        touch_min = min(touch_min, touch)
        l, t, r, b = w["t"]
        for x, y in ((l, t), (r, t), (l, b), (r, b)):
            rr = math.hypot(x - cx, y - cy)
            da = math.atan2(x - cx, -(y - cy)) - am
            da = math.atan2(math.sin(da), math.cos(da))
            if rr < ri - 1 or rr > ro + 1 or abs(da) > (a1 - a0) / 2 + 0.005:
                clipped.append(f"{w['id']}:'{w['txt']}'"); break
    notes.append(f"{tag}: n={n} min touch dimension {touch_min:.1f}px (arc at mid radius {mid_arc:.1f}px, radial {ro-ri:.0f}px)")
    check(touch_min >= 44 or n >= 14 and touch_min >= 40, f"{tag}: touch target {touch_min:.1f}px < 44")
    check(not clipped, f"{tag}: labels outside wedge: {clipped}")
    return g

CENTRE = """() => { const svg = document.querySelector('.ear-wheel'); const d = document.querySelector('.ear-wheel .center .disc').getBoundingClientRect();
  let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
  for (const s of svg.querySelectorAll('.shape')) { const x = s.getBoundingClientRect(); l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom); }
  const sb = svg.getBoundingClientRect();
  return { dx: (l + r) / 2 - (d.left + d.right) / 2, dy: (t + b) / 2 - (d.top + d.bottom) / 2, w: r - l, h: b - t, l, t, r, b, sl: sb.left, sr: sb.right, iw: innerWidth, ih: innerHeight }; }"""

def centred_checks(page, tag, ref_w=None):
    """Donut (union of the wedge shapes) must be centred on the centre button, full size and inside the viewport."""
    m = page.evaluate(CENTRE)
    check(abs(m["dx"]) <= 1 and abs(m["dy"]) <= 1, f"{tag}: donut centre off the button by ({m['dx']:.1f}, {m['dy']:.1f}) px")
    check(m["l"] >= -0.5 and m["t"] >= -0.5 and m["r"] <= m["iw"] + 0.5 and m["b"] <= m["ih"] + 0.5, f"{tag}: wheel bbox outside the viewport {m['l']:.0f},{m['t']:.0f},{m['r']:.0f},{m['b']:.0f}")
    if ref_w: check(abs(m["w"] - ref_w) <= 1.5, f"{tag}: wheel width {m['w']:.1f} != {ref_w:.1f} (a transform was left behind)")
    check(page.evaluate("document.getAnimations().filter(a => a.playState === 'running' || a.effect.getComputedTiming().fill === 'forwards' || a.effect.getComputedTiming().fill === 'both').length") == 0, f"{tag}: animation still running/holding a fill")
    return m

def click_wedge(page, g, i):
    n = g["n"]; am = (i + .5) * 2 * math.pi / n; rm = (168 + 62) / 2 * g["s"]
    page.mouse.click(g["cx"] + rm * math.sin(am), g["cy"] - rm * math.cos(am))

with sync_playwright() as p:
    exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    b = p.chromium.launch(executable_path=exe)
    errors = []
    for vw, vh in VIEWS:
        ctx = b.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.goto(URL)
        page.wait_for_function("window.__ear && window.__ear.ready && window.__ear.wheel")
        page.wait_for_selector(".ear-wheel .wedge")
        for n in range(2, 15):
            tag = f"{vw}x{vh}"
            page.evaluate(f"window.__ear.wheel.demo({n})")
            page.evaluate("window.__ear.wheel.current.enter()")
            page.wait_for_timeout(60)
            g = geometry_checks(page, n, vw, f"{tag} n={n}")
            if n in (2, 3, 5, 9, 14) and vw == 390:
                page.screenshot(path=f"{OUT}/n{n}.png")
            # picks: click every wedge's centre point
            page.evaluate("window.__ear.wheel.picks.length = 0")
            ids = [w["id"] for w in g["wedges"]]
            for i, wid in enumerate(ids):
                click_wedge(page, g, i)
                got = page.evaluate("window.__ear.wheel.picks.at(-1)")
                check(got == wid, f"{tag} n={n}: click wedge {i} gave {got}, wanted {wid}")
        # states / lock / swap / enter / replay on n=5
        page.evaluate("window.__ear.wheel.demo(5)")
        page.wait_for_timeout(700)
        cls = lambda wid: page.evaluate(f"document.querySelector('.ear-wheel .wedge[data-id=\"{wid}\"]').getAttribute('class')")
        W = "window.__ear.wheel.current"
        for st in ("right", "wrong", "missed", "dim"):
            page.evaluate(f"{W}.setState('m3','{st}')")
            check(f"state-{st}" in cls("m3"), f"state class {st}: {cls('m3')}")
        page.evaluate(f"{W}.resetStates()")
        check("state-idle" in cls("m3"), "resetStates -> idle")
        page.evaluate(f"{W}.lock(true); window.__ear.wheel.picks.length = 0")
        g = page.evaluate(GEOM); click_wedge(page, g, 1)
        check(page.evaluate("window.__ear.wheel.picks.length") == 0, "lock(true) must block picks")
        page.evaluate(f"{W}.lock(false)"); click_wedge(page, g, 1)
        check(page.evaluate("window.__ear.wheel.picks.length") == 1, "lock(false) must allow picks")
        page.click(".ear-wheel .center")
        check(page.evaluate("window.__ear.wheel.replays") >= 1, "centre replay callback")
        check(page.get_attribute(".ear-wheel .center", "aria-label") == "Replay", "centre aria-label")
        check(all(page.get_attribute(f".ear-wheel .wedge >> nth={i}", "aria-label") for i in range(5)), "wedge aria-labels")
        # keyboard
        page.evaluate("window.__ear.wheel.picks.length = 0")
        page.focus(".ear-wheel .wedge >> nth=2"); page.keyboard.press("Enter")
        page.focus(".ear-wheel .wedge >> nth=3"); page.keyboard.press("Space")
        check(page.evaluate("window.__ear.wheel.picks.join()") == "m3,M3", f"keyboard picks: {page.evaluate('window.__ear.wheel.picks.join()')}")
        # swap
        res = page.evaluate(f"""async () => {{ const t = performance.now(); await {W}.swap(window.__ear.wheel.mockItems(9)); return performance.now() - t; }}""")
        check(300 < res < 1600, f"swap duration {res:.0f}ms")
        page.wait_for_timeout(100)
        check(page.evaluate("document.querySelectorAll('.ear-wheel .wedge').length") == 9, "swap -> 9 wedges")
        check(page.evaluate("document.getAnimations().filter(a => a.playState === 'running').length") == 0, "swap ends stable (no running animations)")
        page.evaluate(f"{W}.setState('m2','wrong')"); page.evaluate(f"{W}.swap(window.__ear.wheel.mockItems(9))")
        page.wait_for_timeout(1200)
        check("state-idle" in cls("m2"), "same-set swap resets states")
        # enter resolves
        res = page.evaluate(f"""async () => {{ const t = performance.now(); await {W}.enter(); return performance.now() - t; }}""")
        check(res < 1200, f"enter() took {res:.0f}ms")
        # state screenshots at 390
        if vw == 390:
            page.evaluate("window.__ear.wheel.demo(5)"); page.wait_for_timeout(700)
            page.evaluate(f"{W}.setState('m3','wrong'); {W}.setState('M3','missed'); for (const i of ['m2','M2','P4']) {W}.setState(i,'dim');")
            page.wait_for_timeout(1500); page.screenshot(path=f"{OUT}/state_wrong.png")
            page.evaluate(f"{W}.resetStates(); {W}.setState('M3','right'); for (const i of ['m2','M2','P4','m3']) {W}.setState(i,'dim');")
            page.wait_for_timeout(900); page.screenshot(path=f"{OUT}/state_right.png")
            page.evaluate("window.__ear.wheel.demo(14)"); page.wait_for_timeout(700)
            g = page.evaluate(GEOM)
            am = 4.5 * 2 * math.pi / 14; rm = 115 * g["s"]
            page.mouse.move(g["cx"] + rm * math.sin(am), g["cy"] - rm * math.cos(am)); page.mouse.down()
            page.wait_for_timeout(300); page.screenshot(path=f"{OUT}/n14_pressed.png"); page.mouse.up()
            page.evaluate("window.__ear.wheel.demo(5)"); page.wait_for_timeout(700)
            page.evaluate(f"{W}.setCenter({{kind:'playing'}})"); page.wait_for_timeout(500); page.screenshot(path=f"{OUT}/playing.png")
        # progress strips
        for total in (5, 10, 25, 50):
            r = page.evaluate("""(total) => { const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:16px;right:16px;top:4px;z-index:999;background:#fff';
              document.body.append(host); const st = window.__ear.wheel.createProgressStrip(host, total);
              for (let i = 0; i < total; i++) st.set(i, i % 3 ? 'right' : 'wrong'); st.set(Math.min(3, total - 1), 'current');
              return new Promise(res => setTimeout(() => { const hb = host.getBoundingClientRect(); const segs = [...host.querySelectorAll('.ear-seg')].map(s => s.getBoundingClientRect());
              const out = { n: segs.length, ok: segs.every(s => s.left >= hb.left - .5 && s.right <= hb.right + .5), minW: Math.min(...segs.map(s => s.width)), h: hb.height, text: host.querySelector('.ear-strip-text').textContent, sw: document.scrollingElement.scrollWidth, iw: innerWidth };
              if (total === 50 || total === 10) window.__strip = host; else host.remove(); res(out); }, 450)); }""", total)
            check(r["n"] == total and r["ok"] and r["sw"] <= r["iw"], f"strip {total}: {r}")
            check(r["text"] == f"4 of {total}" or total == 5 and r["text"] == "4 of 5", f"strip text {r['text']}")
            notes.append(f"{vw}x{vh} strip {total}: min seg width {r['minW']:.1f}px, height {r['h']:.0f}px")
            if vw == 390 and total in (10, 50):
                page.screenshot(path=f"{OUT}/strip{total}.png", clip={"x": 0, "y": 0, "width": vw, "height": 70})
            page.evaluate("window.__strip && window.__strip.remove(); window.__strip = null")
        # regression: repeated swaps (same set = spin only, changed set = spin + re-pop) must keep the donut centred on the button
        for n in (3, 5, 14):
            page.evaluate(f"window.__ear.wheel.demo({n})"); page.wait_for_timeout(900)
            ref = centred_checks(page, f"{vw}x{vh} n={n} fresh")["w"]
            for k in range(6):
                same = k % 2 == 0
                items = f"window.__ear.wheel.mockItems({n})" if same else f"window.__ear.wheel.mockItems({n}).slice().reverse()"
                page.evaluate(f"{W}.swap({items})"); page.wait_for_timeout(1300)
                centred_checks(page, f"{vw}x{vh} n={n} swap {k+1} ({'same' if same else 'changed'})", ref)
            if vw == 360: page.screenshot(path=f"{OUT}/swap6_n{n}.png")
            page.evaluate(f"{W}.swap(window.__ear.wheel.mockItems({n}))"); page.wait_for_timeout(1300)
        ctx.close()

    # reduced motion
    ctx = b.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    page = ctx.new_page(); page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(URL); page.wait_for_function("window.__ear && window.__ear.wheel")
    page.evaluate("window.__ear.wheel.demo(6)")
    W = "window.__ear.wheel.current"
    page.evaluate(f"{W}.enter(); {W}.setState('m3','wrong'); {W}.setState('M3','missed'); {W}.setState('m2','right'); {W}.setCenter({{kind:'playing'}})")
    page.wait_for_timeout(120)
    na = page.evaluate("document.getAnimations().length")
    check(na == 0, f"reduced motion: {na} animations running")
    page.evaluate(f"{W}.swap(window.__ear.wheel.mockItems(4))"); page.wait_for_timeout(100)
    check(page.evaluate("document.getAnimations().length") == 0, "reduced motion after swap: animations")
    check(page.evaluate("document.querySelectorAll('.ear-wheel .wedge').length") == 4, "reduced motion swap is instant")
    for k in range(6):
        page.evaluate(f"{W}.swap(window.__ear.wheel.mockItems({3 + k % 2}))"); page.wait_for_timeout(50)
        centred_checks(page, f"reduced motion swap {k+1}")
    ctx.close()
    b.close()

print("\n".join(notes))
print("console errors:", errors or "none")
check(not errors, f"console errors: {errors}")
print("RESULT:", "PASS" if not fails else f"{len(fails)} FAIL")
sys.exit(1 if fails else 0)
