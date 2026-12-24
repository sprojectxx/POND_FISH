"""Actual custom-Next + synthetic PG origin regression, isolated :3351 only.

Never promotes or replaces :3000, never uses real configuration, and preserves
the old preview pointer. Runs against the native signed-in admin browser.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
PORT=3351
PREFIX="/api/v1/admin/sales-controls"
URLS=[f"http://127.0.0.1:{PORT}",f"http://localhost:{PORT}"]
HTTP=build_opener(ProxyHandler({}))

def load_helper():
    spec=importlib.util.spec_from_file_location("origin_fixture_preview",ROOT/"tests/review/actual-preview.py")
    helper=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    helper.WEBPORTS=(PORT,)
    return helper

def child(pointer):
    helper=load_helper()
    helper.POINTER=pointer
    # On Windows a brief concurrent state read can deny os.replace. Only
    # the disposable launcher state writer is retried; never app/API writes.
    def write_state(path,value):
        tmp=path.with_suffix('.new')
        tmp.write_text(json.dumps(value),encoding='utf8')
        for attempt in range(20):
            try:
                os.replace(tmp,path)
                return
            except PermissionError:
                if attempt==19:raise
                time.sleep(.05)
    helper.json_write=write_state
    helper.serve()

def read_fixture_state(pointer,helper):
    helper.POINTER=pointer
    root,state=helper.read_state()
    return root,state

def preflight(url):
    with HTTP.open(url+"/api/v1/public/fish",timeout=30) as f:
        d=json.load(f)
    fish={i["id"]:i.get("name") for i in d.get("data",[])}
    assert fish.get("10000000-0000-4000-8000-000000000001")=="Review Rohu"
    assert fish.get("10000000-0000-4000-8000-000000000002")=="Review Catla"
    assert all(k.startswith("10000000-0000-4000-8000-00000000000") for k in fish)

def login(page,base):
    page.goto(base+"/admin/login?redirect=%2Fadmin%2Fsales-controls")
    page.locator("#admin-email").fill("review@pondfish.invalid")
    page.locator("#admin-password").fill("LocalReview!4286")
    with page.expect_response(lambda r:r.url==base+"/api/v1/admin/auth/login") as res:
        page.locator("#admin-signin-button").click()
    assert res.value.status==200
    expect(page.get_by_role("heading",name="Sales Controls",exact=True)).to_be_visible()
    expect(page.get_by_role("switch",name="Allow scheduled booking")).to_be_visible()

def get_controls(ctx,base):
    r=ctx.request.get(base+PREFIX)
    assert r.status==200
    return r.json()["data"]

def click_save(page,base):
    page.get_by_label("Reason for change",exact=True).fill("Isolated origin verification")
    save=page.get_by_role("button",name="Save controls",exact=True)
    expect(save).to_be_enabled()
    with page.expect_response(lambda r:r.url==base+PREFIX and r.request.method=="PUT") as r:
        save.click()
    return r.value

def exercise(browser,base,baseline):
    ctx=browser.new_context(viewport={"width":1280,"height":840},service_workers="block")
    ctx.route("**/*",lambda route:route.continue_() if urlsplit(route.request.url).hostname in {"127.0.0.1","localhost"} and urlsplit(route.request.url).port==PORT else route.abort())
    try:
        preflight(base)
        p=ctx.new_page()
        p.set_default_timeout(20000)
        login(p,base)
        before=get_controls(ctx,base)
        toggle=p.get_by_role("switch",name="Allow scheduled booking")
        toggle.click()
        first=click_save(p,base)
        if baseline:
            assert first.status==403 and first.json()["error"]["message"]=="Wrong request origin."
            assert get_controls(ctx,base)==before
            print(f"BASELINE reproduced genuine same-origin 403: {base}",flush=True)
            return
        assert first.status==200, f"Authorized browser save returned {first.status}"
        after=get_controls(ctx,base)
        assert after["controls"]["version"]==before["controls"]["version"]+1
        assert after["scheduling"]["enabled"] is not before["scheduling"]["enabled"]
        assert after["controls"]["slots"]==before["controls"]["slots"]
        p.reload()
        expect(toggle).to_have_attribute("aria-checked",str(after["scheduling"]["enabled"]).lower())
        # Both loopback origins are fixture-approved, but changing alias is
        # still cross-origin; forged routing hints cannot change this.
        other=next(u for u in URLS if u!=base)
        payload={"controls":after["controls"],"reason":"Hostile request fixture","scheduling":{"enabled":not after["scheduling"]["enabled"],"eligibleFishIds":after["scheduling"]["eligibleFishIds"]}}
        for headers in (
            {"Origin":other},
            {"Origin":base,"X-Forwarded-Host":"evil.invalid"},
            {"Origin":base,"X-Forwarded-Host":urlsplit(other).netloc},
            {"Origin":base,"X-Forwarded-Proto":"https"},
            {"Origin":base,"X-Forwarded-Port":"9999"},
            {"Origin":base,"Forwarded":"host=evil.invalid;proto=https"},
            {"Origin":"https://evil.invalid"},
        ):
            r=ctx.request.put(base+PREFIX,data=payload,headers=headers)
            assert r.status==403, f"Expected rejection for {list(headers)}; got {r.status}"
        assert get_controls(ctx,base)==after
        # Original controls version is stale; an actual same-origin API call
        # must not overwrite the newer record.
        stale={"controls":before["controls"],"reason":"Old version fixture"}
        r=ctx.request.put(base+PREFIX,data=stale,headers={"Origin":base})
        assert r.status==409 and r.json()["error"]["code"]=="SALES_VERSION_CONFLICT"
        # Restore the synthetic policy via actual browser; verify its version.
        toggle.click()
        restore=click_save(p,base)
        assert restore.status==200
        restored=get_controls(ctx,base)
        assert restored["scheduling"]["enabled"]==before["scheduling"]["enabled"]
        assert restored["controls"]["version"]==after["controls"]["version"]+1
        print(f"PASS real browser save/reload on {base}; cross-origin/forged forwarding denied, stale revision 409, synthetic policy restored.",flush=True)
    finally:
        ctx.close()

def ordinary_receipt(browser,base):
    # A native demo booking exercises the ordinary checkout POST/receipt on
    # the actual custom server without reserving real or fixture inventory.
    spec=importlib.util.spec_from_file_location('origin_actual_smoke',ROOT/'tests/review/actual-smoke.py')
    flow=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(flow)
    flow.URL=base
    preflight(base)
    ctx=browser.new_context(viewport={'width':1280,'height':840},service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname in {'127.0.0.1','localhost'} and urlsplit(route.request.url).port==PORT else route.abort())
    try:
        page=ctx.new_page()
        page.set_default_timeout(20000)
        flow.login_customer(page,flow.DEMO) # Uses the known local fixture OTP.
        page.goto(base+'/fish/'+flow.BASE)
        page.get_by_role('button',name='Add to cart',exact=True).click()
        page.goto(base+'/checkout')
        confirm=page.get_by_role('button',name='Confirm demo booking',exact=True)
        expect(confirm).to_be_visible()
        with page.expect_response(lambda r:r.url==base+'/api/v1/customer/bookings' and r.request.method=='POST') as r:
            confirm.click()
        assert r.value.status==201
        booking=r.value.json()['data']
        assert booking['is_demo'] is True and booking.get('pickup_at') is None
        expect(page.get_by_role('heading',name='Demo booking placed',exact=True)).to_be_visible()
        expect(page.get_by_text('No payment was collected and no stock was reserved.',exact=True)).to_be_visible()
        print('PASS ordinary native demo checkout and receipt, no payment or stock reservation.',flush=True)
    finally:ctx.close()

def main(args):
    helper=load_helper()
    if helper.busy(PORT):
        raise RuntimeError("Fixture port occupied. No process stopped.")
    folder=Path(tempfile.mkdtemp(prefix="pf-origin-qa-")).resolve()
    pointer=folder/"isolated-pointer.json"
    proc=None
    try:
        env=dict(helper.ENV)
        log=folder/"launcher.log"
        with log.open("wb") as out:
            proc=subprocess.Popen([sys.executable,"-B",str(Path(__file__).resolve()),"--child",str(pointer)],
                cwd=ROOT,env=env,stdout=out,stderr=out,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        for _ in range(160):
            if proc.poll() is not None: raise RuntimeError("Isolated launcher exited before candidate ready.")
            if pointer.exists():
                try:
                    _,st=read_fixture_state(pointer,helper)
                    if st["phase"]=="candidate-ready":break
                    if st["phase"]=="failed":raise RuntimeError("Isolated database/server setup failed.")
                except (FileNotFoundError,json.JSONDecodeError):pass
            time.sleep(0.5)
        else: raise RuntimeError("Isolated fixture startup timed out.")
        with sync_playwright() as pw:
            b=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
                args=["--no-first-run","--disable-background-networking","--disable-component-update",
                      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"])
            try:
                if not args.receipt_only:
                    for base in URLS: exercise(b,base,args.baseline)
                if not args.baseline:ordinary_receipt(b,URLS[0])
            finally:b.close()
    finally:
        if proc is not None and proc.poll() is None:
            if pointer.exists():
                root,st=read_fixture_state(pointer,helper)
                assert st["launcherPid"]==proc.pid and helper.valid(root)
                (root/"stop-request").touch()
                proc.wait(timeout=100)
            else:
                proc.terminate();proc.wait(timeout=10)
        # Delete our wrapper folder only. The dedicated launcher owns its
        # PG/website state and closes its own processes. Keep that log for review.
        assert folder.parent==Path(tempfile.gettempdir()).resolve() and folder.name.startswith("pf-origin-qa-")
        shutil.rmtree(folder)

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--baseline",action="store_true")
    parser.add_argument("--receipt-only",action="store_true")
    parser.add_argument("--child",type=Path)
    args=parser.parse_args()
    if args.child:child(args.child)
    else:main(args)

