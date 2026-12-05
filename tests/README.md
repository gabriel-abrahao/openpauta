# Tests

Playwright scripts (headless Chrome). Run them selectively with the runner:

    python3 tests/run.py ear               # a group from tests/groups.json (or test names: smoke tempo)
    python3 tests/run.py --changed         # groups inferred from files changed vs origin/main
    python3 tests/run.py --list            # groups, tests, which are slow
    python3 tests/run.py --full            # everything incl. slow on-device OCR tests: only at milestones

Slow tests (on-device OCR, minutes) are skipped unless named, or with `--slow` / `--full`. The smoke test is always
added. The app is rebuilt when sources are newer than `dist/` and served on a free port (`--url` to reuse a server).
Logs: `/tmp/smp-tests/<test>.log`. Add new tests to a group in `groups.json` (`ear_*` is picked up by glob).
