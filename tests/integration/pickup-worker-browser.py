"""Focused synthetic staff detail test, source-only Next fixture; no real app or database."""
import os, shutil, subprocess, socket, tempfile, time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
PORT=3363
URL=f"http://127.0.0.1:{PORT}"
ID="fixture"
BOOK={"id":ID,"status":"PENDING_COLLECTION","mine":True,"claimed_by":"fixture-worker","claimed_name":"Fixture worker",
      "booking_code":"REVIEW-001","is_demo":False,"customer_name":"Synthetic customer",
      "created_at":"2030-01-01T00:00:00Z","expires_at":"2099-01-01T00:00:00Z","total_amount":90.25,
      "sub_credit_used":20,"razorpay_paid":0,"items":[{"fish_name":"Fixture fish","quantity_kg":1,"unit_price":100,"subtotal":100}],
      "sales_snapshot":{"tender":"PAY_AT_PICKUP","balanceDue":70.25,"pricing":{"cuttingFee":0,"labourFee":0}}}

def exercise(browser,width):
    ctx=browser.new_context(viewport={"width":width,"height":860},service_workers="block")
    page=ctx.new_page();calls=[];errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def route(r):
        u=urlsplit(r.request.url)
        if u.hostname!="127.0.0.1" or u.port!=PORT:
            errors.append("nonlocal");return r.abort()
        if u.path==f"/api/v1/worker/bookings/{ID}":
            return r.fulfill(json={"success":True,"data":BOOK})
        if u.path==f"/api/v1/worker/bookings/{ID}/complete":
            calls.append(r.request.post_data_json)
            return r.fulfill(json={"success":True,"data":{"booking":dict(BOOK,status="COMPLETED"),"transaction":{"transaction_number":"FIXTURE-RECEIPT"}}})
        if u.path.startswith("/api/"):errors.append(u.path);return r.abort()
        return r.continue_()
    ctx.route("**/*",route)
    page.goto(URL+f"/worker/bookings/{ID}")
    cash=page.locator("#pickup-cash-received")
    button=page.get_by_role("button",name="Complete Booking & Finalize Handover",exact=False)
    handover=page.get_by_label("Confirm Physical Handover:",exact=False)
    expect(page.get_by_text("₹70.25 at pickup",exact=True)).to_be_visible()
    expect(cash).to_have_value("")
    expect(button).to_be_disabled()
    expect(handover).to_be_disabled()
    for amount in ["70.24","70.26","70.250","-70.25"]:
        cash.fill(amount);expect(button).to_be_disabled();expect(handover).to_be_disabled()
    cash.fill("70.25");expect(handover).to_be_enabled();expect(button).to_be_disabled()
    handover.check();expect(button).to_be_enabled()
    cash.fill("70.24");expect(button).to_be_disabled();expect(handover).not_to_be_checked()
    cash.fill("70.25");handover.check();button.click()
    expect(page.get_by_text("FIXTURE-RECEIPT",exact=True)).to_be_visible()
    expect(page.get_by_text("₹70.25 collected",exact=True).first).to_be_visible()
    assert calls==[{"collection":{"method":"CASH","amountReceived":70.25}}] and not errors,(calls,errors)
    ctx.close()
    print(f"PASS {width}px: blank cash, incorrect amounts blocked, explicit exact cash + handover, exact RPC and receipt.",flush=True)

def main():
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1",PORT))==0:raise RuntimeError("Fixture port occupied")
    folder=Path(tempfile.mkdtemp(prefix="pf-worker-pickup-ui-")).resolve();deps=folder/"node_modules";proc=log=None
    try:
        for f in ["app/(worker)/worker/bookings/[id]/page.jsx","components/ui/PickupSummary.jsx","components/ui/OrderAssignment.jsx","components/ui/StaffForm.module.css","jsconfig.json"]:
            dst=folder/f;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/f,dst)
        # Reuse the common tender status label and any directly imported pure rendering dependencies.
        for f in ["components/ui/PickupTenderLabel.jsx","lib/pickup-payment-display.js","lib/booking-payment-display.js"]:
            if (ROOT/f).exists():
                dst=folder/f;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/f,dst)
        (folder/"package.json").write_text('{"name":"worker-pickup-ui-fixture","private":true}',encoding="utf8")
        (folder/"app/layout.jsx").write_text("export default function Layout({children}){return <html><body>{children}</body></html>}",encoding="utf8")
        if os.name=="nt":
            from _winapi import CreateJunction
            CreateJunction(str(ROOT/"node_modules"),str(deps))
        else:deps.symlink_to(ROOT/"node_modules",target_is_directory=True)
        env={k:v for k,v in os.environ.items() if k.upper() in {"PATH","SYSTEMROOT","WINDIR","TEMP","TMP","PATHEXT","COMSPEC","LOCALAPPDATA","APPDATA","USERPROFILE","HOME"}}
        env.update(NEXT_TELEMETRY_DISABLED="1",NODE_ENV="development")
        log=(folder/"fixture.log").open("wb")
        proc=subprocess.Popen([shutil.which("node"),str(deps/"next/dist/bin/next"),"dev","-H","127.0.0.1","-p",str(PORT)],cwd=folder,env=env,stdout=log,stderr=log,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        for _ in range(80):
            if proc.poll() is not None:raise RuntimeError((folder/"fixture.log").read_text(errors="replace")[-2000:])
            try:
                with urlopen(URL+f"/worker/bookings/{ID}",timeout=10) as r:
                    if r.status==200:break
            except Exception:time.sleep(.25)
        else:raise RuntimeError((folder/"fixture.log").read_text(errors="replace")[-2000:])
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
        assert folder.parent==Path(tempfile.gettempdir()).resolve() and folder.name.startswith("pf-worker-pickup-ui-")
        if deps.exists():
            assert deps.resolve()==(ROOT/"node_modules").resolve()
            os.rmdir(deps) if os.name=="nt" else deps.unlink()
        shutil.rmtree(folder)
if __name__=="__main__":main()
