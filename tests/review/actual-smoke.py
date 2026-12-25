"""Focused end-to-end check of the REAL PondFish Next.js routes against the separate synthetic PG.
No mocking of the app, manual tokens, injected sessions, database credentials or payment actions.
Only 127.0.0.1:3351; refuses to send a login to any catalog other than this known fixture.
"""
import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import ProxyHandler, build_opener
import json
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
URL="http://127.0.0.1:3351"
IDS={"10000000-0000-4000-8000-00000000000"+str(i) for i in (1,2,3)}
BASE="10000000-0000-4000-8000-000000000001"
DEMO="9000000001"
NORMAL="9000000002"

def preflight():
    no_proxy=build_opener(ProxyHandler({}))
    with no_proxy.open(URL+"/api/v1/public/fish",timeout=30) as r:
        assert r.geturl()==URL+"/api/v1/public/fish"
        data=json.load(r)
    ids={row["id"] for row in data.get("data",[])}
    if not data.get("success") or not ids.issubset(IDS) or not {BASE,"10000000-0000-4000-8000-000000000002"}.issubset(ids):
        raise SystemExit("Refusing login: port 3351 did not return the precise private fixture catalog.")
    names={row["id"]:row.get("name") for row in data["data"]}
    if names.get(BASE)!="Review Rohu" or names.get("10000000-0000-4000-8000-000000000002")!="Review Catla":
        raise SystemExit("Refusing login: wrong synthetic catalog identities.")
    print("Confirmed isolated fixture catalog on 3351.",flush=True)

def fixture_code():
    # Only the dedicated launcher may read its own new synthetic log. No other log is read here.
    runner=ROOT/"tests/review/actual-preview.py"
    out=subprocess.run([sys.executable,"-B",str(runner),"--latest-fixture-otp"],
        capture_output=True,text=True,check=True,timeout=10,cwd=ROOT)
    codes=re.findall(r"(?<!\d)(\d{6})(?!\d)",out.stdout)
    if len(codes)!=1:raise RuntimeError("Fixture-only OTP helper did not identify one fresh verification code.")
    return codes[0]

def confirm_response(info,label):
    r=info.value
    if not r.ok:
        try: code=r.json().get("error",{}).get("code")
        except Exception:code=None
        raise RuntimeError(f"{label} returned HTTP {r.status} ({code or 'no domain code'}).")

def waited(p,path,action):
    with p.expect_response(lambda r:r.url.split('?',1)[0]==URL+path and r.request.method in ("POST","PUT")) as response:
        action()
    confirm_response(response,path)
    return response.value

def login_customer(p,phone):
    p.goto(URL+"/account?tab=bookings")
    p.get_by_role("button",name="Sign In with Mobile OTP").first.click()
    p.get_by_placeholder("10-digit mobile number").fill(phone)
    response=waited(p,"/api/v1/customer/auth/send-otp",lambda:p.get_by_role("button",name="Send OTP",exact=True).click())
    mode=response.json()["data"]["delivery"]
    expected="demo" if phone==DEMO else "local"
    if mode!=expected:raise RuntimeError("Unexpected OTP delivery mode; stopping without further requests.")
    code="246810" if phone==DEMO else fixture_code()
    p.get_by_placeholder("000000").fill(code)
    waited(p,"/api/v1/customer/auth/verify-otp",lambda:p.get_by_role("button",name="Verify & Continue").click())
    expect(p.get_by_role("button",name="Order again").first).to_be_visible()
    print("Verified customer via native "+mode+" OTP flow.",flush=True)

def admin(p):
    p.goto(URL+"/admin/login?redirect=%2Fadmin%2Fsales-controls")
    p.locator("#admin-email").fill("review@pondfish.invalid")
    p.locator("#admin-password").fill("LocalReview!4286")
    waited(p,"/api/v1/admin/auth/login",lambda:p.locator("#admin-signin-button").click())
    p.wait_for_url(re.compile(r"/admin/sales-controls(?:$|\?)"))
    expect(p.get_by_label("Discount on the extra fish (%)",exact=True)).to_be_visible()
    expect(p.get_by_role("heading",name="Scheduled booking")).to_be_visible()
    expect(p.get_by_role("heading",name="Spend-to-unlock offer")).to_be_visible()
    print("PASS admin password login and real Sales Controls read; no settings changed.",flush=True)

def demo(p):
    login_customer(p,DEMO)
    p.goto(URL+"/fish/"+BASE)
    # Three kg of the regular fish clears the seeded offer minimum before adding the extra.
    for _ in range(4): p.get_by_role("button",name="Increase weight by 0.5 kg").click()
    p.get_by_role("button",name="Add to cart",exact=True).click()
    p.goto(URL+"/checkout")
    expect(p.get_by_role("button",name="Confirm demo booking")).to_be_visible()
    expect(p.get_by_text("FREE · ₹0",exact=True)).to_have_count(2)
    day=p.locator("#pickup-day")
    expect(day).to_be_visible()
    assert day.locator("option").count()==8,"Expected standard pickup plus seven future days."
    p.get_by_role("button",name="Add Review Catla",exact=True).click()
    expect(p.get_by_text("Extra fish discount",exact=True)).to_be_visible()
    day.select_option(index=1)
    p.locator("#pickup-time").fill("10:17")
    p.get_by_role("button",name="Choose pickup time",exact=True).click()
    expect(p.get_by_role("button",name="Confirm demo booking")).to_be_visible()
    print("PASS catalog→editable cart→real demo checkout: future window, opted-in extra fish, free cutting/labour. No order placed.",flush=True)

def normal(p):
    login_customer(p,NORMAL)
    p.get_by_role("button",name="Order again").first.click()
    expect(p.get_by_text(re.compile("Added at current prices:")).first).to_be_visible()
    p.get_by_role("button",name="View and edit cart",exact=True).first.click()
    dialog=p.get_by_role("dialog")
    expect(dialog.get_by_role("button",name="Proceed to checkout")).to_be_visible()
    dialog.get_by_role("button",name="Proceed to checkout").click()
    expect(p.get_by_role("heading",name="Review pickup order")).to_be_visible()
    p.get_by_role("radio",name="Pay at pickup (cash)").check()
    expect(p.get_by_text("Amount due at pickup",exact=True)).to_be_visible()
    day=p.locator("#pickup-day")
    expect(day).to_be_enabled()
    day.select_option(index=1)
    p.locator("#pickup-time").fill("10:17")
    p.get_by_role("button",name="Choose pickup time",exact=True).click()
    expect(p.get_by_text("Amount due at pickup",exact=True)).to_be_visible()
    print("PASS real owned order→Order again→editable cart→live quote. No checkout confirmed.",flush=True)
    p.goto(URL+"/account?tab=profile")
    switch=p.get_by_role("switch",name="Fresh-stock alerts")
    expect(switch).to_be_visible()
    initial=switch.get_attribute("aria-checked")
    assert initial in ("true","false")
    other="true" if initial=="false" else "false"
    changed=False
    try:
        waited(p,"/api/v1/customer/preferences/fresh-stock",switch.click);changed=True
        expect(switch).to_have_attribute("aria-checked",other)
        p.reload()
        expect(switch).to_have_attribute("aria-checked",other)
    finally:
        if changed:
            waited(p,"/api/v1/customer/preferences/fresh-stock",switch.click)
            expect(switch).to_have_attribute("aria-checked",initial)
    print("PASS normal account stock preference changed through real API, survived refresh and was restored.",flush=True)

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("--only",choices=("all","admin","demo","normal"),default="all");o=ap.parse_args()
    preflight()
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
            args=["--no-first-run","--disable-background-networking","--disable-component-update","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"])
        for name,flow in (("admin",admin),("demo",demo),("normal",normal)):
            if o.only not in ("all",name):continue
            ctx=b.new_context(service_workers="block",viewport={"width":1280,"height":840})
            # Only external content is blocked. Same-origin requests never go through Playwright routing.
            ctx.route(re.compile(r"^https?://(?!127\.0\.0\.1:3351(?:/|$))"),lambda r:r.abort())
            p=ctx.new_page();p.set_default_timeout(20000)
            try:flow(p)
            finally:ctx.close()
        b.close()

if __name__=="__main__":main()
