"""Run from a checkout with Node dependencies, Python Playwright and Edge installed.
The fixture only copies frontend sources into a new temp directory. No real API
routes, environment files, user profiles, payments, inventory or customer data.
"""
import json
from datetime import datetime, timedelta, timezone
import sys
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

ROOT = Path(__file__).resolve().parents[2]
PORT = 3347
URL = f"http://127.0.0.1:{PORT}"
BASE = "10000000-0000-4000-8000-000000000001"
OFFER = "10000000-0000-4000-8000-000000000002"
DAY, TIME = (datetime.now(timezone(timedelta(hours=5,minutes=30))).date() + timedelta(days=1)).isoformat(), "09:30"
BOOK = "10000000-0000-4000-8000-000000000003"


def copy_source(out, rel):
    src, dst = ROOT / rel, out / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_dir():
        # Each copied directory is a narrow, source-only UI folder.
        for child in src.iterdir():
            if child.is_file() and child.suffix in {".js", ".jsx", ".css"}:
                copy_source(out, child.relative_to(ROOT))
    else:
        shutil.copyfile(src, dst)


def run_fixture(page, context, width):
    calls, confirms, bad_routes, errors = [], [], [], []
    fail_slot_once = [True]
    empty_offers = [False]
    paid = [False]
    progress_case = ["normal"]
    tender_only="--payment-tender-only" in sys.argv
    synthetic_payment=["unpaid"]
    payment_calls = []
    sales = {"pickup": {"day": DAY, "time": TIME}, "recommendedFishId": OFFER}
    charges = {"cuttingFee": 0, "labourFee": 5, "thresholdDiscount": 0,
               "recommendationDiscount": 10, "totalDiscount": 10, "thresholdQualified": False}
    booking = {"id": BOOK, "booking_code": "TEST-ONLY", "is_demo": True,
               "created_at": DAY + "T03:30:00Z", "expires_at": DAY + "T06:30:00Z",
               "pickup_at": DAY + "T04:00:00Z", "sales_snapshot": {"pricing": charges, "pickup": sales["pickup"]},
               "status": "CONFIRMED", "total_amount": 300, "total_quantity_kg": 2,
               "customer_name": "Fixture", "items": [
                  {"id": BASE, "fish_id": BASE, "fish_name": "Base fish", "quantity_kg": 1, "subtotal": 200},
                  {"id": OFFER, "fish_id": OFFER, "fish_name": "Extra fish", "quantity_kg": 1, "subtotal": 100}]}

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != "127.0.0.1" or url.port != PORT:
            bad_routes.append("external")
            return route.abort()
        path = url.path
        if path == "/fixture/extra.svg":
            return route.fulfill(status=200, content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><ellipse cx="20" cy="10" rx="16" ry="6" fill="teal"/></svg>')
        if not path.startswith("/api/"):
            return route.continue_()
        def send(data, status=200):
            return route.fulfill(status=status, json=data)
        if path == "/api/v1/customer/bookings/preview":
            payload = req.post_data_json
            assert payload["webItems"] == [{"fishId": BASE, "quantity": 1}]
            choices = payload["salesSelection"]
            calls.append(choices)
            if choices["pickup"] and fail_slot_once[0]:
                fail_slot_once[0] = False
                return send({"error":{"code":"PICKUP_UNAVAILABLE", "message":"Slot is no longer available."}}, 409)
            extra = bool(choices["recommendedFishId"])
            items = [{"fishId": BASE, "name": "Base fish", "quantityKg": 1, "subtotal": 200}]
            if extra:
                items.append({"fishId": OFFER,"name":"Extra fish","quantityKg":1,"subtotal":100})
            quote = {"webQuoteKey":json.dumps(choices), "items":items, "isDemo":True,
                     "canProceedToBooking":True, "summary":{"subtotal":300 if extra else 200,"finalPayableAmount":0,
                     "totalFee":0,"basePayableAmount":0,"subscriptionCreditUsed":0},
                     "inventory":{"isAvailable":True,"issues":[]},"paymentGateway":{"required":False},
                     "sales":{"pickup":choices["pickup"], "pricing":dict(charges, eligibleSpend=300 if extra else 200, recommendationDiscount=10 if extra else 0,
                     labourFee=5 if extra else 0), "slots":[{"day":DAY,"time":TIME,"remainingCapacity":1}],
                     "recommendations":[{"fishId":OFFER,"name":"Extra fish","quantityKg":1,"percent":10,"unitPrice":100,"imageUrl":"/fixture/extra.svg"}]}}
            if empty_offers[0]: quote["sales"]["recommendations"]=[]
            else:
                for number,name,price in [(4,"Catla",160),(5,"Rohu",220),(6,"Seer fish",360)]:
                    quote["sales"]["recommendations"].append({"fishId":f"10000000-0000-4000-8000-{number:012d}","name":name,"quantityKg":1,"percent":10,"unitPrice":price})
            if paid[0]:
                quote.update(isDemo=False, canProceedToBooking=False, paymentGateway={"required":True,"webTestEnabled":True})
                quote["summary"].update(basePayableAmount=250,finalPayableAmount=255,totalFee=5)
            # Synthetic quote projection mirrors the public contract; real precedence is tested in unit tests.
            pricing=quote["sales"]["pricing"]
            minimum, pct=(150,10) if paid[0] else (250,2)
            eligible=pricing["eligibleSpend"]
            qualified=eligible>=minimum
            spend=eligible*pct/100 if qualified else 0
            addon=10 if extra else 0
            pricing.update(thresholdQualified=qualified,thresholdDiscount=spend if spend>addon else 0,
                           recommendationDiscount=addon if addon>=spend else 0,totalDiscount=max(spend,addon))
            pricing["spendProgress"]=dict(minimum=minimum,eligibleSpend=eligible,remaining=max(0,minimum-eligible),
                discountPct=pct,freeCutting=False,freeLabour=False,qualified=qualified,spendDiscount=pricing["thresholdDiscount"],
                addOnDiscount=pricing["recommendationDiscount"],cuttingWaived=False,labourWaived=False)
            if tender_only:
                cash=payload.get("tender")=="PAY_AT_PICKUP"
                quote.update(isDemo=False,tender="PAY_AT_PICKUP" if cash else "ONLINE",canProceedToBooking=cash,
                    paymentGateway={"required":not cash,"webTestEnabled":not cash,"onlineHoldAvailable":True,"payAtPickupAvailable":True})
                quote["summary"].update(basePayableAmount=200,finalPayableAmount=200 if cash else 205,totalFee=0 if cash else 5)
            if progress_case[0]=="large-spend":
                pricing.update(thresholdDiscount=eligible*.15,thresholdQualified=True,recommendationDiscount=0,totalDiscount=eligible*.15)
                pricing["spendProgress"].update(minimum=100,remaining=0,discountPct=15,qualified=True,spendDiscount=eligible*.15,addOnDiscount=0)
            elif progress_case[0]=="fee-only":
                pricing.update(thresholdDiscount=0,thresholdQualified=True,recommendationDiscount=0,totalDiscount=0,labourFee=0)
                pricing["spendProgress"].update(minimum=100,remaining=0,discountPct=0,qualified=True,spendDiscount=0,addOnDiscount=0,freeLabour=True,labourWaived=True)
            elif progress_case[0]=="legacy":
                pricing.pop("spendProgress")
            return send({"success":True,"data":quote})
        if path == "/api/v1/payments/razorpay/web-checkout":
            data = req.post_data_json
            payment_calls.append(data["action"])
            if tender_only:
                order={"orderId":"order_fixturepay","amount":20500,"currency":"INR","keyId":"rzp_test_synthetic",
                    "expiresAt":(datetime.now(timezone.utc)+timedelta(minutes=12)).isoformat()}
                if data["action"]=="start":
                    assert data["salesSelection"]=={"pickup":None,"recommendedFishId":None}
                    return send({"success":True,"data":order})
                assert data["orderId"]==order["orderId"]
                return send({"success":True,"data":{"status":synthetic_payment[0], "retryOrder":order}})
            if data["action"] == "start":
                assert data["salesSelection"] == sales and data["items"] == [{"fishId":BASE,"quantity":1}]
                return send({"success":True,"data":{"orderId":"order_test_only","resumeOnly":True}})
            assert data == {"action":"check","orderId":"order_test_only"}
            return send({"success":True,"data":{"status":"unpaid"}})
        if path == "/api/v1/customer/bookings":
            data = req.post_data_json["webCheckout"]
            if tender_only:
                assert data["tender"]=="PAY_AT_PICKUP" and data["salesSelection"]=={"pickup":None,"recommendedFishId":None}
                confirms.append(data["attemptId"])
                return send({"success":True,"data":dict(booking,is_demo=False,razorpay_paid=0,total_amount=200,
                    pickup_at=None,sales_snapshot={"tender":"PAY_AT_PICKUP","balanceDue":200,"pricing":dict(charges,recommendationDiscount=0,totalDiscount=0)},
                    items=booking["items"][:1])})
            assert data["salesSelection"] == sales and json.loads(data["quoteKey"]) == sales
            assert data["items"] == [{"fishId": BASE, "quantity": 1}]
            confirms.append(data["attemptId"])
            if len(confirms) == 1: return route.abort()  # lost acknowledgement; keep key and choices
            return send({"success":True,"data":booking})
        if path == "/api/v1/worker/bookings/today":
            return send({"success":True,"data":[booking]})
        if path == "/api/v1/worker/bookings/" + BOOK:
            return send({"success":True,"data":booking})
        if path == "/api/v1/admin/bookings":
            return send({"success":True, "bookings":[booking]})
        if path == "/api/v1/admin/bookings/" + BOOK:
            return send({"success":True,"booking":booking})
        bad_routes.append(path)
        return route.abort()

    context.route("**/*", intercept)
    page.on("pageerror", lambda e: errors.append(str(e)))
    context.add_init_script("""if (!sessionStorage.getItem('fixtureLoaded')) {
        localStorage.setItem('pondfish_customer_token','fake-local-only');
        localStorage.setItem('pondfish_customer_user',JSON.stringify({id:'fixture',isDemo:true}));
        localStorage.setItem('pondfish_web_cart', JSON.stringify([{fishId:'""" + BASE + """',name:'Base fish',weightKg:1,unitPrice:200}]));
        sessionStorage.setItem('fixtureLoaded','1');}""")
    if tender_only:
        context.add_init_script("""window.Razorpay=function(options){
            this.open=()=>{window.__testWidgetOpened=(window.__testWidgetOpened||0)+1;options.modal.ondismiss();};
        };""")
        # Override only the isolated fixture session, never a real browser account.
        page.goto(URL+"/checkout")
        page.evaluate("""()=>{localStorage.setItem('pondfish_customer_user',JSON.stringify({id:'fixture',isDemo:false}));}""")
        page.reload()
        pay=page.get_by_role("button",name="Pay with Razorpay (test)")
        expect(pay).to_be_visible()
        pay.click()
        expect(page.get_by_role("button",name="Resume test payment")).to_be_visible()
        assert page.evaluate("window.__testWidgetOpened")==1
        page.reload()
        resume=page.get_by_role("button",name="Resume test payment")
        expect(resume).to_be_visible()
        resume.click()
        expect(page.get_by_text("No successful test payment was recorded.",exact=False)).to_be_visible()
        assert page.evaluate("window.__testWidgetOpened")==1
        assert payment_calls.count("start")==1
        synthetic_payment[0]="expired"
        page.get_by_role("button",name="Check test payment status").click()
        expect(resume).to_have_count(0)
        expect(page.get_by_text("The unpaid stock hold expired.",exact=False)).to_be_visible()
        expect(pay).to_be_visible()
        page.get_by_role("radio",name="Pay at pickup (cash)").check()
        place=page.get_by_role("button",name="Place order, pay at pickup")
        expect(place).to_be_visible()
        expect(page.get_by_text("Amount due at pickup",exact=True)).to_be_visible()
        expect(page.get_by_text("Payment fees",exact=True)).to_have_count(0)
        expect(page.get_by_role("button",name="Pay with Razorpay (test)")).to_have_count(0)
        place.click()
        expect(page.get_by_role("heading",name="Booking confirmed")).to_be_visible()
        expect(page.get_by_text("Cash due at pickup",exact=True)).to_be_visible()
        assert len(confirms)==1 and not errors and not bad_routes
        print(f"PASS {width}px: committed-hold resume and expiry UI, no second provider start, cash tender quote and unpaid receipt via synthetic API.",flush=True)
        return
    page.goto(URL + "/checkout")
    confirm = page.get_by_role("button",name="Confirm demo booking")
    expect(confirm).to_be_visible()
    expect(page.get_by_text("FREE · ₹0", exact=True)).to_have_count(2)
    day, slot = page.locator("#pickup-day"), page.locator("#pickup-slot")
    add = page.get_by_role("button",name="Add Extra fish",exact=True)
    remove = page.get_by_role("button",name="Remove Extra fish",exact=True)
    offers = page.get_by_role("region",name="Add another fish")
    expect(offers.get_by_role("listitem")).to_have_count(4)
    expect(offers.locator('del').first).to_have_text("₹100")
    expect(offers.get_by_label('Offer price ₹90',exact=True)).to_be_visible()
    progress=offers.get_by_role("region",name="Spend benefit")
    expect(progress.get_by_text("₹200 of ₹250 in eligible fish",exact=True)).to_be_visible()
    expect(progress.get_by_text("Add ₹50 more in eligible fish to unlock 2% off.",exact=True)).to_be_visible()
    expect(progress.get_by_role("progressbar")).to_have_attribute("value","200")
    image=offers.locator('li').first.locator('img')
    expect(image).to_have_attribute("src","/fixture/extra.svg")
    page.wait_for_function("() => document.querySelector('img[src=\"/fixture/extra.svg\"]')?.naturalWidth > 0")
    expect(offers.locator("li").nth(1).locator("img")).to_have_count(0)
    if "--checkout-progress-only" in sys.argv:
        add.click()
        expect(progress.get_by_text("Spend target reached",exact=True)).to_be_visible()
        expect(progress.get_by_text("Your ₹10 add-on discount saves as much or more, so it applies instead of the spend discount.",exact=True)).to_be_visible()
        expect(page.get_by_text("Extra fish discount",exact=True)).to_be_visible()
        remove.click()
        expect(progress.get_by_role("progressbar")).to_have_attribute("value","200")
        progress_case[0]="large-spend"
        page.reload()
        expect(progress.get_by_text("Applied to this order: ₹30 spend discount.",exact=True)).to_be_visible()
        expect(page.get_by_text("Extra fish discount",exact=True)).to_have_count(0)
        progress_case[0]="fee-only"
        page.reload()
        expect(progress.get_by_text("Applied to this order: free labour.",exact=True)).to_be_visible()
        progress_case[0]="legacy"
        page.reload()
        expect(confirm).to_be_visible()
        expect(progress).to_have_count(0)
        assert not errors and not bad_routes and not payment_calls and not confirms
        print(f"PASS {width}px: spend win, add-on win, fee-only, missing rule, configured gap, server eligible spend, winner-only outcome, loaded quote photo, missing-photo fallback and add/remove; no booking or payment.",flush=True)
        return
    badge = page.get_by_text("FREE · ₹0",exact=True).first
    assert badge.evaluate("(e)=>getComputedStyle(e).color")== "rgb(161, 25, 48)"
    assert offers.bounding_box()["y"] >= page.get_by_role("region",name="Order",exact=True).bounding_box()["y"]
    expect(day.locator("option")).to_have_count(8)
    day.select_option(index=2)
    expect(slot).to_be_disabled()
    assert calls[-1]["pickup"] is None
    if "--offers-only" in sys.argv:
        art = (ROOT/"scratch"/"checkout-ui-review").resolve()
        assert art.parent==(ROOT/"scratch").resolve()
        art.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=art/f"checkout-cards-{width}.png",full_page=True)
    page.get_by_role("button",name="Use standard pickup",exact=True).click()
    day.select_option(DAY)
    slot.select_option(TIME)
    expect(page.locator("p[role=alert]")).to_have_text("Slot is no longer available.")
    expect(confirm).to_have_count(0)
    page.get_by_role("button",name="Use standard pickup",exact=True).click()
    expect(confirm).to_be_visible()
    add.click()
    expect(page.get_by_text("Extra fish discount",exact=True)).to_be_visible()
    remove.click()
    expect(page.get_by_text("Extra fish discount",exact=True)).to_have_count(0)
    expect(confirm).to_be_visible()
    add.click()
    expect(page.get_by_text("Extra fish discount",exact=True)).to_be_visible()
    day.select_option(DAY)
    slot.select_option(TIME)
    expect(confirm).to_be_visible()
    assert calls[-1] == sales
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "horizontal overflow"
    if "--offers-only" in sys.argv:
        empty_offers[0]=True
        page.reload()
        expect(offers.get_by_text("No eligible add-on fish for this cart.",exact=True)).to_be_visible()
        assert not errors and not bad_routes and not confirms
        print(f"PASS {width}px: 4 real quote candidates, prices, free badges, add/remove, no-eligible state, seven dates, failed/confirmed time, unconfirmed day does not submit. No booking made.",flush=True)
        return
    confirm.click()
    expect(page.locator("p[role=alert]")).to_be_visible()
    page.reload()
    expect(confirm).to_be_visible()
    expect(day).to_have_value(DAY)
    expect(slot).to_have_value(TIME)
    expect(remove).to_be_visible()
    confirm.click()
    expect(page.get_by_role("heading",name="Demo booking placed")).to_be_visible()
    expect(page.get_by_text("Scheduled pickup",exact=True)).to_be_visible()
    expect(page.get_by_text("Extra fish discount",exact=True)).to_be_visible()
    assert len(confirms) == 2 and confirms[0] == confirms[1], "lost-response retry changed id"
    assert page.evaluate("localStorage.getItem('pondfish_web_cart')") is None
    page.goto(URL + "/worker/bookings")
    expect(page.get_by_text("Scheduled pickup:",exact=False).first).to_be_visible()
    page.goto(URL + "/worker/bookings/" + BOOK)
    expect(page.get_by_text("Scheduled pickup:",exact=False).first).to_be_visible()
    expect(page.get_by_text("Cutting:",exact=False).first).to_be_visible()
    page.goto(URL + "/admin/bookings")
    expect(page.get_by_text("Scheduled pickup:",exact=False).first).to_be_visible()
    page.locator("#btn-view-" + BOOK).click()
    expect(page.get_by_text("Cutting:",exact=False).first).to_be_visible()
    # A mocked pending test-payment status must not launch a payment widget.
    paid[0]=True
    page.evaluate("""arg=>{localStorage.setItem('pondfish_customer_user', JSON.stringify({id:'fixture',isDemo:false}));
        localStorage.setItem('pondfish_web_cart',JSON.stringify([{fishId:arg, name:'Base fish',weightKg:1,unitPrice:200}]))}""",BASE)
    page.goto(URL + "/checkout")
    pay = page.get_by_role("button",name="Pay with Razorpay (test)")
    expect(pay).to_be_visible()
    add.click()
    expect(pay).to_be_visible()
    day.select_option(DAY)
    slot.select_option(TIME)
    expect(pay).to_be_visible()
    expect(page.get_by_text("Spend benefit", exact=True)).to_be_visible()
    expect(page.get_by_text("Extra fish discount", exact=True)).to_have_count(0)
    pay.click()
    expect(page.get_by_text("An earlier test order is still open.", exact=False)).to_be_visible()
    assert payment_calls == ["start","check"]
    assert not errors and not bad_routes, (errors,bad_routes)
    print(f"PASS {width}px: checkout default/opt-in/removal, unavailable slot/recovery, quote and booking contract, "
          "lost-response retry, receipt, worker/admin pickup, spend benefit and test-payment resume (no gateway).", flush=True)


def main():
    if socket.socket().connect_ex(("127.0.0.1",PORT)) == 0:
        raise RuntimeError("Fixture port already in use; nothing was started.")
    folder = Path(tempfile.mkdtemp(prefix="pondfish-web-sales-only-")).resolve()
    deps = folder / "node_modules"
    proc = None
    log = None
    try:
        for rel in ["app/(public)/checkout", "app/(public)/account/OrderReview.jsx", "app/(public)/components/CustomerAuthModal.jsx",
                    "app/(public)/components/CustomerAuthModal.module.css","app/(public)/components/Icons.jsx",
                    "app/(public)/lib/customer-session.js","app/(public)/lib/store-location.js",
                    "app/(worker)/worker/bookings/page.jsx","app/(worker)/worker/bookings/[id]/page.jsx",
                    "app/(admin)/admin/bookings/page.jsx","components/ui","lib/admin-operations.js","jsconfig.json"]:
            copy_source(folder, rel)
        (folder/"package.json").write_text('{"name":"offline-sales-ui-test","private":true}',encoding="utf8")
        # Use the storefront styles, but never request external Google Fonts in the offline preview.
        css="\n".join(line for rel in ["app/globals.css","app/(public)/public.css"] for line in
                     (ROOT/rel).read_text(encoding="utf8").splitlines() if not line.strip().startswith("@import"))
        (folder/"app/review.css").write_text(css+'\n:root{--font-jakarta:"Segoe UI"}',encoding="utf8")
        (folder/"app/layout.jsx").write_text('import "./review.css"; export default function Layout({children}) {return <html><body className="pf-public-page">{children}</body></html>}',encoding="utf8")
        if os.name == 'nt':
            from _winapi import CreateJunction
            CreateJunction(str(ROOT/"node_modules"), str(deps))
        else:
            deps.symlink_to(ROOT/"node_modules",target_is_directory=True)
        env = {k:v for k,v in os.environ.items() if k.upper() in {"PATH","SYSTEMROOT","WINDIR","TEMP","TMP","PATHEXT","COMSPEC","LOCALAPPDATA","APPDATA","USERPROFILE","HOME"}}
        env.update(NEXT_TELEMETRY_DISABLED="1", NODE_ENV="development")
        log = (folder/"server.log").open("wb")
        proc = subprocess.Popen([shutil.which("node"),str(deps/"next/dist/bin/next"),"dev","-H","127.0.0.1","-p",str(PORT)],
            cwd=folder,env=env,stdout=log,stderr=log,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        for i in range(100):
            if proc.poll() is not None: raise RuntimeError((folder/"server.log").read_text(errors="replace")[-2500:])
            try:
                with urlopen(URL+"/checkout",timeout=10) as res:
                    if res.status == 200: break
            except Exception: time.sleep(.25)
        else: raise RuntimeError((folder/"server.log").read_text(errors="replace")[-2500:])
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
                args=["--disable-background-networking","--disable-component-update","--no-first-run"])
            for width in ([1280] if "--checkout-progress-only" in sys.argv else [390] if "--payment-tender-only" in sys.argv else [1280,390]):
                context=browser.new_context(viewport={"width":width,"height":820}, service_workers="block")
                run_fixture(context.new_page(),context,width)
                context.close()
            browser.close()
    finally:
        if proc and proc.poll() is None:
            if os.name == "nt":
                subprocess.run(["taskkill","/T","/F","/PID",str(proc.pid)],capture_output=True,check=False)
            else: proc.terminate()
            proc.wait(timeout=15)
        if log: log.close()
        assert folder.parent == Path(tempfile.gettempdir()).resolve() and folder.name.startswith("pondfish-web-sales-only-")
        if deps.exists():
            assert deps.resolve() == (ROOT/"node_modules").resolve()
            os.rmdir(deps) if os.name == "nt" else deps.unlink()
        shutil.rmtree(folder)

if __name__ == "__main__":
    main()
