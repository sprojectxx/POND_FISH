"""Windows: run only the real local website against a new, private synthetic PostgreSQL cluster.
No existing server is stopped by this launcher, and no original environment files are read.
--serve stages :3351. --promote requires an empty :3000 after approved manual cutover.
"""
from pathlib import Path
import argparse,json,os,shutil,socket,subprocess,tempfile,time,secrets,re,sys
from urllib.request import build_opener,ProxyHandler
ROOT=Path(__file__).resolve().parents[2]
TEMP=Path(tempfile.gettempdir()).resolve()
POINTER=TEMP/'pond-actual-stage-active-v1.json'
PG=Path('C:/Program Files/PostgreSQL/17/bin')
WEBPORTS=(3351,3000)
ENV={k:v for k,v in os.environ.items() if k.upper() in {'PATH','SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','PATHEXT','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE'}}
HTTP=build_opener(ProxyHandler({}))
def valid(path):
    return path.is_absolute() and path.parent==TEMP and path.resolve()==path and path.name.startswith('pf-actual-local-')
def json_write(p,x):
    tmp=p.with_suffix('.new');tmp.write_text(json.dumps(x),encoding='utf8');os.replace(tmp,p)
def read_state():
    root=Path(json.loads(POINTER.read_text(encoding='utf8'))['root'])
    if not valid(root):raise RuntimeError('Invalid staging workspace')
    return root,json.loads((root/'state.json').read_text(encoding='utf8'))
def busy(port):
    with socket.socket() as s:
        s.settimeout(.7);return s.connect_ex(('127.0.0.1',port))==0
def pick():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0));return s.getsockname()[1]
def runpg(name,args,env,log,**kw):
    with log.open('ab') as out:
        r=subprocess.run([str(PG/(name+'.exe')),*map(str,args)],stdout=out,stderr=out,env=env,creationflags=subprocess.CREATE_NO_WINDOW,timeout=100,**kw)
    if r.returncode:
        tail=log.read_text(encoding='utf8',errors='replace').splitlines()[-7:]
        raise RuntimeError(name+' failed: '+' '.join(re.sub(r'\b(md5\S+|SCRAM-SHA-256\$\S+|postgresql://\S+)','<redacted>',line)[:210] for line in tail))
def safe_source(proj):
    proj.mkdir()
    for n in ['app','components','lib']:
        shutil.copytree(ROOT/n,proj/n,ignore=shutil.ignore_patterns('.env*','*.log'))
    for n in ['package.json','package-lock.json','jsconfig.json','middleware.js','server.js']:
        shutil.copyfile(ROOT/n,proj/n)
    (proj/'public/images').mkdir(parents=True)
    for name in ['public/logo.png','public/images/logo.png']:shutil.copyfile(ROOT/name,proj/name)
    # Source is faithful for auth, pricing, inventory, API and database code. Asset substitutions stay in this disposable copy.
    for n in ['app/globals.css','app/(public)/public.css']:
        f=proj/n;f.write_text('\n'.join(x for x in f.read_text(encoding='utf8').splitlines() if not ('@import' in x and 'fonts.googleapis.com' in x)),encoding='utf8')
    f=proj/'app/layout.jsx';t=f.read_text(encoding='utf8')
    t=re.sub(r"import \{ Plus_Jakarta_Sans \} from 'next/font/google';","import localFont from 'next/font/local';",t)
    t=re.sub(r"const jakarta = Plus_Jakarta_Sans\(\{.*?\}\);","const jakarta = localFont({src:'./review-jakarta.woff2',variable:'--font-jakarta',display:'swap'});",t,count=1,flags=re.S)
    t='\n'.join(l for l in t.splitlines() if 'pondfish-cdn.' not in l)
    f.write_text(t,encoding='utf8');shutil.copyfile(next((ROOT/'.next/static/media').glob('*-s.p.woff2')),proj/'app/review-jakarta.woff2')
    f=proj/'app/(public)/components/Hero.jsx';f.write_text(re.sub(r'https://pondfish-cdn\.sprojectxx\.workers\.dev/fish-assets/banner(_phone)?\.png','/logo.png',f.read_text(encoding='utf8')),encoding='utf8')
    f=proj/'server.js';t=f.read_text(encoding='utf8');assert t.count('server.listen(port, (err)')==1
    t=t.replace('server.listen(port, (err)',"server.listen(port, '127.0.0.1', (err)")
    t=t.replace('    handle(req, res);',"""    const allowed=new Set(['127.0.0.1:'+port,'localhost:'+port]);
    if(!allowed.has(req.headers.host)){res.writeHead(403);return res.end();}
    if(req.headers.origin && !['http://127.0.0.1:'+port,'http://localhost:'+port].includes(req.headers.origin)){res.writeHead(403);return res.end();}
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://127.0.0.1:"+port+" ws://localhost:"+port+"; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-DNS-Prefetch-Control','off');
    handle(req, res);""")
    f.write_text(t,encoding='utf8')
    cfg=(ROOT/'next.config.js').read_text(encoding='utf8');(proj/'next.base.cjs').write_text(cfg,encoding='utf8')
    (proj/'next.config.js').write_text("const orig=require('./next.base.cjs');module.exports=async(phase,ctx)=>{const c=await orig(phase,ctx);return {...c,distDir:'.next-review-'+process.env.PORT,images:{...c.images,remotePatterns:[],domains:[]}};};",encoding='utf8')
    shutil.copyfile(ROOT/'tests/review/loopback-only.cjs',proj/'loopback-only.cjs')
    from _winapi import CreateJunction
    CreateJunction(str(ROOT/'node_modules'),str(proj/'node_modules'))
def serve():
    if busy(3351):raise RuntimeError('Staging port 3351 is already in use. Nothing stopped.')
    if POINTER.exists():
        old,st=read_state()
        if st.get('phase') not in ['stopped','failed']:raise RuntimeError('An isolated staging launcher already exists: see --status')
    root=Path(tempfile.mkdtemp(prefix='pf-actual-local-')).resolve();assert valid(root)
    proj=root/'website';pgdata=root/'pg';pglog=root/'cluster-tools.log';port=pick();master=secrets.token_hex(24);appkey=secrets.token_hex(24)
    st={'phase':'preparing','dbPort':port,'launcherPid':os.getpid(),'web':{},'migrations':[]}
    def save():json_write(root/'state.json',st)
    save();json_write(POINTER,{'root':str(root)})
    pgenv=dict(ENV,PGHOST='127.0.0.1',PGPORT=str(port),PGUSER='pf_review_bootstrap',PGPASSWORD=master,PGDATABASE='postgres',PGCONNECT_TIMEOUT='4')
    children={};started=False
    def launch(webport):
        if webport not in WEBPORTS or busy(webport):raise RuntimeError('Requested web port unavailable; no owner was stopped.')
        env=dict(webenv,PORT=str(webport));log=(root/('web-'+str(webport)+'.log')).open('ab')
        proc=subprocess.Popen([shutil.which('node'),str(proj/'server.js')],cwd=proj,env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW)
        log.close();children[webport]=proc;st['web'][str(webport)]=proc.pid;save()
        for _ in range(130):
            if proc.poll() is not None:raise RuntimeError('New website exited; consult staging log')
            try:
                with HTTP.open('http://127.0.0.1:'+str(webport)+'/admin/login',timeout=10) as r:
                    if r.status==200:return
            except Exception:time.sleep(.35)
        raise RuntimeError('New website did not become ready')
    def stop_child(webport):
        proc=children.pop(webport,None)
        if proc is not None and proc.poll() is None:
            subprocess.run(['taskkill','/T','/F','/PID',str(proc.pid)],env=ENV,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
            proc.wait(timeout=15)
        st['web'].pop(str(webport),None)
    try:
        safe_source(proj)
        pw=root/'ephemeral-init-password';pw.write_text(master+'\n',encoding='ascii')
        try:runpg('initdb',['-D',pgdata,'-U','pf_review_bootstrap','--encoding=UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+str(pw)],ENV,pglog)
        finally:pw.unlink(missing_ok=True)
        started=True;runpg('pg_ctl',['-D',pgdata,'-l',root/'pg.log','-o','-h 127.0.0.1 -p '+str(port),'-w','start'],ENV,pglog)
        identity=subprocess.check_output([str(PG/'psql.exe'),'-XAtq','-c',"select current_user||'|'||inet_server_port()||'|'||current_setting('data_directory')"],env=pgenv,creationflags=subprocess.CREATE_NO_WINDOW,timeout=9).decode().strip().split('|')
        if identity[:2]!=['pf_review_bootstrap',str(port)] or Path(identity[2]).resolve()!=pgdata.resolve():raise RuntimeError('Disposable database identity could not be verified')
        def sql(script,env=pgenv):runpg('psql',['-Xq','-v','ON_ERROR_STOP=1'],env,pglog,input=script.encode('utf8'))
        sql("CREATE ROLE pf_review_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '"+appkey+"'; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE DATABASE pf_review OWNER pf_review_app;")
        # Run all application schema/migrations as a restricted private schema owner; not the cluster superuser.
        dbEnv=dict(pgenv,PGUSER='pf_review_app',PGPASSWORD=appkey,PGDATABASE='pf_review')
        schema=[ROOT/'tests/fixtures/counter.sql',ROOT/'tests/review/actual-fixture.sql',*sorted((ROOT/'Documentation/database/migrations').glob('*.sql')),ROOT/'tests/review/actual-seed.sql']
        # Defensive fixture deploy: only existing local scripts; no psql includes or network calls.
        for f in schema:
            sql("SET pondfish.fixture='local-review';\n"+f.read_text(encoding='utf-8-sig'),dbEnv)
            st['migrations'].append(f.name);save()
        st['phase']='database-ready';save()
        webenv=dict(ENV,NODE_ENV='development',NEXT_TELEMETRY_DISABLED='1',DATABASE_URL='postgresql://pf_review_app:'+appkey+'@127.0.0.1:'+str(port)+'/pf_review',
                    JWT_SECRET=secrets.token_hex(40),SESSION_SECRET=secrets.token_hex(40),DB_POOL_MAX='8',
                    DEMO_LOGIN_MOBILE='9000000001',DEMO_LOGIN_OTP='246810',WHATSAPP_DEV_CONSOLE='true',
                    NODE_OPTIONS='--require="'+(proj/'loopback-only.cjs').as_posix()+'"')
        launch(3351);st['phase']='candidate-ready';save()
        while not (root/'stop-request').exists():
            if (root/'promote-request').exists() and st['phase']=='candidate-ready':
                (root/'promote-request').unlink();st['phase']='promoting';save()
                try:
                    launch(3000);st['phase']='active-3000';save();stop_child(3351);save()
                except Exception as e:
                    stop_child(3000);st['phase']='candidate-ready';st['lastError']=str(e);save()
            time.sleep(.35)
        st['phase']='stopping';save()
    except Exception as e:
        st['phase']='failed';st['lastError']=str(e);save()
    finally:
        for wp in list(children):stop_child(wp)
        if started and (pgdata/'postmaster.pid').is_file():runpg('pg_ctl',['-D',pgdata,'-m','fast','-w','stop'],ENV,pglog)
        if (proj/'node_modules').exists() and (proj/'node_modules').resolve()==(ROOT/'node_modules').resolve():os.rmdir(proj/'node_modules')
        if st['phase']!='failed':st['phase']='stopped'
        save()
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    choice=parser.add_mutually_exclusive_group(required=True)
    for op in ('serve','status','promote','stop','latest-fixture-otp'):choice.add_argument('--'+op,action='store_true')
    args=parser.parse_args()
    if args.serve:return serve()
    root,st=read_state()
    if args.status:print(json.dumps(st));return
    if args.latest_fixture_otp:
        port=3000 if st['phase']=='active-3000' else 3351
        lines=(root/('web-'+str(port)+'.log')).read_text(encoding='utf8',errors='replace').splitlines()
        hits=[m.group(1) for s in lines if (m:=re.search(r'\[Local customer OTP\]\s+(\d{6})\b',s))]
        if not hits:raise SystemExit('No sample OTP has been requested')
        print(hits[-1]);return
    if args.stop:
        (root/'stop-request').touch();print('Stop requested for only the isolated review site and private PG cluster');return
    if st['phase']!='candidate-ready' or busy(3000):raise SystemExit('Promotion requires verified staging and an already free :3000. Nothing stopped.')
    (root/'promote-request').touch();print('Port switch requested for the isolated website')
if __name__=='__main__':main()
