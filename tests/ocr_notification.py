"""OCR progress notification: silent, self-replacing (tag "ocr-progress"), throttled, removed at the end.

Uses server-mode OCR with a mocked OCR server (fetch of <server>/omr is stubbed in the page and
answers after a delay with a fixture MusicXML), so it runs in ~1 min instead of minutes.

Usage:  npx vite build && npx vite preview --port 4280 &
        APP_URL=http://localhost:4280/ python3 tests/ocr_notification.py [done|cancel|action|stale|nopermission ...]
"""
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = os.environ.get("APP_URL", "http://localhost:4280/")
FIX = Path(__file__).parent / "fixtures" / "light"
PNG = FIX / "little-tune.png"
XML = (FIX / "little-tune.musicxml").read_text()
ALL = ["done", "cancel", "action", "stale", "nopermission"]
wanted = sys.argv[1:] or ALL

# Records every showNotification call; mocks the OCR server; lets the test fake a hidden page.
INIT = """
(() => {
  window.__notes = [];
  const orig = ServiceWorkerRegistration.prototype.showNotification;
  ServiceWorkerRegistration.prototype.showNotification = function (title, opts = {}) {
    window.__notes.push({ t: Date.now(), title, body: opts.body, tag: opts.tag, silent: opts.silent,
      renotify: opts.renotify, actions: (opts.actions || []).map(a => a.action), icon: opts.icon });
    return orig.call(this, title, opts).catch(e => { window.__notes.at(-1).error = String(e); });
  };
  window.__hidden = false;
  Object.defineProperty(document, 'visibilityState', { get: () => (window.__hidden ? 'hidden' : 'visible') });
  localStorage.setItem('smp.settings', JSON.stringify({ omrServerUrl: location.origin + '/' }));
  const realFetch = window.fetch;
  window.__ocrDelay = 12000;
  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url, location.href).pathname === '/omr' && init && init.method === 'POST') {
      return new Promise((resolve, reject) => {
        const tm = setTimeout(() => resolve(new Response(JSON.stringify({ musicxml: window.__xml, pages: 1 }),
          { headers: { 'Content-Type': 'application/json' } })), window.__ocrDelay);
        init.signal?.addEventListener('abort', () => { clearTimeout(tm); reject(new DOMException('aborted', 'AbortError')); });
      });
    }
    return realFetch.apply(this, arguments);
  };
})();
"""

LIVE = "async () => { const r = await navigator.serviceWorker.ready; return (await r.getNotifications({ tag: 'ocr-progress' })).map(n => n.body); }"


def main() -> int:
    fails = 0

    def check(name: str, cond: bool, info: str):
        nonlocal fails
        fails += not cond
        print(f"[{name}] {'OK  ' if cond else 'FAIL'} {info}")

    with sync_playwright() as p:
        exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
        b = p.chromium.launch(executable_path=exe)

        def open_app(perms):
            ctx = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, permissions=perms)
            ctx.add_init_script(INIT)
            pg = ctx.new_page()
            pg.set_default_timeout(60000)
            errs: list[str] = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.goto(APP)
            pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=30000)
            pg.evaluate("x => { window.__xml = x; }", XML)
            return ctx, pg, errs

        def start(pg):
            pg.evaluate("() => { window.__notes = []; }")
            pg.set_input_files("input[type=file]", str(PNG))
            pg.wait_for_selector(".ocr-panel", state="attached", timeout=30000)

        def progress(pg):
            return [n for n in pg.evaluate("window.__notes") if n["tag"] == "ocr-progress"]

        if "done" in wanted:
            ctx, pg, errs = open_app(["notifications"])
            start(pg)
            pg.wait_for_timeout(5000)
            live_mid = pg.evaluate(LIVE)
            pg.wait_for_timeout(5000)
            pg.evaluate("() => { window.__hidden = true; }")  # finish "in the background": completion notification
            pg.wait_for_selector(".ocr-panel", state="detached", timeout=60000)
            pg.wait_for_timeout(500)
            notes = pg.evaluate("window.__notes")
            prog = [n for n in notes if n["tag"] == "ocr-progress"]
            bodies = [n["body"] for n in prog]
            gaps = [(b2["t"] - b1["t"]) / 1000 for b1, b2 in zip(prog, prog[1:])]
            print("  progress bodies:", bodies, "gaps:", gaps)
            check("done:shown", len(prog) >= 3, f"{len(prog)} progress notifications")
            check("done:quiet", all(n["silent"] is True and n["renotify"] is False for n in prog), "silent, no renotify")
            check("done:text", all(b.startswith("Page 1 of 1") and "%" in b for b in bodies) and "left" in bodies[0],
                  f"first={bodies[0] if bodies else None!r}")
            check("done:title", all(n["title"].startswith("Reading sheet music") and "little-tune.png" in n["title"] for n in prog),
                  prog[0]["title"] if prog else "")
            check("done:updates", len(set(bodies)) == len(bodies), "each update has new text")
            check("done:throttled", all(g >= 2.9 for g in gaps), f"min gap {min(gaps) if gaps else None}")
            check("done:cancel-action", all(n["actions"] == ["cancel-ocr"] for n in prog), "Cancel action offered")
            real = not any(n.get("error") for n in prog)
            check("done:live", (not real) or len(live_mid) == 1, f"real notifications={real}, live mid-run={live_mid}")
            check("done:removed", pg.evaluate(LIVE) == [], "progress notification closed at the end")
            fin = notes[-1] if notes else {}
            check("done:completion", fin.get("tag") == "smp-ocr" and fin.get("title") == "OpenPauta · sheet music ready",
                  f"last={fin.get('title')!r} tag={fin.get('tag')!r}")
            check("done:errors", not errs, f"{errs}")
            ctx.close()

        if "cancel" in wanted:  # the panel's Cancel button closes the progress notification, no completion note
            ctx, pg, errs = open_app(["notifications"])
            start(pg)
            pg.wait_for_timeout(4000)
            pg.click(".ocr-panel .link-btn:text('Cancel')")
            pg.wait_for_selector(".ocr-panel", state="detached")
            pg.wait_for_timeout(4000)  # a throttled update must not come back after the end
            notes = pg.evaluate("window.__notes")
            check("cancel:removed", pg.evaluate(LIVE) == [] and len(progress(pg)) >= 1, f"{len(progress(pg))} shown, now none")
            check("cancel:no-completion", all(n["tag"] == "ocr-progress" for n in notes), "no completion notification")
            check("cancel:errors", not errs, f"{errs}")
            ctx.close()

        if "action" in wanted:  # "Cancel" action: the service worker posts {type:'cancel-ocr'} to the app
            ctx, pg, errs = open_app(["notifications"])
            start(pg)
            pg.wait_for_timeout(2000)
            pg.evaluate("() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'cancel-ocr' } }))")
            pg.wait_for_selector(".ocr-panel", state="detached", timeout=10000)
            toast = pg.text_content("#toast") or ""
            check("action:cancelled", "cancel" in toast.lower() and pg.evaluate(LIVE) == [], f"toast={toast!r}")
            check("action:errors", not errs, f"{errs}")
            ctx.close()

        if "stale" in wanted:  # left over from a killed session: cleared on the next app start
            ctx, pg, errs = open_app(["notifications"])
            pg.evaluate("async () => (await navigator.serviceWorker.ready).showNotification('Reading sheet music… — old', { tag: 'ocr-progress', body: 'Page 1 of 2' })")
            before = pg.evaluate(LIVE)
            pg.reload()
            pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller")
            pg.wait_for_timeout(1000)
            check("stale", before == ["Page 1 of 2"] and pg.evaluate(LIVE) == [] and not errs, f"before={before} after={pg.evaluate(LIVE)}")
            ctx.close()

        if "nopermission" in wanted:  # no permission: no notifications, OCR works as before
            ctx, pg, errs = open_app([])
            pg.evaluate("() => { window.__ocrDelay = 3000; }")
            start(pg)
            pg.wait_for_selector(".ocr-panel", state="detached")
            pg.wait_for_timeout(300)
            n = pg.evaluate("window.__notes.length")
            cards = len(pg.query_selector_all(".score-card"))
            check("nopermission", n == 0 and cards >= 1 and not errs, f"notifications={n} cards={cards} errors={errs}")
            ctx.close()

        b.close()
    print("FAILURES:", fails)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
