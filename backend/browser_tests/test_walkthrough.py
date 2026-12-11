"""Live browser smoke test for the interview walkthrough (Playwright)."""
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

import pytest
pytest.importorskip('playwright.sync_api')
from playwright.sync_api import sync_playwright, expect


def test_interview_walkthrough(tmp_path):
    env = dict(os.environ, DATABASE_URL="sqlite:///" + str(tmp_path / "demo.db"),
               TRANSACT_KEY_PATH=str(tmp_path / "demo.pem"))
    env.pop("TRANSACT_KEY_PASSPHRASE", None)
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app",
                             "--host", "127.0.0.1", "--port", "8765"],
                            cwd=Path(__file__).resolve().parents[1], env=env)
    try:
        for _ in range(60):
            try:
                with urlopen("http://127.0.0.1:8765/demo", timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(.25)
        else:
            raise AssertionError("Demo server did not start")
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto("http://127.0.0.1:8765/demo")
            page.locator("#issue").click()
            expect(page.locator("#message")).to_contain_text("Voucher issued", timeout=10000)
            page.locator("#goOffline").click()
            requests = []
            page.on("request", lambda req: requests.append(req.url) if "/api/" in req.url else None)
            page.locator("#pay").click()
            expect(page.locator("#message")).to_contain_text("Signed receipt created")
            page.locator("#verify").click()
            expect(page.locator("#message")).to_contain_text("Verified locally")
            assert not requests, "offline steps must not call the API"
            page.locator("#goOnline").click()
            page.locator("#sync").click()
            expect(page.locator("#message")).to_contain_text("SETTLED")
            expect(page.locator("#merchantBalance")).to_contain_text("10,100")
            expect(page.locator("#pendingCount")).to_have_text("0")
            page.locator("#goLab").click()
            page.locator("#retry").click()
            expect(page.locator("#message")).to_contain_text("DUPLICATE")
            expect(page.locator("#merchantBalance")).to_contain_text("10,100")
            page.locator("#gap").click()
            expect(page.locator("#result")).to_contain_text("Sequence gap")
            page.locator("#limit").click()
            expect(page.locator("#result")).to_contain_text("offline risk limit")
            page.locator("#conflict").click()
            expect(page.locator("#message")).to_contain_text("CONFLICT")
            expect(page.locator("#voucherStatus")).to_contain_text("Inactive")
            assert not errors, errors
            browser.close()
    finally:
        proc.terminate()
        proc.wait(timeout=10)
