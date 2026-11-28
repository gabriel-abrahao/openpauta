"""My Voice (choir practice): off by default without prompting; choosing a voice, persistence,
solo/karaoke, balance volumes, display modes, piano follows, loop + speed ramp, starting note/chord,
practice audio (WAV), sharing the score for a voice (and importing it), ?voice= links, turning it off.

Usage: npm run build && npx vite preview --port 4220 & APP_URL=http://localhost:4220/ python3 tests/my_voice.py [screenshot-dir]
"""
import os
import sys
import time

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4220/")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/my-voice-test"
HERE = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
failures = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        failures.append(msg)


def mv_label(pg):
    return pg.text_content(".mv-btn").strip()


def open_mv(pg):
    if pg.evaluate("document.querySelector('.mv-sheet').hidden"):
        pg.click(".mv-btn")
    pg.wait_for_selector(".mv-sheet:not([hidden])")


def close_sheets(pg):
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(200)


def set_range(pg, aria, value):
    pg.evaluate(
        """([aria, v]) => { const e = document.querySelector(`input[aria-label="${aria}"]`); e.value = String(v);
        e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); }""",
        [aria, value],
    )


def set_num(pg, aria, value):
    pg.fill(f"input[aria-label='{aria}']", str(value))
    pg.dispatch_event(f"input[aria-label='{aria}']", "change")
    pg.wait_for_timeout(150)


def open_score(pg, name_part):
    pg.click(f".score-card:has-text('{name_part}') .score-main")
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(300)


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, accept_downloads=True)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(800)
    pg.click("text=Add sample score")
    pg.wait_for_selector(".score-card")
    open_score(pg, "Ode to Joy")

    # 1. off by default, no prompt
    check(mv_label(pg) == "🎤", f"off by default: button shows {mv_label(pg)!r}")
    check(pg.evaluate("document.querySelector('.mv-sheet').hidden") is True, "no prompt: My Voice sheet not opened by itself")
    check(pg.evaluate("Object.values(window.__myVoiceVolumes || {0: 1}).every(v => v === 1)"), "volumes untouched while off")

    # 2. choose a voice; persists
    open_mv(pg)
    check("Nothing changes until you pick a voice" in pg.text_content(".mv-sheet"), "sheet explains the optional mode")
    pg.select_option("select[aria-label='My voice']", label="Flute")
    pg.wait_for_timeout(500)
    check(mv_label(pg) == "🎤 Flute", f"button shows the voice: {mv_label(pg)!r}")
    vols = pg.evaluate("window.__myVoiceVolumes")
    check(vols == {"0": 1, "1": 0.6}, f"default balance me 100% / others 60%: {vols}")
    pg.screenshot(path=f"{OUT}/1-sheet-portrait.png")
    close_sheets(pg)
    pg.reload()
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(400)
    check(mv_label(pg) == "🎤 Flute", "voice persists after reload")

    # 3. balance sliders change track volumes
    open_mv(pg)
    set_range(pg, "Other voices volume", 30)
    set_range(pg, "Me volume", 120)
    vols = pg.evaluate("window.__myVoiceVolumes")
    check(vols == {"0": 1.2, "1": 0.3}, f"sliders → volumes: {vols}")
    pg.click("button[aria-label='Cello is accompaniment']")
    set_range(pg, "Accompaniment volume", 50)
    vols = pg.evaluate("window.__myVoiceVolumes")
    check(vols == {"0": 1.2, "1": 0.5}, f"cello as accompaniment → accompaniment volume: {vols}")

    # 4. solo / karaoke reflected in the mixer
    pg.click("button[aria-label='Solo me']")
    pg.wait_for_timeout(200)
    close_sheets(pg)
    pg.click(".mixer-btn")
    solo_on = pg.eval_on_selector_all(".ms-btn.solo.on", "e => e.map(x => x.getAttribute('aria-label'))")
    check(solo_on == ["Solo Flute"], f"solo me → mixer solo: {solo_on}")
    close_sheets(pg)
    open_mv(pg)
    pg.click("button[aria-label='Hide my voice (karaoke)']")
    pg.wait_for_timeout(200)
    close_sheets(pg)
    pg.click(".mixer-btn")
    mute_on = pg.eval_on_selector_all(".ms-btn.mute.on", "e => e.map(x => x.getAttribute('aria-label'))")
    solo_on = pg.eval_on_selector_all(".ms-btn.solo.on", "e => e.map(x => x.getAttribute('aria-label'))")
    check(mute_on == ["Mute Flute"] and solo_on == [], f"karaoke → mixer mute Flute, no solo: mute={mute_on} solo={solo_on}")
    close_sheets(pg)
    open_mv(pg)
    pg.click("button[aria-label='Hide my voice (karaoke)']")  # un-hide
    pg.wait_for_timeout(200)

    # 5. display modes
    pg.click(".mv-sheet .seg:has-text('Only mine')")
    pg.wait_for_timeout(800)
    check(pg.evaluate("window.__scoreApi.tracks.length") == 1, "only my staff → 1 rendered track")
    pg.click(".mv-sheet .seg:has-text('Mine + faded')")
    pg.wait_for_timeout(800)
    faded = pg.evaluate("[window.__scoreApi.tracks.length, !!window.__scoreApi.score.tracks[1].staves[0].bars[0].style, !!window.__scoreApi.score.tracks[0].staves[0].bars[0].style]")
    check(faded == [2, True, False], f"mine + faded → 2 tracks, cello styled grey, flute not: {faded}")
    pg.screenshot(path=f"{OUT}/2-faded.png")
    pg.click(".mv-sheet .seg:has-text('All')")
    pg.wait_for_timeout(600)
    check(pg.evaluate("!window.__scoreApi.score.tracks[1].staves[0].bars[0].style"), "all → grey styles removed")

    # 6. piano follows my voice
    close_sheets(pg)
    pg.click("button.piano-toggle")
    pg.wait_for_selector("div.piano")
    pg.click("[aria-label='Stop']")
    pg.click(".play-btn")
    lit = set()
    t = time.time()
    while time.time() - t < 2.5:
        for trs in pg.evaluate("window.__piano.litSnapshot()").values():
            lit.update(trs)
        time.sleep(0.1)
    pg.click(".play-btn")
    check(lit == {0}, f"piano lights only my voice (track 0): {lit}")

    # 7. loop bars 2–3 + speed ramp
    open_mv(pg)
    set_num(pg, "Loop from bar", 2)
    set_num(pg, "Loop to bar", 3)
    loop23 = None
    pg.click("button[aria-label='Speed ramp']")
    pg.click("button[aria-label='Loop']")
    pg.wait_for_timeout(300)
    st = pg.evaluate("(() => { const a = window.__scoreApi, s = a.score; return {loop: a.isLooping, start: a.playbackRange && a.playbackRange.startTick, want: s.masterBars[1].start, end: a.playbackRange && a.playbackRange.endTick, wantEnd: s.masterBars[2].start + s.masterBars[2].calculateDuration(), speed: a.playbackSpeed}; })()")
    check(st["loop"] and st["start"] == st["want"] and st["end"] == st["wantEnd"], f"loop bars 2–3 → range set: {st}")
    check(abs(st["speed"] - 0.7) < 1e-6, f"speed ramp starts at 70%: {st['speed']}")
    pg.screenshot(path=f"{OUT}/3-loop-piano.png")
    # wrap test on a 1-bar loop (headless audio runs slowly)
    set_num(pg, "Loop to bar", 2)
    close_sheets(pg)
    pg.click(".play-btn")
    t = time.time()
    status = ""
    while time.time() - t < 40:
        status = pg.evaluate("document.querySelector('.mv-loop-status').textContent")
        if "repetition 2" in status:
            break
        time.sleep(0.25)
    ticks_ok = pg.evaluate("(() => { const a = window.__scoreApi; return a.tickPosition >= a.playbackRange.startTick && a.tickPosition <= a.playbackRange.endTick; })()")
    speed = pg.evaluate("window.__scoreApi.playbackSpeed")
    pg.click(".play-btn")
    check("repetition 2" in status and ticks_ok, f"playback wraps inside the loop: {status!r}")
    check(abs(speed - 0.8) < 1e-6, f"speed ramp +10% after a repetition: {speed}")

    # 8. starting note / chord (loop start = bar 2: flute G4, cello C3)
    pg.evaluate("window.__pianoEvents = []")
    open_mv(pg)
    pg.click("text=🎵 My note")
    pg.click("text=🎶 Chord")  # cello is accompaniment here → only the voices
    pg.click("button[aria-label='Cello is accompaniment']")  # cello back to "other voice"
    pg.click("text=🎶 Chord")
    ev = pg.evaluate("window.__pianoEvents.filter(e => e.type === 'preview').map(e => e.names)")
    check(ev == [["G4"], ["G4"], ["C3", "G4"]], f"my note G4; chord without accompaniment G4, with cello as voice C3+G4: {ev}")

    # 9. practice audio (WAV download)
    t = time.time()
    with pg.expect_download(timeout=120000) as dl:
        pg.click("text=🔊 Practice audio")
    path = f"{OUT}/practice.wav"
    dl.value.save_as(path)
    info = pg.evaluate("window.__practiceAudio")
    with open(path, "rb") as f:
        head = f.read(44)
    check(head[:4] == b"RIFF" and head[8:12] == b"WAVE", "practice audio is a WAV file")
    check(14 <= info["seconds"] <= 30, f"practice audio duration plausible (song ~19 s): {info} name={dl.value.suggested_filename!r} in {time.time()-t:.1f}s")

    # 10. share the score for this voice → import elsewhere selects My Voice
    with pg.expect_download(timeout=30000) as dl:
        pg.click("text=📄 Score for this voice")
    name = dl.value.suggested_filename
    shared = f"{OUT}/{name}"
    dl.value.save_as(shared)
    check(name == "Ode to Joy (Flute).musicxml", f"shared score named after the voice: {name!r}")
    pg2 = b.new_context(viewport={"width": 390, "height": 844}).new_page()
    pg2.goto(URL)
    pg2.wait_for_timeout(800)
    pg2.set_input_files("input[type=file]", shared)
    pg2.wait_for_selector(".score-card")
    open_score(pg2, "Ode to Joy")
    check(mv_label(pg2) == "🎤 Flute", f"importing the shared file selects My Voice: {mv_label(pg2)!r}")
    pg2.context.close()

    # 11. landscape screenshot with the sheet open
    pg.set_viewport_size({"width": 844, "height": 390})
    pg.wait_for_timeout(500)
    pg.screenshot(path=f"{OUT}/4-landscape-sheet.png")
    close_sheets(pg)
    pg.screenshot(path=f"{OUT}/5-landscape-bar.png")
    pg.set_viewport_size({"width": 390, "height": 844})
    pg.wait_for_timeout(300)

    # 12. None restores
    open_mv(pg)
    pg.select_option("select[aria-label='My voice']", value="")
    pg.wait_for_timeout(600)
    st = pg.evaluate("(() => { const a = window.__scoreApi; return {tracks: a.tracks.length, loop: a.isLooping, range: a.playbackRange, speed: a.playbackSpeed}; })()")
    vols = pg.evaluate("window.__myVoiceVolumes")
    check(mv_label(pg) == "🎤", f"None → button off: {mv_label(pg)!r}")
    check(st == {"tracks": 2, "loop": False, "range": None, "speed": 1}, f"None → all tracks, loop off, speed back: {st}")
    check(vols == {"0": 1, "1": 1}, f"None → volumes back to 100%: {vols}")
    close_sheets(pg)
    pg.click(".mixer-btn")
    on = pg.eval_on_selector_all(".ms-btn.mute.on, .ms-btn.solo.on", "e => e.length")
    check(on == 0, f"None → mute/solo as before My Voice: {on} active")
    close_sheets(pg)

    # 13. four voices + ?voice= link
    pg.click("text=‹ Library")
    pg.set_input_files("input[type=file]", os.path.join(HERE, "fixtures/complex/bach-chorale.gt.musicxml"))
    pg.wait_for_function("document.querySelectorAll('.score-card').length >= 2")
    card = pg.query_selector(".score-card:not(:has-text('Ode to Joy'))")
    href = card.get_attribute("href")
    names = card.inner_text()
    open_score(pg, card.inner_text().split("\n")[0])
    tracks = pg.evaluate("window.__scoreApi.score.tracks.map(t => t.name)")
    third = tracks[2]
    pg.goto(URL + href + "?voice=" + third)
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(600)
    check(mv_label(pg) == f"🎤 {third}", f"?voice={third} selects it: {mv_label(pg)!r} (tracks {tracks})")
    vols = pg.evaluate("window.__myVoiceVolumes")
    check(vols.get("2") == 1 and all(v == 0.6 for k, v in vols.items() if k != "2"), f"4 voices: me 100%, others 60%: {vols}")
    open_mv(pg)
    pg.click("button.piano-toggle") if not pg.query_selector("div.piano") else None
    pg.wait_for_timeout(300)
    pg.screenshot(path=f"{OUT}/6-four-voices-sheet-piano.png")

    check(not errs, f"no page errors {errs}")
    b.close()

print("\nRESULT:", "PASS" if not failures else f"FAIL ({len(failures)})")
sys.exit(1 if failures else 0)
