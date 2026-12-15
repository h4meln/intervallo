"""Exercise the packaged Windows app with an isolated user profile and real LibVLC."""
from pathlib import Path
import shutil, argparse, json, os, re, subprocess, tempfile, time, urllib.request, urllib.error

parser=argparse.ArgumentParser()
parser.add_argument("--hold",type=int,default=5,help="Seconds to leave the manual closing card unattended")
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]
profile=Path(tempfile.mkdtemp(prefix="intervallo-playback-"))
tested=profile/"Intervallo.exe"
shutil.copy2(root/os.environ.get("INTERVALLO_TEST_BINARY","Intervallo.exe"),tested)
env=os.environ|{"APPDATA":str(profile),"INTERVALLO_NO_BROWSER":"1"}
client=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def launch():
    child=subprocess.Popen([str(tested)],cwd=root,stdout=subprocess.PIPE,text=True,env=env)
    lines=[child.stdout.readline().strip() for _ in range(5)]
    return child,lines[1].split()[-1]
def api(route,data=None):
    raw=None if data is None else json.dumps(data).encode()
    req=urllib.request.Request(url+"/api/"+route,data=raw,headers={"Origin":url,"X-Intervallo":"1","Content-Type":"application/json"})
    with client.open(req,timeout=22) as res:return json.load(res)
def wait(phase,timeout=22,position=0):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        state=api("status")["state"]
        if state["Phase"]==phase and state["Position"]>=position:return state
        if state["Phase"]=="error":raise AssertionError(state)
        time.sleep(.15)
    raise AssertionError((phase,state))
def check_projection_window(pid, restore=False, close=False):
    import ctypes
    from ctypes import wintypes as W
    user=ctypes.WinDLL("user32",use_last_error=True)
    user.FindWindowExW.argtypes=[W.HWND,W.HWND,W.LPCWSTR,W.LPCWSTR]
    user.FindWindowExW.restype=W.HWND
    user.GetWindowThreadProcessId.argtypes=[W.HWND,ctypes.POINTER(W.DWORD)]
    user.ShowWindowAsync.argtypes=[W.HWND,ctypes.c_int]
    user.IsIconic.argtypes=[W.HWND]
    for title in ("Intervallo · Prova dello stacco","Intervallo — Proiezione"):
        hwnd=0
        while True:
            hwnd=user.FindWindowExW(0,hwnd,None,title)
            if not hwnd:break
            owner=W.DWORD()
            user.GetWindowThreadProcessId(hwnd,ctypes.byref(owner))
            if owner.value!=pid:continue
            if close:
                user.PostMessageW.argtypes=[W.HWND,W.UINT,W.WPARAM,W.LPARAM]
                assert user.PostMessageW(hwnd,0x112,0xF060,0) # SC_CLOSE, as for Alt+F4
                return
            user.GetWindowRect.argtypes=[W.HWND,ctypes.POINTER(W.RECT)]
            user.WindowFromPoint.argtypes=[W.POINT]
            user.WindowFromPoint.restype=W.HWND
            user.GetAncestor.argtypes=[W.HWND, W.UINT]
            user.GetAncestor.restype=W.HWND
            rect=W.RECT()
            assert user.GetWindowRect(hwnd,ctypes.byref(rect))
            center=W.POINT((rect.left+rect.right)//2,(rect.top+rect.bottom)//2)
            if not restore:
                user.GetClassNameW.argtypes=[W.HWND,W.LPWSTR,ctypes.c_int]
                def window_at(point):
                    return user.GetAncestor(user.WindowFromPoint(point),2)
                for _ in range(50):
                    top=window_at(center)
                    if top==hwnd:return
                    klass=ctypes.create_unicode_buffer(120)
                    user.GetClassNameW(top,klass,len(klass))
                    # Shell prompts can own a transparent, full-screen input surface. Inspect
                    # the application directly beneath the prompt without dismissing it.
                    if klass.value=="Shell_SystemDialog":
                        user.GetWindow.argtypes=[W.HWND,W.UINT]
                        user.GetWindow.restype=W.HWND
                        user.IsWindowVisible.argtypes=[W.HWND]
                        dwm=ctypes.WinDLL("dwmapi")
                        dwm.DwmGetWindowAttribute.argtypes=[W.HWND,W.DWORD,ctypes.c_void_p,W.DWORD]
                        candidate=user.GetWindow(top,2)
                        while candidate:
                            bounds=W.RECT()
                            cloaked=W.DWORD()
                            dwm.DwmGetWindowAttribute(candidate,14,ctypes.byref(cloaked),ctypes.sizeof(cloaked))
                            user.GetWindowRect(candidate,ctypes.byref(bounds))
                            if (not cloaked.value and user.IsWindowVisible(candidate) and not user.IsIconic(candidate)
                                and bounds.left<=center.x<bounds.right and bounds.top<=center.y<bounds.bottom):
                                if candidate==hwnd:
                                    print("Proiezione davanti alle applicazioni, sotto il dialogo di sistema.",flush=True)
                                    return
                                user.GetClassNameW(candidate,klass,len(klass))
                                if klass.value!="Shell_SystemDialog":break
                            candidate=user.GetWindow(candidate,2)
                    time.sleep(.04)
                raise AssertionError("La proiezione è coperta da "+klass.value)
            user.ShowWindowAsync(hwnd,6)
            for _ in range(50):
                if user.IsIconic(hwnd):break
                time.sleep(.04)
            assert user.IsIconic(hwnd),"Finestra di prova non minimizzata"
            control("show-screen")
            assert not user.IsIconic(hwnd),"Proiezione rimasta minimizzata"
            assert api("status")["state"]["Paused"]
            return
    raise AssertionError("Manca la finestra del proiettore nel processo di prova")
def control(command):
    return api("control",{"Command":command})
child,url=launch()
try:
    api("studio/demo",{})
    control("test");wait("closing")
    print("Cartello manuale, regia lasciata senza richieste",args.hold,"secondi",flush=True)
    time.sleep(args.hold)
    assert api("status")["state"]["Phase"]=="closing"
    control("resume");wait("second",position=9);wait("done")
    saved=api("status");p=saved["project"];p["ResumeSeconds"]=2
    p["LeadIn"]=[{"Kind":"image","File":p["Opening"],"Seconds":2},{"Kind":"image","File":p["Closing"],"Seconds":2}]
    api("studio/save",{"Project":p,"Base":saved["revision"]})
    control("start");assert wait("lead")["SegmentIndex"]==0
    check_projection_window(child.pid)
    control("next");assert wait("lead")["SegmentIndex"]==1
    wait("first",position=1);check_projection_window(child.pid);control("break")
    early=wait("opening")["Position"]
    assert 0<early<7
    wait("loop");wait("closing");wait("second",position=early+1);wait("done",28)
    print("Ripresa automatica dopo pausa senza video e stacco anticipato verificata.",flush=True)
finally:
    child.terminate();child.wait()
child,url=launch()
try:
    status=api("status")
    assert len(status["project"]["LeadIn"])==2 and status["project"]["ResumeSeconds"]==2
    assert status["state"]["Phase"]=="idle"
    print("Archivio e impostazioni verificati dopo riavvio.")
    project=status["project"]
    project.update(CutMillis=375,AutoResume=True,Sequence=[
        {"Kind":"image","File":project["Closing"],"Seconds":2},
        {"Kind":"video","File":project["Film"],"Seconds":2},
    ])
    api("studio/save",{"Project":project,"Base":status["revision"]})
    control("test")
    assert wait("segment")["SegmentIndex"]==0
    until=time.monotonic()+10
    while time.monotonic()<until:
        middle=api("status")["state"]
        if middle["Phase"]=="segment" and middle["SegmentIndex"]==1: break
        time.sleep(.15)
    else: raise AssertionError(middle)
    wait("second",position=7)
    control("pause")
    paused=api("status")["state"]
    time.sleep(2)
    check_projection_window(child.pid, restore=True)
    stable=api("status")["state"]
    assert paused["Paused"] and stable["Paused"] and stable["Position"]==paused["Position"]
    control("back10")
    time.sleep(.5)
    assert api("status")["state"]["Position"]==0
    control("play")
    wait("second",position=2)
    control("forward10")
    wait("second",position=10)
    control("stop")
    assert api("status")["state"]["Phase"]=="idle"
    status=api("status")
    project["AutoResume"]=False
    project["Sequence"][-1]["Seconds"]=120
    api("studio/save",{"Project":project,"Base":status["revision"]})
    control("test");wait("holding",15)
    assert api("status")["state"]["Remaining"]==0
    control("resume");wait("second");control("stop")
    print("Ripresa manuale immediata verificata con una durata salvata di 120 secondi.")
    control("start");wait("lead");check_projection_window(child.pid,close=True)
    wait("error")
    control("start");wait("lead");control("stop")
    print("Chiusura della finestra e riavvio diretto senza prova verificati.")
    print("Scaletta automatica riordinata, pausa e salti della seconda parte OK.")
finally:
    child.terminate();child.wait()
