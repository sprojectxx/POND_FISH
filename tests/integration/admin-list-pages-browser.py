"""Read-only page-load checks for the isolated PondFish website, never normal localhost.

Starts no server. Provide a running approved fixture on the reserved review port.
Browser timings are elapsed from document navigation to the primary response; they
are NOT render/LCP, production hosting or operational database measurements.
"""
import importlib.util
import json
import os
import re
from pathlib import Path
from time import perf_counter
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
PORT = int(os.environ.get('PONDFISH_PAGE_CHECK_PORT', '3351'))
if PORT not in (3351, 3361, 3362, 3363, 3364):
    raise SystemExit('Only reserved isolated loopback review ports are allowed')
URL = f'http://127.0.0.1:{PORT}'
ADMIN = '/api/v1/admin/'
PAGES = [
    ('bookings','bookings'), ('transactions','transactions'), ('fish','fish'), ('journeys','gps/journeys'),
    ('subscriptions','subscriptions/customers'), ('customers','customers'), ('workers','workers'),
    ('sales-controls','sales-controls'), ('settings','settings'), ('notifications','notifications/broadcasts'),
    ('discounts','discounts'), ('reports','reports'),
]

def run():
    spec = importlib.util.spec_from_file_location('fixture', ROOT/'tests/review/actual-smoke.py')
    fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
    fixture.URL = URL
    fixture.preflight()  # refuse to log in without exact synthetic catalog IDs and names
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge' if os.name=='nt' else None, headless=True,
            args=['--no-first-run','--disable-background-networking','--disable-component-update',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'])
        ctx = browser.new_context(service_workers='block',viewport={'width':1280,'height':840})
        ctx.route(re.compile(r'^https?://(?!127\.0\.0\.1:'+str(PORT)+r'(?:/|$))'),lambda route: route.abort())
        pg = ctx.new_page()
        pg.set_default_timeout(12000)
        def endpoint(ep): return lambda r: urlsplit(r.url).path==ADMIN+ep
        seen=[]; errors=[]
        pg.on('request', lambda r: seen.append(urlsplit(r.url).path))
        pg.on('pageerror',lambda e: errors.append(type(e).__name__))
        try:
            pg.goto(URL+'/admin/login?redirect=%2Fadmin')
            pg.locator('#admin-email').fill('review@pondfish.invalid')
            pg.locator('#admin-password').fill('LocalReview!4286')
            with pg.expect_response(endpoint('dashboard'),timeout=60000) as login:
                pg.locator('#admin-signin-button').click()
            assert login.value.status==200
            before=len(errors)
            failures=[]
            only=os.environ.get('PONDFISH_PAGE_CHECK_ONLY')
            if only and only not in {name for name,_ in PAGES}: raise ValueError('Unknown review page')
            for name,ep in PAGES:
                if only and name!=only: continue
                record={'page':name,'runs':[]}
                for rep in range(2):
                    seen.clear()
                    try:
                        start=perf_counter()
                        with pg.expect_response(endpoint(ep),timeout=20000) as result:
                            pg.goto(URL+'/admin/'+name, wait_until='domcontentloaded')
                        resp=result.value
                        resp.finished()
                        elapsed=round((perf_counter()-start)*1000)
                        ok=resp.status==200 and resp.json().get('success') is True
                        if not ok: failures.append((name,'primary HTTP '+str(resp.status)))
                        record['runs'].append({'status':resp.status,'nav_to_primary_complete_ms':elapsed,
                           'primary_request_ms':round(resp.request.timing['responseEnd'])})
                        # Both initial requests used to launch the option fetch; listen until
                        # after the primary request and React's applied state to test its absence.
                        pg.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
                        lazy={'subscriptions':'subscriptions/plans','notifications':'subscriptions/plans','discounts':'fish'}.get(name)
                        if lazy and ADMIN+lazy in seen: failures.append((name,'unexpected eager lookup '+lazy))
                    except Exception as exc:
                        failures.append((name,'load '+type(exc).__name__));break
                print(json.dumps(record),flush=True)
                try:
                    lazy={'subscriptions':'subscriptions/plans','notifications':'subscriptions/plans','discounts':'fish'}.get(name)
                    if not lazy: continue
                    target=URL+ADMIN+lazy
                    # Inject a single, labeled option-lookup failure; retry must reach the real fixture API.
                    pg.route(target,lambda route: route.fulfill(status=200,json={'success':False}),times=1)
                    if name=='discounts':
                        pg.locator('#btn-create-discount').click()
                        draft=pg.get_by_placeholder('e.g. MONSOON15, FIRSTCATCH')
                        draft.fill('FIXTUREDRAFT')
                        expect(pg.locator('#select-discount-fish')).to_be_disabled()
                    elif name=='subscriptions':
                        pg.locator('[id^="btn-row-add-plan-"]').first.click()
                        draft=None
                    else:
                        pg.locator('#btn-compose-notification').click()
                        assert ADMIN+'subscriptions/plans' not in seen
                        draft=pg.locator('#input-notif-title')
                        draft.fill('FIXTUREDRAFT')
                        pg.get_by_role('button',name='Specific Plan',exact=True).click()
                    alert=pg.get_by_role('alert').filter(has_text='Could not load')
                    expect(alert).to_be_visible()
                    with pg.expect_response(endpoint(lazy)) as opts:
                        alert.get_by_role('button',name='Retry',exact=True).click()
                    opt=opts.value.json()
                    assert opts.value.status==200 and opt['success']
                    expect(alert).to_have_count(0)
                    if draft: expect(draft).to_have_value('FIXTUREDRAFT')
                    if name=='discounts':
                        expect(pg.locator('#select-discount-fish')).to_be_enabled()
                        pg.locator('#select-discount-fish').click()
                        expect(pg.locator('#select-discount-fish').locator('..').get_by_role('button',name='Review Rohu',exact=True)).to_be_visible()
                    elif name=='subscriptions':
                        active=[p for p in opt['plans'] if p['active']]
                        if active: expect(pg.locator('#select-purchase-plan')).to_contain_text(active[0]['title'])
                        else: expect(pg.get_by_text('No active subscription plans available.')).to_be_visible()
                    elif opt['plans']:
                        pg.locator('#select-notif-plan').click()
                        expect(pg.get_by_role('button',name=opt['plans'][0]['title'],exact=True)).to_be_visible()
                    else: expect(pg.get_by_text('No subscription plans available.')).to_be_visible()
                    print('PASS deferred '+name+' options, simulated failure and real retry',flush=True)
                except Exception as exc:
                    failures.append((name,'options '+type(exc).__name__+' '+' '.join(str(exc).splitlines())[:650]))
            # Simulate a pre-existing fish-specific campaign without mutating the DB.
            # Its populated ID must survive an error and retry; never create/update a campaign.
            try:
                sample={'id':'70000000-0000-4000-8000-000000000001','discount_code':'FIXTUREEDIT',
                    'fish_id':'10000000-0000-4000-8000-000000000001','fish_name':'Review Rohu',
                    'discount_percent':10,'active':True}
                pg.route(URL+ADMIN+'discounts',lambda r:r.fulfill(json={'success':True,'discounts':[sample]}),times=1)
                pg.goto(URL+'/admin/discounts')
                pg.route(URL+ADMIN+'fish',lambda r:r.fulfill(status=503,json={'success':False}),times=1)
                pg.get_by_role('button',name='Edit',exact=True).click()
                alert=pg.get_by_role('alert').filter(has_text='Could not load')
                expect(alert).to_be_visible()
                expect(pg.locator('#select-discount-fish')).to_contain_text('Review Rohu')
                expect(pg.get_by_role('button',name='Update Campaign')).to_be_disabled()
                with pg.expect_response(endpoint('fish')) as opts:
                    alert.get_by_role('button',name='Retry').click()
                assert opts.value.status==200 and opts.value.json()['success']
                expect(pg.locator('#select-discount-fish')).to_contain_text('Review Rohu')
                expect(pg.get_by_role('button',name='Update Campaign')).to_be_enabled()
                print('PASS simulated existing campaign preserves fish and draft across failed lookup without saving',flush=True)
            except Exception as exc:
                failures.append(('discount edit','recovery '+type(exc).__name__+' '+' '.join(str(exc).splitlines())[:650]))
            assert not errors[before:], 'page errors: '+str(errors[before:])
            assert not failures, str(failures)
        finally: ctx.close();browser.close()

if __name__=='__main__': run()
