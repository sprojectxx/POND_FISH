"""One synthetic customer race contract + spend check, no real app calls."""
import os
from playwright.sync_api import sync_playwright, expect

def check(url):
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
            args=["--disable-background-networking","--disable-component-update","--no-first-run"])
        errors=[]
        def buyer(suffix):
            ctx=browser.new_context(service_workers="block")
            def local(route):
                if route.request.url.startswith(url+"/"):return route.continue_()
                errors.append(route.request.url);return route.abort()
            ctx.route("**/*",local)
            p=ctx.new_page()
            p.goto(url+"/start-sample"+suffix)
            p.locator("#pickup-day").select_option(index=1)
            slot=p.locator("#pickup-slot")
            expect(slot).to_be_visible(timeout=30000)
            # Select entry through actual controls and wait for a successful matching requote.
            with p.expect_response(lambda r:"/bookings/preview" in r.url and r.status==200):
                slot.select_option(index=1)
            expect(p.get_by_role("button",name="Confirm demo booking")).to_be_visible()
            return p
        first=buyer("")
        second=buyer("?as=second")
        first.get_by_role("button",name="Add Catla (sample)",exact=True).click()
        expect(first.get_by_text("Spend benefit",exact=True)).to_be_visible()
        expect(first.get_by_text("−₹60.00",exact=True)).to_be_visible()
        expect(first.get_by_text("Extra fish discount",exact=True)).to_have_count(0)
        first.get_by_role("button",name="Confirm demo booking").click()
        expect(first.get_by_role("heading",name="Demo booking placed")).to_be_visible()
        with second.expect_response(lambda r:r.url.endswith("/customer/bookings") and r.request.method=="POST") as stale:
            second.get_by_role("button",name="Confirm demo booking").click()
        assert stale.value.status==409 and stale.value.json()["error"]["code"]=="PICKUP_UNAVAILABLE"
        expect(second.locator("p[role=alert]")).to_contain_text("sample pickup slot is full")
        second.reload()
        expect(second.get_by_role("button",name="Confirm demo booking")).to_be_visible()
        second.locator("#pickup-day").select_option(index=1)
        expect(second.locator("#pickup-slot")).to_be_disabled()
        assert not errors, "Unexpected non-loopback request"
        print("PASS: INR 400 qualified for INR 60 not INR 60 + INR 22. Two distinct sample customers saw the final place; one confirmed, the other got 409; fresh quote had standard pickup only.",flush=True)
        browser.close()
