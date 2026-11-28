"""
MuseScore import test (.mscz / .mscx via webmscore), headless Chrome.

Usage: npm run build && npx vite preview --port 4250 &  APP_URL=http://localhost:4250/ python3 tests/mscz.py

Fixtures (tests/fixtures/mscz/, OpenScore Lieder, CC0):
- just-for-today.ms4.mscz  MuseScore 4.6 file      + just-for-today.ref.mxl (OpenScore's MusicXML export)
- just-for-today.ms3.mscx  same song, MuseScore 3 format (3.02)
- lindenbaum.ms4.mscz      Schubert, Der Lindenbaum (MuseScore 4.6, lyrics) + lindenbaum.ref.mxl
Checks: title/composer/tracks, measure count and first notes vs the reference, lyrics, playback,
"Export original file" returns the .mscz unchanged, reader cached for offline use, corrupt file message.
"""
import io
import os
import time
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4250/")
FIX = Path(__file__).parent / "fixtures" / "mscz"
OUT = Path(os.environ.get("OUT_DIR", "/tmp/mscz-test"))
OUT.mkdir(parents=True, exist_ok=True)
failures = []


def check(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg)
    if not cond:
        failures.append(msg)


def read_mxl(path):
    z = zipfile.ZipFile(path)
    root = ET.fromstring(z.read("META-INF/container.xml"))
    full = next(el.get("full-path") for el in root.iter() if el.tag.endswith("rootfile"))
    return z.read(full).decode("utf8")


def summary(xml_text, n=12):
    """(measure count of part 1, first n pitches of part 1 as step+octave, lyric count of part 1)"""
    root = ET.fromstring(xml_text.encode())
    p = root.find("part")
    pitches = []
    for note in p.iter("note"):
        pt = note.find("pitch")
        if pt is not None and note.find("chord") is None:
            pitches.append(f"{pt.findtext('step')}{pt.findtext('alter') or ''}{pt.findtext('octave')}")
    lyrics = len(p.findall(".//lyric"))
    return len(p.findall("measure")), pitches[:n], lyrics


def stored_xml(pg, title_part):
    return pg.evaluate(
        """(t) => new Promise(r => { const q = indexedDB.open('sheet-music-player'); q.onsuccess = () => {
            const g = q.result.transaction('scores').objectStore('scores').getAll();
            g.onsuccess = () => { const s = g.result.find(x => x.title.includes(t)); r(s ? new TextDecoder().decode(s.data) : null); q.result.close(); }; }; })""",
        title_part,
    )


def cards(pg):
    return [c.inner_text().split("\n") for c in pg.query_selector_all(".score-card")]


def add(pg, path, expect_title, timeout=120000):
    t = time.time()
    n = len(pg.query_selector_all(".score-card"))
    pg.set_input_files("input[type=file]", str(path))
    pg.wait_for_function(f"document.querySelectorAll('.score-card').length > {n} || /failed|Could not/.test(document.querySelector('#toast')?.textContent || '')", timeout=timeout)
    return round(time.time() - t, 1)


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    toasts = []
    pg.goto(URL)
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=20000)
    pg.reload()
    pg.wait_for_timeout(800)
    pg.evaluate("""() => { const t = document.body; new MutationObserver(() => { const x = document.querySelector('#toast'); if (x) (window.__toasts ??= []).push(x.textContent); }).observe(t, { subtree: true, childList: true, characterData: true }); }""")

    # 1. MuseScore 4 file (first import downloads the reader)
    secs = add(pg, FIX / "just-for-today.ms4.mscz", "Just for Today")
    seen = pg.evaluate("window.__toasts || []")
    check(any("MuseScore file reader" in s for s in seen), f"first import says it loads the reader: {[s for s in seen if 'MuseScore' in s][:2]}")
    c = cards(pg)
    print(f"     ms4 import {secs}s: {c[0][:3]}")
    check(c and c[0][0] == "Just for Today", "MS4: title 'Just for Today'")
    tr = pg.eval_on_selector(".score-card .score-tracks", "e => e.getAttribute('aria-label')")
    check(tr == "2 tracks: Voice, Piano", f"MS4: tracks Voice, Piano ({tr})")
    ref = summary(read_mxl(FIX / "just-for-today.ref.mxl"))
    got = summary(stored_xml(pg, "Just for Today"))
    check(got[0] == ref[0], f"MS4: measures {got[0]} == reference {ref[0]}")
    check(got[1] == ref[1], f"MS4: first notes match reference {got[1][:6]}")
    check(got[2] == ref[2] and got[2] > 0, f"MS4: lyrics {got[2]} == reference {ref[2]}")

    # 2. same song, MuseScore 3 format (.mscx)
    secs = add(pg, FIX / "just-for-today.ms3.mscx", "Just for Today")
    c = cards(pg)
    print(f"     ms3 import {secs}s (reader cached)")
    check(sum(1 for x in c if x[0] == "Just for Today") == 2, "MS3 .mscx imported as a second score")
    got3 = summary(pg.evaluate("""() => new Promise(r => { const q = indexedDB.open('sheet-music-player'); q.onsuccess = () => {
            const g = q.result.transaction('scores').objectStore('scores').getAll();
            g.onsuccess = () => { const s = g.result.find(x => x.sourceName.endsWith('.mscx')); r(new TextDecoder().decode(s.data)); }; }; })"""))
    check(got3[0] == ref[0] and got3[1] == ref[1], f"MS3: measures {got3[0]} and first notes match the reference")

    # 3. Lindenbaum (song cycle titles, composer, lyrics, playback)
    secs = add(pg, FIX / "lindenbaum.ms4.mscz", "Lindenbaum")
    c = cards(pg)
    lin = next((x for x in c if "Lindenbaum" in x[0]), None)
    print(f"     lindenbaum import {secs}s: {lin[:2] if lin else None}")
    check(lin and lin[0] == "Der Lindenbaum (Winterreise, D.911)", "Lindenbaum: title from movement + work title")
    check(lin and lin[1] == "Franz Schubert", "Lindenbaum: composer Franz Schubert")
    refl = summary(read_mxl(FIX / "lindenbaum.ref.mxl"))
    gotl = summary(stored_xml(pg, "Lindenbaum"))
    check(gotl == refl, f"Lindenbaum: measures {gotl[0]}, first notes and {gotl[2]} lyrics match the reference")
    pg.click(".score-card >> text=Der Lindenbaum")
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    nlyr = pg.evaluate("""() => { let n = 0; for (const t of window.__scoreApi.score.tracks) for (const st of t.staves) for (const bar of st.bars) for (const v of bar.voices) for (const be of v.beats) if (be.lyrics && be.lyrics.some(Boolean)) n++; return n; }""")
    check(nlyr > 100, f"Lindenbaum: lyrics shown in the player ({nlyr} beats with lyrics)")
    pg.click(".play-btn")
    pg.wait_for_timeout(2500)
    t1 = pg.text_content(".time")
    pg.click(".play-btn")
    check(not t1.startswith("0:00 "), f"playback advances ({t1})")
    pg.screenshot(path=str(OUT / "lindenbaum.png"))
    pg.goto(URL + "#/")
    pg.wait_for_selector(".score-card")

    # 4. Export original file returns the .mscz unchanged
    card = pg.locator(".score-card", has_text="Der Lindenbaum")
    card.locator("[aria-label^='More actions'], .icon-btn:has-text('⋮')").first.click()
    pg.wait_for_timeout(300)
    with pg.expect_download(timeout=20000) as dl:
        pg.click("text=/Export original file/")
    path = OUT / dl.value.suggested_filename
    dl.value.save_as(path)
    check(path.suffix == ".mscz" and path.read_bytes() == (FIX / "lindenbaum.ms4.mscz").read_bytes(), f"export original: {path.name} identical to the imported file")

    # 5. Reader cached; import works offline
    cached = pg.evaluate("caches.open('smp-mscz').then(c => c.keys()).then(k => k.map(r => r.url.split('/').pop()))")
    check({"webmscore.mjs", "webmscore.lib.wasm", "webmscore.lib.data", "webmscore.lib.mem.wasm"} <= set(cached), f"reader cached for offline use: {sorted(cached)}")
    ctx.set_offline(True)
    pg.reload()
    pg.wait_for_selector(".score-card", timeout=20000)
    variant = OUT / "just-for-today-offline.mscx"
    variant.write_bytes((FIX / "just-for-today.ms3.mscx").read_bytes() + b"\n<!-- offline variant -->\n")
    secs = add(pg, variant, "Just for Today")
    check(sum(1 for x in cards(pg) if x[0] == "Just for Today") == 3, f"offline: .mscx imported without network ({secs}s)")
    ctx.set_offline(False)

    # 6. Corrupt file → clear message, nothing added
    bad = OUT / "broken.mscz"
    bad.write_bytes(b"PK\x03\x04 this is not a real MuseScore file" + os.urandom(200))
    n = len(pg.query_selector_all(".score-card"))
    pg.set_input_files("input[type=file]", str(bad))
    pg.wait_for_function("/failed/.test(document.querySelector('#toast')?.textContent || '')", timeout=60000)
    msg = pg.text_content("#toast")
    check(len(pg.query_selector_all(".score-card")) == n and "MuseScore" in msg, f"corrupt file rejected with a message: {msg[:120]}")

    check(not errs, f"no page errors {errs[:2]}")
    b.close()

print("\nRESULT:", "PASS" if not failures else f"FAIL ({len(failures)})")
