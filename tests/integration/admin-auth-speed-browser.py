"""Native read-only browser checks on the explicitly seeded, guarded admin-speed fixture.
The fixture must contain Review Rohu/Catla and two synthetic admins. No live URLs accepted.
"""
import importlib.util
from pathlib import Path
import re
import os
import argparse
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
FIRST = "review@pondfish.invalid"
SECOND = "review-second@pondfish.invalid"
PASSWORD = "LocalReview!4286"


def run(browser, url, width, account_switch, pending_state=False):
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": 840})
    ctx.route(re.compile(r"^https?://(?!" + re.escape(url.removeprefix("http://")) + r"(?:/|$))"), lambda r: r.abort())
    page = ctx.new_page()
    page.set_default_timeout(30000)
    flights = []
    errors = []

    def observe(p):
        p.on("pageerror", lambda error: errors.append(str(error)))
        def on_request(request):
            u = urlsplit(request.url)
            if request.method == "GET" and u.path in ("/api/v1/admin/auth/me", "/api/v1/admin/dashboard"):
                flights.append((u.path, u.query))
        p.on("request", on_request)

    observe(page)
    summary_path = "/api/v1/admin/auth/me"
    dash_path = "/api/v1/admin/dashboard"
    def is_summary(r):
        u = urlsplit(r.url)
        return u.path == summary_path and parse_qs(u.query).get("summary") == ["1"]
    def is_dashboard(r):
        u = urlsplit(r.url)
        return u.path == dash_path and parse_qs(u.query).get("period") == ["today"]

    def perform_login(p, email, expired=False):
        p.goto(url + "/admin/login?redirect=%2Fadmin" + ("&expired=true" if expired else ""))
        p.locator("#admin-email").fill(email)
        p.locator("#admin-password").fill(PASSWORD)
        with p.expect_response(is_summary, timeout=60000) as profile:
            with p.expect_response(is_dashboard, timeout=60000) as dashboard:
                p.locator("#admin-signin-button").click()
        assert profile.value.status == 200 and dashboard.value.status == 200
        assert profile.value.json()["admin"]["email"] == email
        assert "securityFootprint" not in profile.value.json()["admin"]
        assert dashboard.value.json()["data"]["inventory"]["total_fish"] == 3
        expect(p.get_by_role("heading", name="Store overview")).to_be_visible()
        return profile.value.request.timing["responseEnd"], dashboard.value.request.timing["responseEnd"]

    try:
        assert ctx.request.get(url + dash_path).status == 401
        assert ctx.request.get(url + summary_path + "?summary=1").status == 401
        # Deliberately stale metadata must not hydrate before fresh cookie authorization.
        page.add_init_script("try { localStorage.setItem('pondfish_admin_user', JSON.stringify({name:'STALE FIXTURE ADMIN',email:'old@fixture.invalid'})); } catch {}")
        first_auth_ms, first_dash_ms = perform_login(page, FIRST)
        page.wait_for_timeout(500)
        assert [f for f in flights if f[0] == summary_path] == [(summary_path, "summary=1")], flights
        assert [f for f in flights if f[0] == dash_path] == [(dash_path, "period=today")], flights
        assert not page.get_by_text("STALE FIXTURE ADMIN", exact=True).count()
        assert page.evaluate("!localStorage.getItem('pondfish_admin_user')")
        full = ctx.request.get(url + summary_path)
        assert full.status == 200
        assert isinstance(full.json()["admin"]["securityFootprint"], list)
        assert full.headers.get("cache-control") == "private, no-store"

        flights.clear()
        with page.expect_response(is_dashboard) as refresh:
            page.get_by_title("Refresh Metrics").click()
        assert refresh.value.status == 200
        expect(page.get_by_role("heading", name="Store overview")).to_be_visible()
        page.wait_for_timeout(350)
        assert flights == [(dash_path, "period=today")], flights

        # Next Link must keep the authenticated layout and document mounted.
        page.evaluate("window.__adminSpeedNavigationFixture = 'same-document'")
        flights.clear()
        page.get_by_role("link", name="View bookings").first.click()
        expect(page.get_by_role("heading", name="Online Bookings")).to_be_visible()
        assert page.evaluate("window.__adminSpeedNavigationFixture") == "same-document"
        page.go_back()
        expect(page.get_by_role("heading", name="Store overview")).to_be_visible()
        page.wait_for_timeout(350)
        assert page.evaluate("window.__adminSpeedNavigationFixture") == "same-document"
        assert not any(u == summary_path for u, _ in flights), flights

        flights.clear()
        with page.expect_response(is_summary) as fresh:
            with page.expect_response(is_dashboard):
                page.reload()
        expect(page.get_by_role("heading", name="Store overview")).to_be_visible()
        page.wait_for_timeout(350)
        assert [f for f in flights if f[0] == summary_path] == [(summary_path,"summary=1")], flights
        assert [f for f in flights if f[0] == dash_path] == [(dash_path,"period=today")], flights

        if pending_state:
            # Delay the delivery of a real authorized summary response:
            # no loading card or protected children should mount beforehand.
            pattern = re.compile(re.escape(url) + r"/api/v1/admin/auth/me\?summary=1$")
            pending_checks = []
            def hold_summary(intercept):
                real = intercept.fetch()
                try:
                    pending_checks.append(
                        page.locator('[aria-label="Checking administrator session"]').is_visible()
                        and page.get_by_text("Loading Dashboard...", exact=True).count() == 0
                        and page.get_by_text("Connecting to secure session", exact=True).count() == 0
                        and page.get_by_role("heading", name="Store overview").count() == 0
                    )
                finally:
                    intercept.fulfill(response=real)

            page.route(pattern, hold_summary)
            page.reload()
            expect(page.get_by_role("heading", name="Store overview")).to_be_visible()
            page.unroute(pattern, hold_summary)
            assert pending_checks == [True], pending_checks

            # A persistent error must not become a permanent blank page. Mock
            # only this single 503 response, then retry the native summary route.
            def temporarily_unavailable(intercept):
                intercept.fulfill(status=503, json={"success":False,"error":{
                    "code":"SESSION_REGISTRY_UNAVAILABLE","message":"Session verification temporarily unavailable. Please retry."}})
            page.route(pattern, temporarily_unavailable)
            page.reload()
            expect(page.get_by_text("Service Temporarily Unavailable", exact=True)).to_be_visible()
            expect(page.get_by_role("button",name="Retry Connection",exact=True)).to_be_visible()
            assert page.get_by_role("heading",name="Store overview").count() == 0
            page.unroute(pattern, temporarily_unavailable)
            with page.expect_response(is_summary) as retry:
                page.get_by_role("button",name="Retry Connection",exact=True).click()
            assert retry.value.status == 200
            expect(page.get_by_role("heading",name="Store overview")).to_be_visible()
            print("PASS blank auth-pending view, hidden private content, persistent 503 shown and actual retry succeeds.",flush=True)

        if account_switch:
            other = ctx.new_page()
            observe(other)
            other.set_default_timeout(30000)
            with page.expect_response(is_summary, timeout=60000) as switched:
                perform_login(other, SECOND, expired=True)
            assert switched.value.status == 200
            assert switched.value.json()["admin"]["email"] == SECOND
            expect(page.get_by_role("heading", name="Store overview")).to_be_visible()
            assert not page.get_by_text("Review store admin", exact=True).count(), "Old identity remained after cookie switch"
            assert ctx.request.get(url + summary_path + "?summary=1").json()["admin"]["email"] == SECOND

            logout = other.locator("#nav-admin-logout")
            other.get_by_role("button", name="Toggle navigation menu").click()
            logout.click()
            expect(other.locator("#admin-email")).to_be_visible()
            expect(page.locator("#admin-email")).to_be_visible()
            assert ctx.request.get(url + dash_path).status == 401
            assert not page.get_by_role("heading", name="Store overview").count()
        assert not errors, errors
        print(f"PASS {width}px one summary + one Overview GET per load, fresh reload, safe full profile, client drilldown/back; cross-tab={account_switch}. First auth {first_auth_ms:.0f}ms, Overview {first_dash_ms:.0f}ms; refresh {refresh.value.request.timing['responseEnd']:.0f}ms (local synthetic fixture).", flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, choices=[3361,3362], default=3361)
    parser.add_argument("--only", choices=["desktop","mobile","both"], default="both")
    parser.add_argument("--skip-switch", action="store_true")
    parser.add_argument("--pending-state", action="store_true")
    opts=parser.parse_args()
    base=f"http://127.0.0.1:{opts.port}"
    guard_spec=importlib.util.spec_from_file_location("fixture_guard",ROOT/"tests/review/actual-smoke.py")
    guard=importlib.util.module_from_spec(guard_spec);guard_spec.loader.exec_module(guard)
    guard.URL=base
    guard.preflight()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
            args=["--no-first-run","--disable-background-networking","--disable-component-update",
                  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"])
        try:
            if opts.only in ("desktop","both"):
                run(browser,base,1280,not opts.skip_switch,opts.pending_state)
            if opts.only in ("mobile","both"):
                run(browser,base,390,False)
        finally:
            browser.close()
