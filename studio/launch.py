"""Start Kinetic on loopback or behind a TLS terminator."""
import argparse
import os
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path
import uvicorn

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--container", action="store_true")
    parser.add_argument("--check", action="store_true")
    args=parser.parse_args()
    port=int(os.getenv("PORT") or os.getenv("KINETIC_PORT") or "4181")
    origin=os.getenv("KINETIC_ORIGIN","")
    if origin and (not origin.startswith("https://") or not urlsplit(origin).hostname or urlsplit(origin).username is not None or origin!="https://"+urlsplit(origin).netloc.lower()):
        raise SystemExit("KINETIC_ORIGIN must be an HTTPS origin without a trailing slash.")
    if args.check:
        request=urllib.request.Request("http://127.0.0.1:"+str(port)+"/healthz")
        if origin:
            request.add_header("Host",urlsplit(origin).netloc)
        with urllib.request.urlopen(request,timeout=4) as response:
            if response.read()!=b"ok":
                raise SystemExit(1)
    else:
        root=Path(__file__).resolve().parents[1]
        for p in (".runtime/public-build/site/index.html",".runtime/studio-web/studio.js",
                  "src/mined.json",".runtime/public-build/site/assets/field-ur5.json",".runtime/Kinetic-Train.html"):
            if not (root/p).is_file():
                raise SystemExit("Missing release file "+p+". Build the service or unpack the complete archive.")
        uvicorn.run("studio.service:app",host="0.0.0.0" if args.container else "127.0.0.1",
            port=port,access_log=False,proxy_headers=False,limit_concurrency=96,timeout_keep_alive=8)
