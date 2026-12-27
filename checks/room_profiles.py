"""Three independent Intervallo processes on one Windows PC, with disposable profiles."""
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
base = Path(tempfile.mkdtemp(prefix="intervallo-rooms-"))
binary = base / "Intervallo.exe"
shutil.copy2(root / os.getenv("INTERVALLO_TEST_BINARY", "Intervallo.exe"), binary)


class Room:
    def __init__(self, number):
        self.home = base / str(number)
        self.home.mkdir()
        self.process = None

    def start(self):
        env = os.environ | {"APPDATA": str(self.home), "INTERVALLO_NO_BROWSER": "1"}
        self.process = subprocess.Popen([str(binary)], env=env, stdout=subprocess.PIPE, text=True)
        lines = [self.process.stdout.readline().strip() for _ in range(5)]
        self.url = lines[1].split()[-1]
        self.id = self.api("status")["live"]["RoomID"]

    def stop(self):
        if self.process and self.process.poll() is None:
            self.process.terminate()
            self.process.wait()

    def api(self, path, body=None, expect=200, headers=None):
        req = urllib.request.Request(
            self.url + "/api/" + path,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Origin": self.url, "X-Intervallo": "1", "Content-Type": "application/json",
                     **(headers or {})},
        )
        try:
            with client.open(req, timeout=65) as res:
                assert res.status == expect, (res.status, expect, path)
                return json.load(res)
        except urllib.error.HTTPError as error:
            msg = json.load(error)
            assert error.code == expect, (error.code, expect, path, msg)
            return msg
