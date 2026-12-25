"""Offline UI smoke. Copies explicit source files only; no backend routes, credentials or customer data."""
import copy
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import urlopen
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
PORT=3348
URL=f"http://127.0.0.1:{PORT}"
BASE="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
DAY="2031-02-02"
DEF={"version":0,"recommendationPct":10,"eligibleFishIds":[],"cutting":{"enabled":False,"amount":0},"labour":{"enabled":False,"amount":0},
     "threshold":{"enabled":False,"minimum":0,"discountPct":0,"freeCutting":False,"freeLabour":False},"slots":[{"day":DAY,"time":"09:30","capacity":4,"fishKg":{BASE:1.225}}]}


def exercise(browser,width):
    ctx=browser.new_context(viewport={"width":width,"height":860},service_workers="block")
    saved=copy.deepcopy(DEF)
    scheduling={"supported":False,"configured":False,"enabled":False,"eligibleFishIds":[],"hours":None}
    puts=[]
    fail_next=[False]
    errors=[]
    page=ctx.new_page()
    page.on("pageerror", lambda err: errors.append(str(err)))
    def intercept(route):
        u=urlsplit(route.request.url)
        if u.hostname!="127.0.0.1" or u.port!=PORT:
            errors.append("external request")
            return route.abort()
        if u.path=="/api/v1/admin/auth/me": return route.fulfill(json={"success":True,"admin":{"name":"Fixture Staff","role":"ADMIN"}})
        if u.path=="/api/v1/admin/sales-controls":
            if route.request.method=="GET":return route.fulfill(json={"success":True,"data":{"controls":saved,"storeId":"offline-store","fish":[{"id":BASE,"name":"Fixture fish"}],"firstDay":DAY,"lastDay":"2031-02-08","scheduling":scheduling}})
            if route.request.method=="PUT":
                b=route.request.post_data_json
                puts.append(b)
                if fail_next[0]:
                    fail_next[0]=False
                    return route.fulfill(status=409,json={"success":False,"error":{"message":"These controls changed. Reload before saving."}})
                saved.update(b["controls"],version=saved["version"]+1)
                if "scheduling" in b:
                    assert scheduling["supported"], "Scheduling transmitted before migration"
                    assert set(b["scheduling"])=={"enabled","eligibleFishIds"}
                    scheduling.update(b["scheduling"],configured=True)
                return route.fulfill(json={"success":True,"data":{"controls":saved,"scheduling":scheduling}})
        if u.path.startswith("/api/"):
            errors.append(u.path)
            return route.abort()
        return route.continue_()
    ctx.route("**/*",intercept)
    page.goto(URL+"/admin")
    nav=page.get_by_role("button",name="Toggle navigation menu")
    expect(nav).to_be_visible()
    nav.click()
    link=page.get_by_role("link",name="Sales Controls")
    expect(link).to_be_visible()
    link.click()
    expect(page.get_by_role("heading",name="Sales Controls")).to_be_visible()
    expect(page.get_by_text("FREE · ₹0",exact=True)).to_have_count(2)
    save=page.get_by_role("button",name="Save controls",exact=True)
    save_help=page.locator("#sales-save-help")
    reason=page.get_by_label("Reason for change",exact=True)
    pct=page.get_by_label("Discount on the extra fish (%)")
    title=page.get_by_role("heading",name="Sales Controls",exact=True)
    preview=page.locator("section").filter(has=page.get_by_role("heading",name="Scheduled booking",exact=True))
    booking=preview.get_by_role("switch",name="Allow scheduled booking")
    schedule_fish=preview.get_by_label("Fixture fish",exact=True)
    offers=page.locator("section").filter(has=page.get_by_role("heading",name="Spend-to-unlock offer",exact=True))
    expect(title).to_have_class("pf-admin-page-title")
    assert title.evaluate("el=>getComputedStyle(el).color")=="rgb(15, 44, 89)"
    assert save.evaluate("el=>getComputedStyle(el).backgroundColor")=="rgb(30, 86, 160)"
    expect(preview.get_by_text("UI preview only",exact=True)).to_have_count(0)
    expect(preview.get_by_text("Scheduled booking settings are unavailable",exact=False)).to_be_visible()
    expect(preview.get_by_text("1 existing pickup window remains configured",exact=False)).to_be_visible()
    expect(save).to_be_disabled()
    expect(save_help).to_have_text("No changes to save.")
    expect(booking).to_have_attribute("aria-checked","false")
    expect(schedule_fish).to_be_disabled()
    expect(booking).to_be_disabled()
    expect(save).to_be_disabled()
    assert not puts, "Unavailable schedule settings must not issue any PUT"
    assert page.get_by_role("button",name="Add pickup window").count()==0
    assert page.get_by_label("Order capacity",exact=True).count()==0

    page.get_by_label("Enable the checkout offer").check()
    offers.get_by_label("Fixture fish",exact=True).check()
    page.get_by_label("Charge for cutting").check()
    page.get_by_label("Per order (₹)",exact=True).fill("15.25")
    page.get_by_label("Charge for labour").check()
    page.get_by_label("Per order (₹)",exact=True).nth(1).fill("")
    page.get_by_label("Charge for labour").uncheck()
    page.get_by_label("Minimum eligible spend (₹)").fill("200")
    page.get_by_label("Also waive labour at the minimum").check()
    reason.fill("four")
    expect(save).to_be_disabled()
    expect(save_help).to_contain_text("at least 5 characters")
    reason.fill("Update supported settings only")
    expect(save).to_be_enabled()
    with page.expect_response(lambda r:r.url==URL+"/api/v1/admin/sales-controls" and r.request.method=="PUT") as sent:
        save.click()
    assert sent.value.status==200
    expect(page.get_by_role("status")).to_contain_text("Changes saved")
    c=puts[-1]["controls"]
    assert len(puts)==1 and set(c)==set(DEF) and 'scheduling' not in puts[-1]
    assert c["slots"]==DEF["slots"],"Legacy windows changed"
    assert saved["eligibleFishIds"]==[BASE] and saved["cutting"]=={"enabled":True,"amount":15.25}
    assert saved["labour"]["enabled"] is False and isinstance(saved["labour"]["amount"],(int,float))
    assert saved["threshold"]["enabled"] and saved["threshold"]["minimum"]==200 and saved["threshold"]["freeLabour"]
    assert saved["recommendationPct"]==10 and saved["threshold"]["discountPct"]==0
    expect(booking).to_have_attribute("aria-checked","false")
    expect(schedule_fish).to_be_disabled()

    page.reload()
    expect(booking).to_have_attribute("aria-checked","false")
    expect(schedule_fish).not_to_be_checked()
    expect(page.get_by_label("Charge for cutting")).to_be_checked()
    expect(page.get_by_label("Per order (₹)",exact=True)).to_have_value("15.25")
    expect(preview.get_by_text("1 existing pickup window remains configured",exact=False)).to_be_visible()
    # Existing stale edit guard is still active for the supported controls.
    fail_next[0]=True
    pct.fill("12");reason.fill("Another revision")
    with page.expect_response(lambda r:r.url==URL+"/api/v1/admin/sales-controls" and r.request.method=="PUT") as stale:
        save.click()
    assert stale.value.status==409 and puts[-1]["controls"]["slots"]==DEF["slots"]
    expect(page.locator("p[role=alert]")).to_contain_text("Reload before saving")
    page.get_by_role("button",name="Reload saved controls").click()
    expect(pct).to_have_value("10")
    # Switch the fixture contract on after the migration. Legacy windows still
    # control checkout, without an opt-in to the new schedule policy.
    scheduling.update(supported=True, configured=False, enabled=False, eligibleFishIds=[], hours=None)
    page.reload()
    expect(preview.get_by_text("Existing windows",exact=True)).to_be_visible()
    expect(booking).to_have_attribute("aria-checked","true")
    expect(save).to_be_disabled()
    assert preview.get_by_text("previously published pickup",exact=False).count()==1
    def save_ok(change):
        reason.fill(change)
        expect(save).to_be_enabled()
        with page.expect_response(lambda r:r.url==URL+"/api/v1/admin/sales-controls" and r.request.method=="PUT") as done:
            save.click()
        assert done.value.status==200
        expect(reason).to_have_value("")
        assert puts[-1]["controls"]["slots"]==DEF["slots"]
        return puts[-1]

    # A commercial-only edit does NOT auto-activate or clear the new policy.
    pct.fill("11")
    assert "scheduling" not in save_ok("Change offer only")
    assert not scheduling["configured"]

    # An explicit OFF is a real edit to the legacy policy, even if its new
    # backend enabled flag defaults to false. No fish/hours needed to turn off.
    booking.click()
    assert save_ok("Disable new scheduled pickups")["scheduling"]=={"enabled":False,"eligibleFishIds":[]}
    expect(preview.get_by_text("Saved: OFF",exact=True)).to_be_visible()
    expect(booking).to_have_attribute("aria-checked","false")
    booking.click()
    reason.fill("Enable scheduled booking")
    expect(save).to_be_disabled()
    expect(save_help).to_contain_text("at least one eligible fish")
    schedule_fish.check()
    expect(save).to_be_disabled()
    expect(save_help).to_contain_text("valid store opening and closing hours")
    expect(preview.get_by_role("link",name="Store Operations")).to_have_attribute("href","/admin/settings")

    # Both malformed and overnight hours prevent enabling until saved hours
    # are actually valid. GET/reload represents correcting Store Operations.
    for hours in ({"openingTime":"9:00","closingTime":"17:00"}, {"openingTime":"20:00","closingTime":"08:00"}):
        scheduling["hours"]=hours;page.reload()
        expect(booking).to_have_attribute("aria-checked","false")
        booking.click();schedule_fish.check();reason.fill("Try unsupported hours")
        expect(save).to_be_disabled()
        expect(save_help).to_contain_text("valid store opening and closing hours")
    scheduling["hours"]={"openingTime":"08:00","closingTime":"18:00"}
    page.reload()
    expect(booking).to_have_attribute("aria-checked","false")
    expect(preview.get_by_text("08:00–18:00 IST",exact=False)).to_be_visible()
    booking.click();schedule_fish.check()
    expect(save).to_be_disabled()  # Reason required for the scheduling edit too.
    assert save_ok("Enable next seven days")["scheduling"]=={"enabled":True,"eligibleFishIds":[BASE]}
    expect(preview.get_by_text("Saved: ON",exact=True)).to_be_visible()
    page.reload()
    expect(booking).to_have_attribute("aria-checked","true")
    expect(schedule_fish).to_be_checked()
    expect(preview.get_by_text("only for orders with no payment due",exact=False)).to_be_visible()
    pct.fill("12")
    assert "scheduling" not in save_ok("Edit offer while scheduling enabled")
    assert saved["slots"]==DEF["slots"]
    assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth"),"horizontal overflow"
    assert not errors,errors
    ctx.close()
    print(f"PASS {width}px actual sidebar to Sales Controls: unavailable scheduling isolation, legacy opt-out, explicit policy and valid-hour saves, unchanged legacy slots, unrelated fields, stale recovery.",flush=True)


def main():
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1",PORT))==0:raise RuntimeError("Fixture port occupied; no changes made.")
    folder=Path(tempfile.mkdtemp(prefix="pond-admin-controls-only-")).resolve()
    deps=folder/"node_modules"
    proc=log=None
    try:
        for f in ["jsconfig.json","app/(admin)/admin.css","app/(admin)/layout.jsx","lib/portal-routing.js","lib/admin-read-flight.js","lib/admin-initial-page.jsx",
                  "app/(admin)/admin/sales-controls/page.jsx","app/(admin)/admin/sales-controls/sales.module.css",
                  "components/ui/AdminPageHeader.jsx","components/ui/RefreshIcon.jsx"]:
            dest=folder/f
            dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(ROOT/f,dest)
        (folder/"package.json").write_text('{"name":"admin-sales-ui-fixture","private":true}',encoding="utf8")
        (folder/"app/layout.jsx").write_text("export default function Layout({children}){return <html><body>{children}</body></html>}",encoding="utf8")
        (folder/"app/(admin)/admin/page.jsx").write_text("export default function Home(){return <h1>Fixture admin home</h1>}",encoding="utf8")
        if os.name=="nt":
            from _winapi import CreateJunction
            CreateJunction(str(ROOT/"node_modules"),str(deps))
        else:deps.symlink_to(ROOT/"node_modules",target_is_directory=True)
        env={k:v for k,v in os.environ.items() if k.upper() in {"PATH","SYSTEMROOT","WINDIR","TEMP","TMP","PATHEXT","COMSPEC","LOCALAPPDATA","APPDATA","USERPROFILE","HOME"}}
        env.update(NEXT_TELEMETRY_DISABLED="1",NODE_ENV="development")
        log=(folder/"fixture.log").open("wb")
        proc=subprocess.Popen([shutil.which("node"),str(deps/"next/dist/bin/next"),"dev","-H","127.0.0.1","-p",str(PORT)],cwd=folder,env=env,stdout=log,stderr=log,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        for i in range(80):
            if proc.poll() is not None: raise RuntimeError((folder/"fixture.log").read_text(errors="replace")[-2800:])
            try:
                with urlopen(URL+"/admin",timeout=10) as r:
                    if r.status==200:break
            except Exception:time.sleep(.3)
        else:raise RuntimeError((folder/"fixture.log").read_text(errors="replace")[-2800:])
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,args=["--disable-background-networking","--disable-component-update","--no-first-run"])
            try:
                for width in [1280,390]:exercise(browser,width)
            finally:browser.close()
    finally:
        if proc and proc.poll() is None:
            if os.name=="nt":subprocess.run(["taskkill","/T","/F","/PID",str(proc.pid)],capture_output=True,check=False)
            else:proc.terminate()
            proc.wait(timeout=15)
        if log:log.close()
        assert folder.parent==Path(tempfile.gettempdir()).resolve() and folder.name.startswith("pond-admin-controls-only-")
        if deps.exists():
            assert deps.resolve()==(ROOT/"node_modules").resolve()
            os.rmdir(deps) if os.name=="nt" else deps.unlink()
        shutil.rmtree(folder)

if __name__=="__main__":main()
