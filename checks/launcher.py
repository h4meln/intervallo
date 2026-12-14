"""Exercise the actual tray host with a separate user profile."""
import ctypes, json, os, subprocess, tempfile, time, urllib.request
from pathlib import Path
from ctypes import wintypes as W
exe = Path(__file__).resolve().parents[1] / os.environ.get("INTERVALLO_TEST_BINARY","Intervallo-Studio.exe")
env = os.environ | {"APPDATA":tempfile.mkdtemp(prefix="intervallo-launcher-"),"INTERVALLO_NO_AUTOLAUNCH":"1"}
env.pop("INTERVALLO_NO_BROWSER",None)
user=ctypes.WinDLL("user32",use_last_error=True)
user.FindWindowExW.argtypes=[W.HWND,W.HWND,W.LPCWSTR,W.LPCWSTR]
user.FindWindowExW.restype=W.HWND
user.GetWindowThreadProcessId.argtypes=[W.HWND,ctypes.POINTER(W.DWORD)]
user.IsWindowVisible.argtypes=[W.HWND]
user.PostMessageW.argtypes=[W.HWND,W.UINT,W.WPARAM,W.LPARAM]
client=urllib.request.build_opener(urllib.request.ProxyHandler({}))

def own_window(title):
    cursor=None
    while True:
        cursor=user.FindWindowExW(0,cursor,None,title)
        if not cursor: return None
        pid=W.DWORD()
        user.GetWindowThreadProcessId(cursor,ctypes.byref(pid))
        if pid.value==child.pid:return cursor

def wait_for(get):
    until=time.monotonic()+12
    while time.monotonic()<until:
        value=get()
        if value:return value
        time.sleep(.06)
    raise AssertionError("Finestra o stato atteso mancante")

def status():
    with client.open(url+"/api/status",timeout=3) as r:
        return json.load(r)["state"]["Phase"]

child=subprocess.Popen([str(exe)],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    lines=[child.stdout.readline() for _ in range(5)]
    url=lines[1].split()[-1]
    handle=wait_for(lambda:own_window("Intervallo Studio · PC di proiezione"))
    assert not user.IsWindowVisible(handle)
    assert status()=="idle"
    subprocess.run([str(exe)],env=env,timeout=8,check=True)
    time.sleep(.2)
    assert not user.IsWindowVisible(handle)
    assert user.PostMessageW(handle,0x111,103,0)
    wait_for(lambda:user.IsWindowVisible(handle))
    assert user.PostMessageW(handle,0x10,0,0)
    wait_for(lambda:not user.IsWindowVisible(handle))
    assert status()=="idle"
    for answer in (7,6):
        assert user.PostMessageW(handle,0x111,104,0)
        confirm=wait_for(lambda:own_window("Esci da Intervallo Studio"))
        assert user.PostMessageW(confirm,0x111,answer,0)
        if answer==7:
            wait_for(lambda:not own_window("Esci da Intervallo Studio"))
            assert status()=="idle"
    assert child.wait(10)==0
    print("Avvio nascosto, seconda apertura, X del pannello, annullamento e uscita esplicita verificati.")
finally:
    if child.poll() is None:child.terminate();child.wait()
