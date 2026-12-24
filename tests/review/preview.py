"""Loopback-only synthetic review. Production adapters and data never enter the preview."""
from pathlib import Path
import argparse
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
PORT=3349
URL="http://127.0.0.1:3349"
ALLOWED=[
    "app/(public)/checkout/page.jsx","app/(public)/checkout/CheckoutReceipt.jsx","app/(public)/checkout/FishThumbnail.jsx",
    "app/(public)/checkout/CheckoutOffers.jsx","app/(public)/checkout/SalesChoices.jsx","app/(public)/checkout/SalesPriceRows.jsx","app/(public)/checkout/checkout.module.css",
    "app/(public)/checkout/razorpay-test-client.js","app/(public)/account/OrderReview.jsx","app/(public)/components/CustomerAuthModal.jsx",
    "app/(public)/components/CustomerAuthModal.module.css","app/(public)/components/Icons.jsx","app/(public)/lib/customer-session.js",
    "app/(public)/lib/store-location.js","app/(admin)/admin/sales-controls/page.jsx","app/(admin)/admin/sales-controls/sales.module.css",
    "components/ui/PickupSummary.jsx","lib/engines/checkout-spend-progress.js","lib/engines/sales-controls-rules.js","lib/engines/sales-controls.js","jsconfig.json"
]
CSP="default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:3349; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"
LAYOUT="""import './review.css';
import SampleAccountCart from '@/sample-account-cart';
export const metadata={title:'PondFish | Synthetic local review'};
export default function ReviewLayout({children}){return <html lang="en"><body style={{margin:0,fontFamily:'system-ui,sans-serif'}}>
<header style={{padding:'10px 20px',background:'#163850',color:'#fff',fontSize:14}}>
<strong>LOCAL SAMPLE</strong> · Mock API, no real orders or payment. <a style={{color:'#fff',marginLeft:10}} href="/">Preview home</a> <a style={{color:'#fff',marginLeft:10}} href="/admin/sales-controls">Sales Controls</a>
{process.env.POND_REVIEW_PORT==='3350' && <><a style={{color:'#fff',marginLeft:10}} href="/start-sample?open=bookings">Order history</a><a style={{color:'#fff',marginLeft:10}} href="/start-sample?open=profile">Stock alerts</a><SampleAccountCart /></>}
</header>{children}</body></html>}
"""


def copy_to(src,dst):
    dst.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(src,dst)


def smoke():
    from playwright.sync_api import sync_playwright,expect
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True,
            args=["--disable-background-networking","--disable-component-update","--no-first-run"])
        ctx=browser.new_context(service_workers="block")
        unexpected=[]
        def local(route):
            if route.request.url.startswith(URL+"/"):return route.continue_()
            unexpected.append(route.request.url);return route.abort()
        ctx.route("**/*",local)   # allow actual synthetic route responses; no response intercepts
        p=ctx.new_page()
        p.goto(URL)
        p.get_by_role("link",name="Open Sales Controls").click()
        p.get_by_label("Discount on the added fish (%)",exact=True).fill("15")
        p.get_by_label("Reason for change").fill("Local sample review")
        p.get_by_role("button",name="Save controls").click()
        expect(p.get_by_text("Changes saved for new website checkouts.")).to_be_visible()
        p.get_by_role("link",name="Preview home").click()
        p.get_by_role("link",name="Open checkout with sample basket").click()
        try:p.get_by_role("button",name="Add Catla (sample)",exact=True).click(timeout=12000)
        except Exception as err:raise RuntimeError(p.locator("body").inner_text()[:1600]) from err
        expect(p.get_by_text("Extra fish discount",exact=True)).to_be_visible()
        expect(p.get_by_text("−₹33.00",exact=True)).to_be_visible()
        assert not unexpected, "Unexpected external request"
        print("PASS: saved 15% in Sales Controls, saw INR 33 off the INR 220 sample Catla in checkout. No external page requests.",flush=True)
        browser.close()


def main():
    global PORT,URL
    arg=argparse.ArgumentParser(description=__doc__)
    arg.add_argument("--smoke",action="store_true",help="Run one isolated browser check, then stop")
    arg.add_argument("--stop",action="store_true",help="Ask only the current local review launcher to stop")
    arg.add_argument("--port",type=int,choices=(3349,3350),default=3349,help="3349 original quick review; 3350 extended review")
    opts=arg.parse_args()
    PORT=opts.port
    URL=f"http://127.0.0.1:{PORT}"
    if opts.stop:
        base=Path(tempfile.gettempdir()).resolve()
        for f in base.glob("pondfish-review-only-*"):
            if f.resolve()!=f or f.parent!=base or not (f/f"ready-{PORT}").is_file():continue
            (f/f"stop-{PORT}").touch(exist_ok=True)
            print("Stop requested for the local sample preview.")
            return
        print("No running review launcher was found in this user's temporary directory.")
        return
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1",PORT))==0:raise SystemExit(f"Port {PORT} is already in use. No process was started.")
    folder=Path(tempfile.mkdtemp(prefix="pondfish-review-only-")).resolve()
    deps=folder/"node_modules"
    proc=log=None
    try:
        account_files=json.loads((HERE/"account-files.json").read_text(encoding="utf8"))
        account_map=json.loads((HERE/"account-map.json").read_text(encoding="utf8"))
        for rel, dest in {**{f:f for f in ALLOWED+account_files},**account_map}.items():
            src=(ROOT/rel).resolve(); dst=(folder/dest).resolve()
            if not src.is_relative_to(ROOT) or not dst.is_relative_to(folder) or src.suffix not in {".jsx",".css",".js",".json"} or any(part.startswith(".") for part in Path(rel).parts):
                raise ValueError("Unexpected fixture manifest path")
            copy_to(src,dst)
        # capacityFor is pure; never load a database-backed audit adapter.
        (folder/"lib/engines/audit.js").write_text("exports.recordAuditLog=()=>{throw Error('Real audit writes are forbidden in a sample')}", encoding="utf8")
        copy_to(HERE/"home.jsx",folder/"app/page.jsx")
        copy_to(HERE/"start-sample.js",folder/"app/start-sample/route.js")
        copy_to(HERE/"fixture-api.js",folder/"app/api/v1/[...fixture]/route.js")
        copy_to(HERE/"loopback-only.cjs",folder/"loopback-only.cjs")
        css=(ROOT/"app/(public)/public.css").read_text(encoding="utf8")
        (folder/"app/review.css").write_text("\n".join(line for line in css.splitlines() if not line.startswith("@import")),encoding="utf8")
        (folder/"app/layout.jsx").write_text(LAYOUT,encoding="utf8")
        (folder/"package.json").write_text('{"name":"pond-local-sample","private":true}')
        conf="module.exports={async headers(){return [{source:'/:path*',headers:"+json.dumps([
            {"key":"Content-Security-Policy","value":CSP.replace("3349",str(PORT))},{"key":"X-Frame-Options","value":"DENY"},
            {"key":"Cache-Control","value":"private, no-store"}])+ "}]}};"
        (folder/"next.config.js").write_text(conf,encoding="utf8")
        if os.name=='nt':
            from _winapi import CreateJunction
            CreateJunction(str(ROOT/"node_modules"),str(deps))
        else:deps.symlink_to(ROOT/"node_modules",target_is_directory=True)
        env={k:v for k,v in os.environ.items() if k.upper() in {"PATH","SYSTEMROOT","WINDIR","TEMP","TMP","PATHEXT","COMSPEC","LOCALAPPDATA","APPDATA","USERPROFILE","HOME"}}
        env.update(NODE_ENV="development",NEXT_TELEMETRY_DISABLED="1",POND_SYNTHETIC_REVIEW="1",POND_REVIEW_PORT=str(PORT),NODE_OPTIONS='--require "'+(folder/"loopback-only.cjs").as_posix()+'"')
        log=(folder/"server.log").open("wb")
        proc=subprocess.Popen([shutil.which("node"),str(deps/"next/dist/bin/next"),"dev","-H","127.0.0.1","-p",str(PORT)],
            cwd=folder,env=env,stdout=log,stderr=log,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        for _ in range(65):
            if proc.poll() is not None:raise RuntimeError((folder/"server.log").read_text(errors="replace")[-1700:])
            try:
                with urlopen(URL+"/",timeout=8) as r:
                    if r.status==200:break
            except Exception:time.sleep(.25)
        else:raise RuntimeError((folder/"server.log").read_text(errors="replace")[-1700:])
        print("Synthetic local preview:",URL+"/","| Ctrl+C to stop.",flush=True)
        if opts.smoke:
            try:
                if PORT==3350:
                    from extended_smoke import check
                    check(URL)
                else:smoke()
            except Exception:
                print((folder/"server.log").read_text(errors="replace")[-1800:],flush=True)
                raise
        else:
            (folder/f"ready-{PORT}").write_text(str(os.getpid()))
            while proc.poll() is None and not (folder/f"stop-{PORT}").exists():time.sleep(.5)
    except KeyboardInterrupt:
        print("Stopping sample preview.",flush=True)
    finally:
        if proc and proc.poll() is None:
            if os.name=="nt":subprocess.run(["taskkill","/T","/F","/PID",str(proc.pid)],capture_output=True)
            else:proc.terminate()
            proc.wait(timeout=15)
        if log:log.close()
        assert folder.parent==Path(tempfile.gettempdir()).resolve() and folder.name.startswith("pondfish-review-only-")
        if deps.exists():
            assert deps.resolve()==(ROOT/"node_modules").resolve()
            os.rmdir(deps) if os.name=="nt" else deps.unlink()
        shutil.rmtree(folder)

if __name__=="__main__":main()
