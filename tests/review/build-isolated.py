"""Compile the current website in a disposable source-only copy, never the live dev tree.

The existing guarded actual-preview copy helper strips remote font/hero requests,
links installed dependencies, and includes no .env files or uploads. Build uses
only synthetic secrets and a deliberately unavailable, reserved loopback DB port.
"""
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile

ROOT=Path(__file__).resolve().parents[2]

def main():
    spec=importlib.util.spec_from_file_location("pond_actual_preview",ROOT/"tests/review/actual-preview.py")
    helper=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    parent=Path(tempfile.gettempdir()).resolve()
    folder=Path(tempfile.mkdtemp(prefix="pf-isolated-build-")).resolve()
    proj=folder/"website"
    gate=socket.socket()
    try:
        gate.bind(("127.0.0.1",0))
        dbport=gate.getsockname()[1]
        helper.safe_source(proj)
        assert not any(proj.glob(".env*"))
        env={**helper.ENV,"NODE_ENV":"production","NEXT_TELEMETRY_DISABLED":"1",
             "DATABASE_URL":f"postgresql://build_only:{secrets.token_hex(16)}@127.0.0.1:{dbport}/build_only",
             "JWT_SECRET":secrets.token_hex(32),"SESSION_SECRET":secrets.token_hex(32),"PORT":"3356",
             "NODE_OPTIONS":'--require="'+(proj/"loopback-only.cjs").as_posix()+'"'}
        log=folder/"build.log"
        with log.open("wb") as out:
            result=subprocess.run([shutil.which("node"),str(proj/"node_modules/next/dist/bin/next"),"build"],
                                  cwd=proj,env=env,stdout=out,stderr=out,timeout=360,
                                  creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        if result.returncode:
            # Only this synthetic build log; no live credentials or profiles.
            print(log.read_text(encoding="utf8",errors="replace")[-5500:])
            raise SystemExit(result.returncode)
        print(json.dumps({"isolatedBuild":"PASS","source":"current repo app/lib/components; local font fixture",
                          "liveDatabase":False,"realEnvRead":False,
                          "liveDevCacheModified":False,"exitCode":result.returncode}))
    finally:
        gate.close()
        assert folder.parent==parent and folder.name.startswith("pf-isolated-build-") and folder.resolve()==folder
        deps=proj/"node_modules"
        if deps.exists():
            assert deps.resolve()==(ROOT/"node_modules").resolve()
            os.rmdir(deps) if os.name=="nt" else deps.unlink()
        shutil.rmtree(folder)

if __name__=="__main__":main()

