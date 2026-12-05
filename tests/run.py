#!/usr/bin/env python3
"""Selective test runner for OpenPauta's Playwright tests.

  python3 tests/run.py ear                 run a group (see tests/groups.json) or test names
  python3 tests/run.py smoke tempo         run named tests
  python3 tests/run.py --changed           pick groups from files changed vs origin/main (+ working tree)
  python3 tests/run.py --changed --base HEAD~3
  python3 tests/run.py --full              everything, including slow on-device OCR tests (rarely!)
  python3 tests/run.py --list              show groups, tests and which are slow

Slow tests (on-device OCR, minutes each) are skipped unless named explicitly, or --slow / --full is given.
The smoke test is always added unless --no-smoke. The app is built when sources are newer than dist/ and
served with `vite preview` on a free port; use --url to test an already running server instead.
Logs: /tmp/smp-tests/<test>.log. Exit code is non-zero if any test fails.
"""
import argparse, concurrent.futures as cf, fnmatch, json, os, socket, subprocess, sys, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TESTS = ROOT / "tests"
CFG = json.loads((TESTS / "groups.json").read_text())
LOGS = Path("/tmp/smp-tests"); LOGS.mkdir(exist_ok=True)

def all_tests():
    return sorted(p.stem for p in TESTS.glob("*.py") if p.stem not in ("run",) and not p.stem.startswith("_"))

def expand(names, known):
    out = []
    for n in names:
        if n in CFG["groups"]:
            pats = CFG["groups"][n]
        else:
            pats = [n]
        for pat in pats:
            hits = [t for t in known if fnmatch.fnmatch(t, pat)]
            if not hits and n not in CFG["groups"]:
                sys.exit(f"unknown test or group: {n}")
            out += [h for h in hits if h not in out]
    return out

def changed_groups(base):
    files = set()
    for cmd in (["git", "diff", "--name-only", f"{base}...HEAD"], ["git", "diff", "--name-only", "HEAD"],
                ["git", "ls-files", "--others", "--exclude-standard"]):
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if r.returncode == 0:
            files |= {f for f in r.stdout.split("\n") if f}
    groups, unmatched = [], []
    for f in sorted(files):
        hit = False
        for pat, gs in CFG["paths"].items():
            if fnmatch.fnmatch(f, pat):
                groups += [g for g in gs if g not in groups]; hit = True; break
        if not hit and (f.startswith("src/") or f.startswith("public/")):
            unmatched.append(f)
    return files, groups, unmatched

def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

def needs_build():
    idx = ROOT / "dist" / "index.html"
    if not idx.exists(): return True
    t = idx.stat().st_mtime
    for d in ("src", "public", "index.html", "vite.config.ts"):
        p = ROOT / d
        for f in ([p] if p.is_file() else p.rglob("*")):
            try:
                if f.is_file() and "omr" not in f.parts and f.stat().st_mtime > t: return True
            except OSError: pass
    return False

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("names", nargs="*", help="groups and/or test names")
    ap.add_argument("--changed", action="store_true")
    ap.add_argument("--base", default="origin/main")
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--slow", action="store_true", help="include slow tests of the selected groups")
    ap.add_argument("--no-smoke", action="store_true")
    ap.add_argument("--no-build", action="store_true")
    ap.add_argument("--url", help="test an existing server instead of building/serving")
    ap.add_argument("-j", type=int, default=1, help="parallel tests")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--timeout", type=int, default=600)
    a = ap.parse_args()
    known = all_tests(); slow = set(CFG["slow"])

    if a.list:
        for g, ts in CFG["groups"].items(): print(f"{g:8} {' '.join(expand([g], known))}")
        print("slow:", " ".join(sorted(slow))); print("all :", " ".join(known)); return 0

    explicit = set()
    if a.full: sel = known[:]
    else:
        names = list(a.names)
        if a.changed:
            files, groups, unmatched = changed_groups(a.base)
            print(f"changed files: {len(files)}  ->  groups: {', '.join(groups) or '(none)'}")
            if unmatched: print("  (no mapping for:", ", ".join(unmatched[:5]), "...)" if len(unmatched) > 5 else ")")
            names += groups
        if not names and not a.changed: ap.error("give groups/tests, --changed, --full or --list")
        sel = expand(names, known)
        explicit = {n for n in a.names if n in known}
    if not a.no_smoke and "smoke" in known and "smoke" not in sel: sel.insert(0, "smoke")
    skipped = [t for t in sel if t in slow and t not in explicit and not (a.slow or a.full)]
    sel = [t for t in sel if t not in skipped]
    if skipped: print("skipping slow tests (use --slow, name them, or --full):", " ".join(skipped))
    if not sel: print("nothing to run"); return 0
    print("running:", " ".join(sel))

    proc = None; url = a.url
    if not url:
        if not a.no_build and needs_build():
            print("building…")
            if not (ROOT / "public" / "mscz").exists():
                subprocess.run(["node", "scripts/copy-webmscore.mjs"], cwd=ROOT, check=False, capture_output=True)
            r = subprocess.run(["npx", "vite", "build"], cwd=ROOT, capture_output=True, text=True)
            if r.returncode: print(r.stdout[-2000:], r.stderr[-2000:]); return 2
        port = free_port()
        proc = subprocess.Popen(["npx", "vite", "preview", "--port", str(port), "--strictPort", "--host", "127.0.0.1"],
                                cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        url = f"http://127.0.0.1:{port}/"
        for _ in range(60):
            try: urllib.request.urlopen(url, timeout=1); break
            except Exception: time.sleep(0.5)
        else: proc.kill(); print("preview server did not start"); return 2

    def run(t):
        t0 = time.time()
        env = dict(os.environ, APP_URL=url)
        try:
            r = subprocess.run([sys.executable, "-I", str(TESTS / f"{t}.py")], cwd=ROOT, env=env,
                               capture_output=True, text=True, timeout=a.timeout * (2 if t in slow else 1))
            out, rc = r.stdout + r.stderr, r.returncode
        except subprocess.TimeoutExpired as e:
            out, rc = f"TIMEOUT after {a.timeout}s\n{(e.stdout or b'').decode(errors='ignore')[-1500:]}", 124
        (LOGS / f"{t}.log").write_text(out)
        return t, rc, time.time() - t0, out

    results = []
    try:
        with cf.ThreadPoolExecutor(max_workers=max(1, a.j)) as ex:
            for t, rc, dt, out in ex.map(run, sel):
                print(f"{'PASS' if rc == 0 else 'FAIL'}  {t:18} {dt:5.0f}s")
                if rc: print("      " + "\n      ".join([l for l in out.splitlines() if "FAIL" in l or "Error" in l or "TIMEOUT" in l][:6] or out.splitlines()[-6:]))
                results.append((t, rc))
    finally:
        if proc: proc.terminate()
    bad = [t for t, rc in results if rc]
    print(f"\n{len(results) - len(bad)}/{len(results)} passed" + (f"  FAILED: {' '.join(bad)}  (logs in {LOGS})" if bad else ""))
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main())
