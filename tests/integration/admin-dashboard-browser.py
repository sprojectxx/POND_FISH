"""Real browser smoke for the guarded :3351 isolated website, not normal localhost.
Start only tests/review/actual-preview.py --serve; never use --promote.
"""
import importlib.util
from pathlib import Path
import os
import re
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
URL = "http://127.0.0.1:3351"


def run(browser, width):
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": 840})
    ctx.route(re.compile(r"^https?://(?!127\.0\.0\.1:3351(?:/|$))"), lambda r: r.abort())
    page = ctx.new_page()
    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def response_for(period):
        def check(r):
            u = urlsplit(r.url)
            return u.path == "/api/v1/admin/dashboard" and parse_qs(u.query).get("period") == [period]
        return check

    def data(info, period):
        r = info.value
        assert r.status == 200, f"Overview returned HTTP {r.status}"
        result = r.json()
        assert result["success"] is True
        m = result["data"]
        assert m["dateRange"]["period"] == period
        assert m["inventory"]["total_fish"] == 3
        assert len(m["transactions"]["sales_trend"]) == 7
        assert m["operations"]["pickups_due_today"] == 0
        assert m["operations"]["upcoming_pickups"] == []
        assert m["operations"]["order_alerts"] is not None
        assert m["truck"]["status"] == "IDLE"
        expect(page.get_by_role("heading", name="Store overview")).to_be_visible()
        assert m["bookings"]["period_bookings"] == (2 if period == "all_time" else 0)
        return r.request.timing["responseEnd"]

    try:
        result = ctx.request.get(URL + "/api/v1/admin/dashboard?period=today")
        assert result.status == 401, "Unauthenticated dashboard was not denied"
        page.goto(URL + "/admin/login?redirect=%2Fadmin")
        page.locator("#admin-email").fill("review@pondfish.invalid")
        page.locator("#admin-password").fill("LocalReview!4286")
        with page.expect_response(response_for("today"), timeout=60000) as first:
            page.locator("#admin-signin-button").click()
        first_ms = data(first, "today")
        expect(page.get_by_role("heading", name="Bookings & sales")).to_be_visible()
        page.get_by_role("button", name="Today", exact=True).click()
        with page.expect_response(response_for("yesterday")) as filtered:
            page.get_by_role("button", name="Yesterday", exact=True).click()
        data(filtered, "yesterday")
        page.get_by_role("button", name="Yesterday", exact=True).click()
        with page.expect_response(response_for("all_time")) as all_time:
            page.get_by_role("button", name="All Time", exact=True).click()
        data(all_time, "all_time")
        # Completed filter request has rendered the displayed historical report.
        expect(page.locator(".pf-dashboard-summary").get_by_text("All Time", exact=True)).to_be_visible()
        with page.expect_response(response_for("all_time")) as refreshed:
            page.get_by_title("Refresh Metrics").click()
        refresh_ms = data(refreshed, "all_time")
        with page.expect_response(response_for("today")) as reloaded:
            page.reload()
        data(reloaded, "today")
        expect(page.locator(".pf-dashboard-summary").get_by_text("Today", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        ctx.clear_cookies()
        assert ctx.request.get(URL + "/api/v1/admin/dashboard?period=today").status == 401
        page.reload()
        expect(page.locator("#admin-email")).to_be_visible()
        assert not page.get_by_role("heading", name="Store overview").count()
        assert not errors, errors
        print(f"PASS {width}px isolated native Overview: authorized read, yesterday/all-time, refresh, reload, denied after cookie removal. First API {first_ms:.0f}ms; warm refresh {refresh_ms:.0f}ms (synthetic local fixture).", flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    # The existing guard checks actual synthetic catalog identities before any login.
    spec = importlib.util.spec_from_file_location("fixture_guard", ROOT / "tests/review/actual-smoke.py")
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    fixture.preflight()
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge" if os.name == "nt" else None, headless=True,
            args=["--no-first-run", "--disable-background-networking", "--disable-component-update",
                  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"])
        try:
            for width in [1280, 390]:
                run(b, width)
        finally:
            b.close()
