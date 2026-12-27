"""Exercise the live ASGI process using an empty store with no inherited service credentials."""
import hashlib
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request,urlopen
from zipfile import ZipFile
import numpy as np

from studio.sdk.kinetic_client import Client, KineticError
from studio.predict import load, predict

ROOT=Path(__file__).resolve().parents[2]

class Service(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.root=Path(cls.temp.name)
        cls.db=cls.root/"state"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            cls.port=sock.getsockname()[1]
        cls.url="http://127.0.0.1:"+str(cls.port)
        cls.launch()
        cls.addClassCleanup(cls.stop)

    @classmethod
    def launch(cls):
        cls.server=subprocess.Popen([sys.executable,"-B","-m","uvicorn","studio.service:app","--no-access-log",
            "--host","127.0.0.1","--port",str(cls.port)],cwd=ROOT,env={"PATH":os.getenv("PATH",""),
            "KINETIC_STORE":str(cls.db),"HOME":str(cls.root),"PYTHONDONTWRITEBYTECODE":"1"},
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        for _ in range(150):
            try:
                if urlopen(cls.url+"/healthz",timeout=.25).read()==b"ok":
                    return
            except OSError:
                time.sleep(.08)
        raise RuntimeError("Server startup failed")

    @classmethod
    def stop(cls):
        cls.server.terminate()
        cls.server.wait(timeout=20)

    def setUp(self):
        self.client=Client(self.url,key="")
        self.sample=ROOT/".runtime/studio-web/ur5-example.csv"

    def test_private_project_sdk(self):
        from studio.tests.test_portable import fixture
        from studio.verify_export import verify
        path=self.root/"portable.kproject"
        path.write_text(json.dumps(fixture()))
        self.assertEqual(self.client.capabilities()["projectRows"],30000)
        run=self.client.submit_project(path).wait(timeout=60)
        self.assertEqual(run.metrics()["counts"]["heldEpisodes"],1)
        self.assertEqual(len(run.predict([[0.1],[0.2]])),2)
        verify(run.download(self.root/"portable.zip"))
        with self.assertRaisesRegex(KineticError,"404"):
            Client(self.url,key="").run(run.id).metrics()
        run.delete()
        with self.assertRaisesRegex(KineticError,"404"):
            run.status()

    def test_own_csv_replay_inputs_deleted_and_cross_device_isolation(self):
        run=self.client.train(self.sample,epochs=3)
        self.assertEqual(run.status()["input_hash"],hashlib.sha256(self.sample.read_bytes()).hexdigest())
        self.assertEqual({f.name for f in (self.db/run.id).iterdir()},{"out","result.zip"})
        m=run.metrics()
        self.assertFalse(set(m["split"]["train"]) & set(m["split"]["validation"]))
        self.assertEqual(m["semantic"]["mode"],"offline")
        for key in ("curated","unfiltered"):
            np.testing.assert_allclose(run.predict(m["preview"]["states"],model=key),
                                      m["preview"][key],atol=1e-5,rtol=1e-5)
        with self.assertRaises(KineticError):
            run.predict([[0,1]])
        other=Client(self.url,key="")
        self.assertEqual(other.runs(),[])
        for method in ("metrics","status","cancel","delete"):
            with self.assertRaisesRegex(KineticError,"404"):
                getattr(other.run(run.id),method)()
        recovered=Client(self.url,self.client.key)
        self.assertEqual(recovered.workspace,self.client.workspace)
        with ZipFile(recovered.run(run.id).download(self.root/"saved.zip")) as z:
            for line in z.read("SHA256SUMS").decode().splitlines():
                expected,name=line.split("  ")
                self.assertEqual(hashlib.sha256(z.read(name)).hexdigest(),expected)
            y=predict(load(z.extract("policy.npz",self.root)),m["preview"]["states"])
            np.testing.assert_allclose(y,m["preview"]["curated"],atol=1e-5,rtol=1e-5)
        run.delete()
        self.assertFalse((self.db/run.id).exists())
        with self.assertRaisesRegex(KineticError,"404"):
            run.status()

    def test_mapped_csv_persistence_and_refit(self):
        csv=self.root/"named.csv"
        csv.write_text("trial,encoder,goal,frame\n"+"".join(
            f"trial-{n},{i/100},{i/200+n},{i}\n" for n in range(5) for i in range(100)))
        run=self.client.train(csv,columns="esaf",epochs=4,save=True)
        metric=run.metrics()
        self.assertEqual(metric["states"],["encoder"])
        self.assertEqual(metric["actions"],["goal"])
        self.assertEqual(metric["input"]["originalIds"]["3"],"trial-3")
        self.assertTrue((self.db/run.id/"input.csv").exists())
        with self.assertRaisesRegex(KineticError,"404"):
            Client(self.url,key="").run(run.id).retrain()
        again=run.retrain(epochs=3).wait(30)
        self.assertEqual(run.status()["input_hash"],again.status()["input_hash"])
        self.assertEqual(again.metrics()["epochs"],3)
        self.assertFalse((self.db/again.id/"input.csv").exists())
        run.delete()
        with self.assertRaisesRegex(KineticError,"404"):
            run.retrain()
        with self.assertRaisesRegex(KineticError,"409"):
            again.retrain()

    def test_denied_origins_and_default_offline(self):
        for headers in ({},{"X-Kinetic":"1","Origin":"https://example.org"}):
            with self.assertRaises(HTTPError) as err:
                urlopen(Request(self.url+"/v1/session",method="POST",headers=headers))
            self.assertEqual(err.exception.code,403)
        with self.assertRaisesRegex(KineticError,"401"):
            Client(self.url,"invalid")
        with self.assertRaisesRegex(KineticError,"403"):
            self.client.submit(self.sample,live=True,consent=True)
        with self.assertRaisesRegex(KineticError,"400"):
            self.client.submit("hf:not-a-dataset")
        with self.assertRaisesRegex(KineticError,"400"):
            self.client.submit("example:ur5",epochs=0)
        self.assertEqual(self.client.runs(),[])

    def test_malformed_and_cancelled(self):
        bad=self.root/"bad.csv"
        bad.write_text("episode_index,state_0,action_0\n1,4,3\n1,5,6\n")
        r=self.client.submit(bad)
        with self.assertRaisesRegex(KineticError,"independent source"):
            r.wait(20)
        self.assertFalse((self.db/r.id/"input.csv").exists())
        with self.assertRaisesRegex(KineticError,"409"):
            r.download(self.root/"bad.zip")
        self.assertFalse((self.root/"bad.zip").exists())
        running=self.client.submit("example:ur5",epochs=60)
        for _ in range(200):
            if running.status()["status"]=="running":
                break
            time.sleep(.02)
        queued=self.client.submit(self.sample)
        queued.cancel()
        self.assertEqual(queued.status()["status"],"cancelled")
        running.cancel()
        with self.assertRaisesRegex(KineticError,"Cancelled"):
            running.wait(20)
        self.assertFalse((self.db/running.id).exists())
        self.assertFalse((self.db/queued.id).exists())

    def test_restarts_and_retention(self):
        run=self.client.train("example:d1v1",epochs=3)
        sha=run.status()["sha256"]
        self.stop()
        self.launch()
        self.assertEqual(Client(self.url,self.client.key).run(run.id).status()["sha256"],sha)
        self.stop()
        with sqlite3.connect(self.db/"runs.sqlite") as db:
            db.execute("UPDATE runs SET created=0 WHERE id=?",(run.id,))
        self.launch()
        self.assertFalse((self.db/run.id).exists())
        self.assertEqual(self.client.runs(),[])

if __name__=="__main__":
    unittest.main()
