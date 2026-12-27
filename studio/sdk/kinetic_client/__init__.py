"""Dependency-free client for the Kinetic Policy API."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time
import zipfile
from urllib.error import HTTPError
from urllib.parse import urlsplit, urlencode
from urllib.request import Request, HTTPRedirectHandler, build_opener
from http.cookiejar import CookieJar
from urllib.request import HTTPCookieProcessor


class KineticError(RuntimeError):
    pass


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Client:
    def __init__(self, url=None, key=None, *, timeout=900):
        self.url = (url or os.environ.get("KINETIC_URL") or "http://127.0.0.1:4181").rstrip("/")
        parts = urlsplit(self.url)
        if (not parts.hostname or parts.username is not None or parts.path or parts.query or parts.fragment or
                not (parts.scheme == "https" or parts.scheme == "http" and parts.hostname in ("localhost","127.0.0.1","::1"))):
            raise ValueError("Use an HTTPS origin or a loopback address.")
        self.timeout = timeout
        self._http = build_opener(_NoRedirect, HTTPCookieProcessor(CookieJar()))
        self.key = key or os.environ.get("KINETIC_KEY")
        self.workspace = self._request("/session", "POST")["workspace"]
        if not self.key:
            self.key = self._request("/key", "POST")["key"]

    def _request(self, path, method="GET", *, file=None, payload=None, target=None):
        headers = {"X-Kinetic":"1"}
        if self.key:
            headers["Authorization"] = "Bearer "+self.key
        data = None
        if file:
            headers["Content-Type"] = "application/octet-stream"
            headers["Content-Length"] = str(os.fstat(file.fileno()).st_size)
            data = file
        elif payload is not None:
            data = json.dumps(payload,allow_nan=False).encode()
            headers["Content-Type"] = "application/json"
        try:
            req = Request(self.url+"/v1"+path, headers=headers, method=method, data=data)
            with self._http.open(req, timeout=self.timeout) as response:
                if target is None:
                    return json.load(response)
                digest = hashlib.sha256()
                while chunk := response.read(1024*1024):
                    digest.update(chunk)
                    target.write(chunk)
                if digest.hexdigest() != response.headers.get("X-Checksum-SHA256"):
                    raise KineticError("Policy download failed its checksum.")
                return digest.hexdigest()
        except HTTPError as error:
            try:
                detail = json.loads(error.read(8192))["detail"]
            except (ValueError, KeyError, TypeError):
                detail = "Unexpected service response"
            raise KineticError(f"{error.code} {detail}") from None

    def submit(self, source, *, name="", epochs=20, live=False, consent=False, save=False, columns=""):
        """Upload a data file or submit a remote reference and return without waiting."""
        q = dict(name=name, epochs=epochs, live=int(live), consent=int(consent), save=int(save), columns=columns)
        def send(**kwargs):
            return self.run(self._request("/runs?"+urlencode(q), "POST", **kwargs)["id"])
        if isinstance(source,str) and source.startswith(("hf:","example:","https://huggingface.co/datasets/")):
            q["source"] = source
            return send()
        path = Path(source)
        if path.is_dir():
            q["format"] = "zip"
            with tempfile.TemporaryFile() as f:
                with zipfile.ZipFile(f, "w") as z:
                    for p in sorted(path.rglob("*")):
                        rel = p.relative_to(path)
                        if (any(part.startswith(".") for part in rel.parts) or p.is_symlink()
                                or (not live and p.suffix.lower()==".mp4")
                                or not p.is_file() or not _dataset_file(rel)):
                            continue
                        if not p.resolve().is_relative_to(path.resolve()):
                            raise KineticError("Folder contains an external file.")
                        if f.tell()+p.stat().st_size>1024**3:
                            raise KineticError("Folder exceeds 1 GiB.")
                        z.write(p, rel.as_posix())
                f.seek(0)
                return send(file=f)
        q["format"] = path.suffix.lower().removeprefix(".")
        with path.open("rb") as f:
            return send(file=f)

    def capabilities(self):
        return self._request("/capabilities")

    def submit_project(self, filename):
        """Reproduce the Studio settings without sending camera files or provider keys."""
        path = Path(filename)
        if path.suffix != ".kproject" or path.stat().st_size > 64 << 20:
            raise ValueError("Use the portable .kproject export up to 64 MiB.")
        bundle = json.loads(path.read_text(encoding="utf8"))
        project = bundle["project"]
        if project["version"] != "kinetic.project.v1" or project["version"] not in self.capabilities()["formats"]:
            raise ValueError("Incompatible project version or worker.")
        if hashlib.sha256(bundle["telemetry"].encode()).hexdigest() != project["snapshot"]:
            raise ValueError("Project data changed.")
        return self.submit(path, epochs=project["fit"]["epochs"], name="Portable project")

    def train(self, source, *, timeout=1500, **kwargs):
        return self.submit(source,**kwargs).wait(timeout)

    def run(self, identifier):
        return Run(self,identifier)

    def runs(self):
        return self._request("/runs")["runs"]


def _dataset_file(rel):
    path = rel.as_posix()
    return (path.startswith("data/") and path.endswith(".parquet")
            or path.startswith("meta/") and path.endswith((".json",".jsonl",".parquet"))
            or path.startswith("videos/") and path.endswith(".mp4")
            or len(rel.parts)==1 and (path.startswith("field-") and path.endswith((".mp4",".json"))
                or path in ("train.csv","validation.csv","manifest.json","kinetic-labels.json")))


class Run:
    def __init__(self,client,identifier):
        if not isinstance(identifier,str) or len(identifier)!=32 or any(c not in "0123456789abcdef" for c in identifier):
            raise ValueError("Invalid run ID.")
        self.client = client
        self.id = identifier
        self._path = "/runs/"+identifier

    def status(self):
        return self.client._request(self._path)

    def wait(self,timeout=1500):
        deadline = time.monotonic()+timeout
        while True:
            row = self.status()
            if row["status"]=="ready":
                return self
            if row["status"] in ("failed","cancelled"):
                raise KineticError(row["message"])
            if time.monotonic()>=deadline:
                raise TimeoutError(f"Run {self.id} is still in progress.")
            time.sleep(.8)

    def metrics(self):
        return self.client._request(self._path+"/metrics")

    def predict(self,states,model="curated"):
        if hasattr(states,"tolist"):
            states=states.tolist()
        result = self.client._request(self._path+"/predict?"+urlencode({"model":model}),
                                      "POST",payload={"states":states})
        return result["actions"]

    def download(self,filename):
        path=Path(filename)
        expected=self.status()["sha256"]
        with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
            temp=Path(f.name)
            try:
                if self.client._request(self._path+"/bundle",target=f)!=expected:
                    raise KineticError("Run identity mismatch.")
                f.close()
                os.replace(temp,path)
            finally:
                temp.unlink(missing_ok=True)
        return path

    def retrain(self, epochs=20):
        params=urlencode({"reuse":self.id,"epochs":epochs})
        result=self.client._request("/runs?"+params,"POST")
        return self.client.run(result["id"])

    def cancel(self):
        return self.client._request(self._path+"/cancel","POST")

    def delete(self):
        return self.client._request(self._path,"DELETE")
