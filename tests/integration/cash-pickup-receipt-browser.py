"""UI-only fixture for frozen cash balances. No app routes, DB, env files or real payments."""
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
PORT=3361
URL=f"http://127.0.0.1:{PORT}"
FUTURE="2099-12-30T12:00:00Z"
PAST="2000-01-01T00:00:00Z"
BASE={"id":"fixture","status":"CONFIRMED","is_demo":False,"booking_code":"CASH-FIXTURE",
      "expires_at":FUTURE,"created_at":"2030-07-10T01:30:00Z","pickup_at":"2030-07-11T05:00:00Z",
      "total_amount":260,"sub_credit_used":50,"razorpay_paid":0,"first_fish_name":"Sample Rohu",
      "items":[{"id":"item","fish_id":"sample-fish","fish_name":"Sample Rohu","quantity_kg":1,"subtotal":260}],
      "sales_snapshot":{"tender":"PAY_AT_PICKUP","balanceDue":210,"subtotal":260,
                       "gatewayFee":8,"feeGst":2,"pricing":{"cuttingFee":0,"labourFee":0}}}
def record(id,status,**changes):
    return dict(BASE,id=id,booking_code=id,status=status,**changes)

CASES=[record("CONFIRMED","CONFIRMED"),record("PREPARING","PENDING_COLLECTION"),
       record("COLLECTED","COMPLETED"),record("EXPIRED","EXPIRED"),record("CANCELLED","CANCELLED"),
       record("STALE","CONFIRMED",expires_at=PAST),
       record("LEGACY","CONFIRMED",sales_snapshot=None,razorpay_paid=160),
       record("UNKNOWN","CONFIRMED",sales_snapshot={"tender":"PAY_AT_PICKUP","balanceDue":None}),
       record("DEMO","CONFIRMED",is_demo=True)]
RECORDS={r["id"]:r for r in CASES}
BODY="""'use client';
import {useState} from 'react';
import CheckoutReceipt,{makeReceipt} from './(public)/checkout/CheckoutReceipt';
import {BookingCard} from './(public)/account/BookingDetails';
const bookings=BOOKINGS;
export default function Screen(){
 const [open,setOpen]=useState({});
 const [selected,setSelected]=useState('CONFIRMED');
 return <main><label>Receipt state<select value={selected} onChange={e=>setSelected(e.target.value)}>
 {bookings.map(b=><option key={b.id}>{b.id}</option>)}</select></label>
 <CheckoutReceipt receipt={makeReceipt(bookings.find(b=>b.id===selected),{items:[],summary:{}},[])}/>
 <section aria-label="Booking history">{bookings.map(b=><BookingCard key={b.id} booking={b} expanded={!!open[b.id]} onToggle={()=>setOpen(old=>({...old,[b.id]:!old[b.id]}))}/>)}</section></main>;
}
""".replace("BOOKINGS",json.dumps(CASES))

def run(browser):
    ctx=browser.new_context(viewport={"width":390,"height":820},service_workers="block")
    errors=[]
    p=ctx.new_page();p.on("pageerror",lambda e:errors.append(str(e)))
    def intercept(r):
        u=urlsplit(r.request.url)
        if u.hostname!="127.0.0.1" or u.port!=PORT:
            errors.append("External request");return r.abort()
        if u.path.startswith("/api/v1/customer/bookings/"):
            b=RECORDS.get(u.path.rsplit("/",1)[-1])
            if b:return r.fulfill(json={"success":True,"data":b})
        if u.path.startswith("/api/"):errors.append("Unexpected request");return r.abort()
        return r.continue_()
    ctx.route("**/*",intercept)
    p.goto(URL)
    receipt=p.locator("section[aria-labelledby=checkout-confirmation-title]")
    expect(receipt.get_by_role("heading",name="Booking confirmed")).to_be_visible()
    row=receipt.locator("dl > div").filter(has_text="Cash due at pickup")
    expect(row.get_by_text("₹210.00",exact=True)).to_be_visible()
    expect(receipt.get_by_text("Cash only at pickup.",exact=False)).to_be_visible()
    expect(receipt.get_by_text("Payment fees incl. GST",exact=True)).to_have_count(0)
    expect(receipt.get_by_text("Online payment",exact=True)).to_have_count(0)
    select=p.get_by_label("Receipt state")
    for name in ("COLLECTED","CANCELLED","EXPIRED","STALE","LEGACY","DEMO"):
        select.select_option(name)
        expect(receipt.get_by_text("Cash due at pickup",exact=True)).to_have_count(0)
        if name=="COLLECTED":expect(receipt.get_by_text("Cash collected",exact=True)).to_be_visible()
        if name=="LEGACY":expect(receipt.get_by_text("Online payment",exact=True)).to_be_visible()
        if name=="DEMO":expect(receipt.get_by_role("heading",name="Demo booking placed")).to_be_visible()
    for record in CASES:
        id=record["id"]
        card=p.get_by_role("article",name="Booking "+id,exact=True)
        due=id in ("CONFIRMED","PREPARING","UNKNOWN")
        expect(card.get_by_text("Cash due at pickup:",exact=False)).to_have_count(1 if due else 0)
        expect(card.get_by_text("Cash collected:",exact=False)).to_have_count(1 if id=="COLLECTED" else 0)
        card.get_by_role("button",name="View details for "+id).click()
        expect(card.get_by_text("Order total",exact=True)).to_be_visible()
        expect(card.get_by_text("Cash due at pickup",exact=True)).to_have_count(1 if due else 0)
        expect(card.get_by_text("Cash collected",exact=True)).to_have_count(1 if id=="COLLECTED" else 0)
        expect(card.get_by_text("Paid online",exact=True)).to_have_count(1 if id in ("LEGACY","DEMO") else 0)
        if id in ("CONFIRMED","PREPARING","COLLECTED"):expect(card.get_by_text("₹210.00",exact=True)).to_be_visible()
        if id=="UNKNOWN":expect(card.get_by_text("Amount unavailable",exact=True)).to_be_visible()
        card.get_by_role("button",name="Hide details for "+id).click()
    assert not errors,errors
    ctx.close()
    print("PASS receipt + booking history: active cash due; collected only if completed; expired/cancelled/stale not due; no gateway fee rows; legacy/demo unchanged; unknown balance not invented.",flush=True)

def main():
    with socket.socket() as fence:
        if fence.connect_ex(("127.0.0.1",PORT))==0:raise RuntimeError("Port occupied. Nothing started.")
    folder=Path(tempfile.mkdtemp(prefix="pondfish-cash-receipt-only-")).resolve();deps=folder/"node_modules"
    proc=log=None
    try:
        files=["jsconfig.json","components/ui/PickupSummary.jsx","lib/reorder-cart.js","lib/cart-limit.js"]
        files += ["app/(public)/"+f for f in ("checkout/CheckoutReceipt.jsx","checkout/SalesPriceRows.jsx","checkout/FishThumbnail.jsx",
            "checkout/checkout.module.css","account/OrderReview.jsx","account/BookingDetails.jsx","account/BookingHistory.module.css",
            "account/ReorderAction.jsx","lib/customer-session.js","components/Icons.jsx")]
        for name in files:
            dest=folder/name;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/name,dest)
        (folder/"package.json").write_text('{"name":"cash-ui-only","private":true}')
        # Avoid route conflict: copied components are not mounted as route pages.
        (folder/"app/page.jsx").write_text(BODY,encoding="utf8")
        (folder/"app/layout.jsx").write_text("export default function Root({children}) {return <html><body>{children}</body></html>}")
        if os.name=="nt":
            from _winapi import CreateJunction
            CreateJunction(str(ROOT/"node_modules"),str(deps))
        else:deps.symlink_to(ROOT/"node_modules",target_is_directory=True)
        env={k:v for k,v in os.environ.items() if k.upper() in {"PATH","SYSTEMROOT","WINDIR","TEMP","TMP","PATHEXT","COMSPEC","LOCALAPPDATA","APPDATA","USERPROFILE","HOME"}}
        env.update(NODE_ENV="development",NEXT_TELEMETRY_DISABLED="1")
        log=(folder/"server.log").open("wb")
        proc=subprocess.Popen([shutil.which("node"),str(deps/"next/dist/bin/next"),"dev","-H","127.0.0.1","-p",str(PORT)],
            cwd=folder,env=env,stdout=log,stderr=log,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        for _ in range(65):
            if proc.poll() is not None:break
            try:
                with urlopen(URL,timeout=10) as r:
                    if r.status==200:break
            except Exception:time.sleep(.3)
        else:raise RuntimeError((folder/"server.log").read_text(errors="replace")[-1500:])
        if proc.poll() is not None:raise RuntimeError((folder/"server.log").read_text(errors="replace")[-1500:])
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
                args=["--disable-background-networking","--disable-component-update","--no-first-run"])
            run(browser);browser.close()
    finally:
        if proc and proc.poll() is None:
            if os.name=="nt":subprocess.run(["taskkill","/T","/F","/PID",str(proc.pid)],capture_output=True)
            else:proc.terminate()
            proc.wait(timeout=15)
        if log:log.close()
        assert folder.parent==Path(tempfile.gettempdir()).resolve() and folder.name.startswith("pondfish-cash-receipt-only-")
        if deps.exists():
            assert deps.resolve()==(ROOT/"node_modules").resolve()
            os.rmdir(deps) if os.name=="nt" else deps.unlink()
        shutil.rmtree(folder)
if __name__=="__main__":main()
