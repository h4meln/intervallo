"""Check the real WebView2 page after its JS renders, using a disposable host."""
import argparse
import ctypes
from ctypes import wintypes as W
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request

user = ctypes.WinDLL("user32", use_last_error=True)
user.FindWindowExW.argtypes = [W.HWND, W.HWND, W.LPCWSTR, W.LPCWSTR]
user.FindWindowExW.restype = W.HWND
user.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.POINTER(W.DWORD)]
user.GetWindowTextW.argtypes = [W.HWND, W.LPWSTR, ctypes.c_int]
user.IsWindowVisible.argtypes = [W.HWND]
user.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
base = "Intervallo · "
host_title = base + "PC di proiezione"
home_title = base + "Panoramica"
station_title = base + "Postazione e rete"
recovery_title = base + "Riapri regia"


def windows_for(pid):
    cursor = None
    while True:
        cursor = user.FindWindowExW(None, cursor, None, None)
        if not cursor:
            return
        owner = W.DWORD()
        user.GetWindowThreadProcessId(cursor, ctypes.byref(owner))
        if owner.value == pid:
            buf = ctypes.create_unicode_buffer(256)
            user.GetWindowTextW(cursor, buf, len(buf))
            yield buf.value, cursor


def wait_window(pid, title, present=True):
    end = time.monotonic() + 28
    while time.monotonic() < end:
        windows = dict(windows_for(pid))
        titles = (title,) if isinstance(title, str) else title
        handle = next((windows[name] for name in titles if name in windows), None)
        if bool(handle) == present:
            return handle
        time.sleep(0.08)
    raise AssertionError(f"Attesa di {title!r}, presente={present}. Finestre: {list(windows)}")


def post(handle, message, value=0):
    assert user.PostMessageW(handle, message, value, 0), ctypes.get_last_error()


def check_reopen(pid):
    host = wait_window(pid, host_title)
    console = wait_window(pid, home_title)
    assert user.IsWindowVisible(console)
    post(host, 0x111, 102)
    assert wait_window(pid, station_title) == console
    post(host, 0x111, 101)
    time.sleep(0.25)
    assert wait_window(pid, station_title) == console
    post(console, 0x10)
    wait_window(pid, station_title, False)
    post(host, 0x111, 101)
    assert user.IsWindowVisible(wait_window(pid, home_title))


def check_upgrade(previous, current):
    with tempfile.TemporaryDirectory(prefix="regia-upgrade-", ignore_cleanup_errors=True) as temp:
        env = os.environ | {"APPDATA": temp, "INTERVALLO_NO_AUTOLAUNCH": "1"}
        env.pop("INTERVALLO_NO_BROWSER", None)
        old = subprocess.Popen([str(previous)], env=env, stdout=subprocess.DEVNULL)
        try:
            handle = wait_window(old.pid, (host_title, "Intervallo Studio · PC di proiezione"))
            launch = subprocess.run([str(current)], env=env | {"INTERVALLO_NO_BROWSER": "1"},
                                    capture_output=True, timeout=8, check=True)
            assert b"versione precedente" in launch.stderr
            assert old.poll() is None
            post(handle, 0x111, 104)
            post(wait_window(old.pid, ("Esci da Intervallo", "Esci da Intervallo Studio")), 0x111, 6)
            assert old.wait(10) == 0
            print("Avviso di aggiornamento verificato con la versione precedente ancora attiva.")
        finally:
            if old.poll() is None:
                old.terminate()
                old.wait(10)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--reopen", type=int)
    parser.add_argument("--previous", type=Path)
    args = parser.parse_args()
    if args.reopen:
        check_reopen(args.reopen)
        print("Apri regia, riutilizzo della pagina esistente e riapertura verificati.")
        return

    exe = Path(__file__).resolve().parents[1] / os.environ.get("INTERVALLO_TEST_BINARY", "Intervallo.exe")
    if args.previous:
        check_upgrade(args.previous.resolve(), exe)
    with tempfile.TemporaryDirectory(prefix="regia-webview-", ignore_cleanup_errors=True) as temp:
        env = os.environ | {"APPDATA": temp}
        env.pop("INTERVALLO_NO_BROWSER", None)
        env.pop("INTERVALLO_NO_AUTOLAUNCH", None)
        folder = Path(temp, "Intervallo")
        folder.mkdir()
        blocked = folder / "RegiaWeb"
        blocked.touch()
        app = subprocess.Popen([str(exe)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            url = [app.stdout.readline() for _ in range(5)][1].split()[-1]
            client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            recovery = wait_window(app.pid, recovery_title)
            with client.open(url + "/api/status", timeout=3) as response:
                assert json.load(response)["state"]["Phase"] == "idle"
            blocked.unlink()
            post(recovery, 0x111, 201)
            check_reopen(app.pid)
            console = wait_window(app.pid, home_title)
            user.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
            user.SendMessageW.restype = W.LPARAM
            with client.open(url + "/api/status", timeout=3) as response:
                look = json.load(response)["appearance"]
            handles = {user.SendMessageW(console, 0x7f, 1, 0)}
            assert handles != {0}
            for key in ("foulard", "fiocco", "cappello"):
                look["RoomIcon"] = key
                headers = {"Origin": url, "X-Intervallo": "1", "Content-Type": "application/json"}
                change = urllib.request.Request(url + "/api/studio/appearance", json.dumps(look).encode(), headers)
                with client.open(change, timeout=4):
                    pass
                end = time.monotonic() + 3
                while time.monotonic() < end:
                    handle = user.SendMessageW(console, 0x7f, 1, 0)
                    if handle and handle not in handles:
                        handles.add(handle)
                        break
                    time.sleep(.05)
            assert len(handles) == 4, "La finestra deve usare quattro icone Windows diverse"
            link = Path(temp, "Microsoft", "Windows", "Start Menu", "Programs", "Intervallo", "Intervallo.lnk")
            # Read the link as the Windows shell would. All fixtures stay under the test profile.
            read_lnk = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:STUDIO_TEST_LINK); " + \
                       "[Console]::WriteLine($s.TargetPath); [Console]::WriteLine($s.IconLocation)"
            result = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", read_lnk],
                                    env=env | {"STUDIO_TEST_LINK": str(link)}, capture_output=True, text=True, timeout=10, check=True)
            target, icon = result.stdout.strip().splitlines()
            assert Path(target) == exe and icon.replace(" ", "").endswith(",3"), (target, icon)
            subprocess.run([str(exe)], env=env, check=True, timeout=8)
            assert wait_window(app.pid, home_title) == console
            req = urllib.request.Request(url + "/api/shutdown", b"{}", headers={"Origin": url, "X-Intervallo": "1", "Content-Type": "application/json"})
            with client.open(req, timeout=4):
                pass
            assert app.wait(10) == 0
            print("Errore di apertura, riprova, pagine operative, riapertura e uscita verificati.")
        finally:
            if app.poll() is None:
                app.terminate()
                app.wait(10)
            diagnostics = app.stderr.read()
            if diagnostics:
                print(diagnostics[:2500])


if __name__ == "__main__":
    main()
