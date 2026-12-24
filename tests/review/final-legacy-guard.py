"""Reproduce the 26 website/engine historical files in a guarded source-only copy.

No .env, private uploads, normal localhost service, actual database, external
provider, mobile app runtime, deployment or load testing. A single pure QR
matrix source file is copied to satisfy the existing receipt-token roundtrip.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

ROOT=Path(__file__).resolve().parents[2]
FILES=[
  'tests/engines/geofence.test.js','tests/engines/qr-verification.test.js',
  'tests/integration/admin-route-authorization.test.js','tests/integration/post-ui-integration-audit.test.js',
  *('tests/unit/'+n+'.test.js' for n in [
    'admin-auth-lifecycle','admin-dashboard-dates','admin-login-regression','admin-request-origin',
    'booking-qr-roundtrip','booking-transaction-failure-injection','checkout-intent','checkout-spend-progress',
    'counter-receipt','customer-booking-store-validation','customer-shopping-controls','ocr-mutation-boundary',
    'payment-integrity','production-resilience','realtime-security','staff-login-hardening','subdomain-routing',
    'web-razorpay-test','webhook-recovery','website-sales-admin-api','website-sales-controls',
    'worker-store-assignment-and-booking-attribution'])
]
assert len(FILES)==26

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only',nargs='+',choices=FILES,default=None,help='Optional narrow fixture rerun')
    args=parser.parse_args()
    files=args.only or FILES
    parent=Path(tempfile.gettempdir()).resolve()
    fixture=Path(tempfile.mkdtemp(prefix='pf-final-legacy-copy-')).resolve()
    evidence=Path(tempfile.mkdtemp(prefix='pf-final-legacy-evidence-')).resolve()
    deps=fixture/'node_modules'
    def copy(rel):
        src,dst=ROOT/rel,fixture/rel
        dst.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(src,dst)
    try:
        for d in ['app','lib','components']:
            shutil.copytree(ROOT/d,fixture/d,ignore=shutil.ignore_patterns('.env*','*.log','uploads'))
        for f in ['package.json','jsconfig.json','middleware.js','server.js','next.config.js','customer-app/src/utils/qr-matrix.js',
                  'tests/review/final-legacy-network.cjs',*files]:
            copy(f)
        assert not list(fixture.rglob('.env*'))
        if os.name=='nt':
            from _winapi import CreateJunction
            CreateJunction(str(ROOT/'node_modules'),str(deps))
        else:deps.symlink_to(ROOT/'node_modules',target_is_directory=True)
        env={k:v for k,v in os.environ.items() if k.upper() in {'PATH','SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','USERPROFILE',
            'APPDATA','LOCALAPPDATA','TEMP','TMP','PATHEXT','HOME','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE'}}
        env.update(NODE_ENV='test',NEXT_TELEMETRY_DISABLED='1',DATABASE_URL='postgresql://fixture:fixture@127.0.0.1:1/no_db',
                   JWT_SECRET='isolated-legacy-jwt-secret-fixture-only-2026',SESSION_SECRET='isolated-legacy-session-fixture-only-2026')
        log=evidence/'legacy.tap'
        cmd=[shutil.which('node'),'--require',str(fixture/'tests/review/final-legacy-network.cjs'),
             '--test','--test-concurrency=1','--test-timeout=45000','--test-reporter=tap',*files]
        with log.open('wb') as out:
            p=subprocess.Popen(cmd,cwd=fixture,env=env,stdout=out,stderr=subprocess.STDOUT,
                creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            try: rc=p.wait(timeout=300)
            except subprocess.TimeoutExpired:
                if os.name=='nt':
                    subprocess.run(['taskkill','/T','/F','/PID',str(p.pid)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                else:p.kill()
                p.wait(timeout=20)
                raise RuntimeError('Guarded suite exceeded 300 seconds; its process was stopped.')
        text=log.read_text(encoding='utf8',errors='replace')
        totals={k:int(v) for k,v in re.findall(r'^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$',text,re.M)}
        net_denials=sum(int(n) for n in re.findall(r'QA_NETWORK_FENCE_DENIED=(\d+)',text))
        result={'atUtc':datetime.now(timezone.utc).isoformat(),'files':files,'exitCode':rc,'totals':totals,
                'networkDenials':net_denials,'tapSha256':hashlib.sha256(log.read_bytes()).hexdigest(),
                'realEnvRead':False,'realDatabase':False,'mobileRuntime':False,'normalLocalhost':False}
        (evidence/'summary.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
        print(json.dumps({'evidence':str(evidence),**result},separators=(',',':')),flush=True)
        if rc or net_denials:
            # Only test names/error categories are displayed; full synthetic TAP is retained privately.
            for line in text.splitlines():
                if line.lstrip().startswith(('not ok','error:','failureType:','code:')) or 'QA_NETWORK_FENCE_DENIED=' in line:
                    print(line[:250],flush=True)
            raise SystemExit(rc or 1)
    finally:
        assert fixture.parent==parent and fixture.resolve()==fixture and fixture.name.startswith('pf-final-legacy-copy-')
        if deps.exists():
            assert deps.resolve()==(ROOT/'node_modules').resolve()
            os.rmdir(deps) if os.name=='nt' else deps.unlink()
        shutil.rmtree(fixture)

if __name__=='__main__':main()
