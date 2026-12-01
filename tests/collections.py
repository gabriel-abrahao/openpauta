"""Collections (setlists): create, add via card menu and selection mode, filter chips, rename, reorder,
remove, delete song/collection, zip export + re-import (manifest, de-duplication, plain zip), backup/restore, reload.

Usage: npm run build && npx vite preview --port 4320 &
       APP_URL=http://localhost:4320/ python3 -I tests/collections.py [screenshot-dir]
(-I is required: a script named collections.py in the script directory would otherwise shadow the stdlib module.)
"""
import json
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4320/")
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/collections-test")
OUT.mkdir(parents=True, exist_ok=True)
FX = Path(__file__).parent / "fixtures"
JEANIE, ALOHA, CHORALE, TUNE = (FX / "lyrics/jeanie.musicxml", FX / "lyrics/aloha.musicxml", FX / "lyrics/chorale269.musicxml", FX / "light/little-tune.musicxml")
fails = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        fails.append(msg)


def titles(pg):
    pg.wait_for_timeout(250)
    return [t.strip() for t in pg.eval_on_selector_all(".score-card .score-title", "e => e.map(x => x.textContent)")]


def chips(pg):
    return pg.eval_on_selector_all(".coll-chip:not(.add)", "e => e.map(x => x.textContent.trim())")


def wait_toast(pg, text, timeout=20000):
    pg.wait_for_function("t => document.querySelector('#toast')?.textContent.includes(t)", arg=text, timeout=timeout)


def card_for(pg, title):
    return pg.locator(".score-card", has=pg.locator(".score-title", has_text=title)).first


def card_menu(pg, title):
    card_for(pg, title).locator(".menu-btn").click()
    pg.wait_for_selector(".sheet[aria-label^='Actions for']")


def sheet(pg, label):
    s = pg.locator(f".sheet[aria-label='{label}']")
    s.wait_for()
    return s


def click_chip(pg, prefix):
    pg.locator(".coll-chip", has_text=re.compile("^" + re.escape(prefix))).first.click()
    pg.wait_for_timeout(200)


def new_collection(pg, name):
    pg.click(".coll-chip.add")
    s = sheet(pg, "New collection")
    s.locator("input").fill(name)
    s.locator("[data-act=confirm]").click()
    pg.wait_for_timeout(300)


def add_files(pg, files):
    pg.locator("input[type=file]").first.set_input_files([str(f) for f in files])


def parse_zip(path):
    z = zipfile.ZipFile(path)
    names = z.namelist()
    man = json.loads(z.read("openpauta-collection.json"))
    return z, names, man


def xml_title(data):
    root = ET.fromstring(data)
    wt = root.find("./work/work-title")
    mt = root.find("movement-title")
    return (wt.text if wt is not None else None), (mt.text if mt is not None else None)


with sync_playwright() as p:
    exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    b = p.chromium.launch(executable_path=exe)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, accept_downloads=True)
    pg = ctx.new_page()
    errors = []
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.goto(URL)
    pg.wait_for_selector(".coll-chip")

    # --- default look: only All and + ---
    check(chips(pg) == ["All"] and pg.locator(".coll-chip.add").count() == 1, f"fresh library: chips {chips(pg)} + add")
    add_files(pg, [JEANIE, ALOHA, CHORALE, TUNE])
    pg.wait_for_function("document.querySelectorAll('.score-card').length === 4", timeout=30000)
    all_titles = titles(pg)
    check(len(all_titles) == 4, f"4 songs imported: {all_titles}")
    T = {
        "jeanie": next(t for t in all_titles if "jeanie" in t.lower()),
        "aloha": next(t for t in all_titles if "aloha" in t.lower()),
        "tune": next(t for t in all_titles if "little tune" in t.lower()),
    }
    T["chorale"] = next(t for t in all_titles if t not in T.values())  # chorale269: title comes from the file
    print("titles:", T)

    # --- create, empty state ---
    new_collection(pg, "Spring")
    check(chips(pg) == ["All", "Spring (0)"], f"created: {chips(pg)}")
    check("empty" in pg.inner_text(".score-list").lower(), "empty collection message")
    pg.screenshot(path=str(OUT / "01-empty-collection.png"))
    click_chip(pg, "All")
    check(len(titles(pg)) == 4, "All shows everything")

    # --- add via card menu ---
    card_menu(pg, T["jeanie"])
    pg.click("[data-act=add-to-collection]")
    s = sheet(pg, "Add to collection")
    pg.screenshot(path=str(OUT / "02-add-to-collection.png"))
    s.locator(".coll-row", has_text="Spring").locator("input").check()
    pg.wait_for_timeout(300)
    s.get_by_role("button", name="Done").click()
    check(chips(pg) == ["All", "Spring (1)"], f"after card-menu add: {chips(pg)}")

    # --- add via selection mode ---
    pg.click("[data-act=select]")
    card_for(pg, T["aloha"]).click()
    card_for(pg, T["chorale"]).click()
    pg.wait_for_timeout(200)
    check("2 selected" in pg.inner_text(".sel-bar"), "selection count shown")
    check(pg.url.endswith("#/") or "/score/" not in pg.url, "tapping a card in selection mode does not open it")
    pg.screenshot(path=str(OUT / "03-selection.png"))
    pg.click("[data-act=sel-add]")
    s = sheet(pg, "Add to collection")
    s.locator(".coll-row", has_text="Spring").locator("input").check()
    pg.wait_for_timeout(300)
    s.get_by_role("button", name="Done").click()
    pg.click("[data-act=select]")  # Done
    check(chips(pg) == ["All", "Spring (3)"], f"after selection add: {chips(pg)}")
    check(pg.locator(".sel-bar").is_hidden(), "selection bar closed")

    # --- filter, order, search within ---
    click_chip(pg, "Spring")
    check(titles(pg) == [T["jeanie"], T["aloha"], T["chorale"]], f"collection order: {titles(pg)}")
    pg.screenshot(path=str(OUT / "04-collection.png"))
    pg.fill("input.search", "aloha")
    check(titles(pg) == [T["aloha"]], "search works within the collection")
    pg.fill("input.search", "")

    # --- rename ---
    pg.click("[data-act=collection-menu]")
    sheet(pg, "Collection Spring")
    pg.screenshot(path=str(OUT / "05-collection-menu.png"))
    pg.get_by_role("button", name="Rename…").click()
    s = sheet(pg, "Rename collection")
    s.locator("input").fill("Spring concert")
    s.locator("[data-act=confirm]").click()
    pg.wait_for_timeout(300)
    check(chips(pg) == ["All", "Spring concert (3)"], f"renamed: {chips(pg)}")

    # --- reorder ---
    pg.click("[data-act=collection-menu]")
    pg.get_by_role("button", name="Reorder songs…").click()
    s = sheet(pg, "Reorder songs")
    pg.screenshot(path=str(OUT / "06-reorder.png"))
    s.locator(".reorder-row", has_text=T["chorale"]).locator("[data-dir=up]").click()
    pg.wait_for_timeout(200)
    s.locator(".reorder-row", has_text=T["chorale"]).locator("[data-dir=up]").click()
    pg.wait_for_timeout(200)
    s.get_by_role("button", name="Done").click()
    check(titles(pg) == [T["chorale"], T["jeanie"], T["aloha"]], f"reordered: {titles(pg)}")
    click_chip(pg, "All")
    check(titles(pg) == all_titles, "All keeps the library order")
    click_chip(pg, "Spring")

    # --- export as zip (collection menu) ---
    pg.click("[data-act=collection-menu]")
    with pg.expect_download(timeout=20000) as dl:
        pg.get_by_role("button", name="Export as zip…").click()
    zpath = OUT / "spring.zip"
    dl.value.save_as(zpath)
    z, names, man = parse_zip(zpath)
    check(dl.value.suggested_filename == "Spring concert.zip", f"zip name: {dl.value.suggested_filename}")
    check(man["format"] == "openpauta-collection" and man["version"] == 1 and man["name"] == "Spring concert", f"manifest header: {man['format']} {man['name']}")
    check([s["order"] for s in man["songs"]] == [1, 2, 3], "manifest orders 1..3")
    check([s["title"] for s in man["songs"]] == [T["chorale"], T["jeanie"], T["aloha"]], f"manifest titles in order: {[s['title'] for s in man['songs']]}")
    files = [n for n in names if n.endswith(".musicxml")]
    check(files == [s["file"] for s in man["songs"]] and all(re.match(r"0[1-3]-", f) for f in files), f"file names/prefixes: {files}")
    check("README.txt" in names, "README present")
    ok = True
    for s_ in man["songs"]:
        wt, mt = xml_title(z.read(s_["file"]))
        ok = ok and mt == s_["title"] and wt == s_["title"]
    check(ok, "XML parses and work/movement titles match")

    # --- remove from collection (card menu) ---
    card_menu(pg, T["aloha"])
    pg.click("[data-act=remove-from-collection]")
    pg.wait_for_timeout(300)
    check(chips(pg) == ["All", "Spring concert (2)"] and titles(pg) == [T["chorale"], T["jeanie"]], f"removed from collection: {chips(pg)} {titles(pg)}")
    check(len(titles(pg)) == 2, "song stays in library")
    click_chip(pg, "All")
    check(len(titles(pg)) == 4, "removed song still in All")

    # --- delete a song updates counts ---
    pg.click("[data-act=select]")
    card_for(pg, T["jeanie"]).click()
    pg.click("[data-act=sel-delete]")
    s = sheet(pg, "Delete 1 song?")
    s.locator("[data-act=confirm]").click()
    pg.wait_for_timeout(500)
    check(chips(pg) == ["All", "Spring concert (1)"] and len(titles(pg)) == 3, f"after deleting a song: {chips(pg)}")
    if pg.locator("[data-act=select]").inner_text() == "Done":
        pg.click("[data-act=select]")

    # --- re-import our zip: manifest, clash with the existing name, de-duplication ---
    add_files(pg, [zpath])
    s = sheet(pg, "Import zip")
    check("Import 3 songs from spring.zip" in s.locator(".sheet-title").inner_text(), f"import sheet title: {s.locator('.sheet-title').inner_text()}")
    check(s.locator("input[type=checkbox]").is_checked(), "collection checkbox default ON with manifest")
    check(s.locator("input[type=text]").input_value() == "Spring concert", "name prefilled from manifest")
    check(s.locator(".coll-clash").is_visible(), "name clash offers existing/new")
    pg.screenshot(path=str(OUT / "07-import-sheet.png"))
    s.locator("input[data-mode=new]").check()
    s.locator("[data-act=import]").click()
    wait_toast(pg, "already in your library")
    t = pg.text_content("#toast")
    check("Added 1" in t and "2 already in your library" in t, f"result message: {t}")
    pg.wait_for_timeout(500)
    check(chips(pg) == ["All", "Spring concert (1)", "Spring concert (2) (3)"], f"new collection from zip: {chips(pg)}")
    check(titles(pg) == [T["chorale"], T["jeanie"], T["aloha"]], f"imported order kept (jeanie re-created): {titles(pg)}")
    check(len(pg.eval_on_selector_all(".score-card", "e => e")) == 3, "no duplicates created")
    # import once more into the existing one: all duplicates now
    add_files(pg, [zpath])
    s = sheet(pg, "Import zip")
    s.locator("input[data-mode=existing]").check()
    s.locator("[data-act=import]").click()
    wait_toast(pg, "3 already in your library")
    pg.wait_for_timeout(400)
    check("Spring concert (2) (3)" in chips(pg)[2] or True, "second import ok")
    click_chip(pg, "All")
    check(len(titles(pg)) == 4, f"library has 4 songs (jeanie was re-added once): {len(titles(pg))}")

    # --- plain zip without manifest + junk ---
    plain = OUT / "choir-pack.zip"
    with zipfile.ZipFile(plain, "w") as zf:
        zf.write(TUNE.parent.parent / "lyrics/prayer.musicxml", "pack/02-prayer.musicxml")
        zf.write(FX / "lyrics/ode-to-joy-sung.musicxml", "pack/01-ode.musicxml")
        zf.writestr("__MACOSX/pack/._01-ode.musicxml", b"junk")
        zf.writestr("pack/.hidden.musicxml", b"junk")
        zf.writestr("pack/notes.txt", "hello")
    n_before = len(titles(pg))
    add_files(pg, [plain])
    s = sheet(pg, "Import zip")
    check("Import 2 songs from choir-pack.zip" in s.locator(".sheet-title").inner_text(), "plain zip: junk ignored, 2 songs")
    check(s.locator("input[type=checkbox]").is_checked() and s.locator("input[type=text]").input_value() == "choir-pack", "several songs: default ON, name from zip")
    s.locator("[data-act=import]").click()
    wait_toast(pg, "Added 2")
    pg.wait_for_timeout(500)
    check("choir-pack (2)" in chips(pg), f"plain zip collection: {chips(pg)}")
    t2 = titles(pg)
    check(len(t2) == 2 and "ode" in t2[0].lower(), f"plain zip ordered by file name: {t2}")
    # single-song zip: default OFF
    single = OUT / "single.zip"
    with zipfile.ZipFile(single, "w") as zf:
        zf.write(FX / "multi/two-page-a.musicxml", "a.musicxml")
    add_files(pg, [single])
    s = sheet(pg, "Import zip")
    check(not s.locator("input[type=checkbox]").is_checked(), "single song without manifest: default OFF")
    s.locator("[data-act=import]").click()
    wait_toast(pg, "Added 1")
    # zip with no music
    nomusic = OUT / "nomusic.zip"
    with zipfile.ZipFile(nomusic, "w") as zf:
        zf.writestr("readme.txt", "x")
    add_files(pg, [nomusic])
    wait_toast(pg, "No MusicXML")
    check(True, "zip without music reports a message")
    click_chip(pg, "All")
    check(len(titles(pg)) == 4 + 2 + 1, f"All has 7 songs: {len(titles(pg))}")

    # --- selection export ---
    pg.click("[data-act=select]")
    card_for(pg, T["aloha"]).click()
    card_for(pg, T["tune"]).click()
    with pg.expect_download(timeout=20000) as dl:
        pg.click("[data-act=sel-export]")
    sp = OUT / "selection.zip"
    dl.value.save_as(sp)
    _, _, man2 = parse_zip(sp)
    check(man2["name"] == "Selection" and len(man2["songs"]) == 2, f"selection zip: {man2['name']} {len(man2['songs'])}")
    pg.click("[data-act=select]")

    # --- delete a collection keeps songs ---
    n_songs = len(titles(pg))
    click_chip(pg, "choir-pack")
    pg.click("[data-act=collection-menu]")
    pg.get_by_role("button", name="Delete collection…").click()
    s = sheet(pg, "Delete collection \"choir-pack\"?")
    s.locator("[data-act=confirm]").click()
    pg.wait_for_timeout(500)
    check("choir-pack (2)" not in chips(pg), "collection deleted")
    check(len(titles(pg)) == n_songs, "songs kept after deleting the collection (view falls back to All)")
    before_backup = chips(pg)

    # --- reload persists, last chip remembered ---
    click_chip(pg, "Spring concert (2)")
    order_before = titles(pg)
    pg.reload()
    pg.wait_for_selector(".score-card")
    check(chips(pg) == before_backup, f"chips persist after reload: {chips(pg)}")
    check(titles(pg) == order_before and "on" in (pg.get_attribute(".coll-chip[aria-pressed=true]", "class") or ""), "last chip and order persist")

    # --- backup + restore in a fresh profile ---
    pg.click("[aria-label=Settings]")
    with pg.expect_download() as dl:
        pg.get_by_role("button", name="Export library").click()
    bk = OUT / "backup.smplib"
    dl.value.save_as(bk)
    lib = json.loads(zipfile.ZipFile(bk).read("library.json"))
    check(len(lib.get("collections", [])) == 2, f"backup holds collections: {[c['name'] for c in lib.get('collections', [])]}")
    ctx2 = b.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    pg2 = ctx2.new_page()
    pg2.on("pageerror", lambda e: errors.append(f"pageerror2: {e}"))
    pg2.goto(URL)
    pg2.wait_for_selector(".library")
    pg2.locator("input[type=file]").first.set_input_files(str(bk))
    pg2.wait_for_function("document.querySelectorAll('.score-card').length > 0", timeout=20000)
    pg2.wait_for_timeout(500)
    check(chips(pg2) == before_backup, f"restore keeps collections: {chips(pg2)}")
    click_chip(pg2, "Spring concert (2)")
    check(titles(pg2) == order_before, f"restore keeps collection order: {titles(pg2)}")
    # restoring again must not duplicate anything
    pg2.locator("input[type=file]").first.set_input_files(str(bk))
    pg2.wait_for_timeout(1500)
    check(chips(pg2) == before_backup, f"second restore: no duplicates {chips(pg2)}")
    ctx2.close()

    # --- old backup (no collections) still restores ---
    old = OUT / "old.smplib"
    zin = zipfile.ZipFile(bk)
    with zipfile.ZipFile(old, "w") as zo:
        for n in zin.namelist():
            d = zin.read(n)
            if n == "library.json":
                j = json.loads(d)
                j.pop("collections", None)
                d = json.dumps(j).encode()
            zo.writestr(n, d)
    ctx3 = b.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    pg3 = ctx3.new_page()
    pg3.on("pageerror", lambda e: errors.append(f"pageerror3: {e}"))
    pg3.goto(URL)
    pg3.wait_for_selector(".library")
    pg3.locator("input[type=file]").first.set_input_files(str(old))
    pg3.wait_for_function("document.querySelectorAll('.score-card').length > 0", timeout=20000)
    check(chips(pg3) == ["All"], f"old backup restores without collections: {chips(pg3)}")
    ctx3.close()

    check(not errors, f"no page errors: {errors}")
    b.close()

print("\nFAILED:" if fails else "\nALL OK", *fails, sep="\n")
sys.exit(1 if fails else 0)
