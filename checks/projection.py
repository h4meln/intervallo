"""Exercise the packaged Windows app with an isolated user profile and real LibVLC."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote
import shutil, argparse, json, os, re, subprocess, tempfile, time, urllib.request, urllib.error

parser=argparse.ArgumentParser()
parser.add_argument("--hold",type=int,default=5,help="Seconds to leave the manual closing card unattended")
parser.add_argument("--editor-only", action="store_true", help="Measure playback during preview and archive operations only")
parser.add_argument("--recovery-only", action="store_true", help="Exercise missing files, second half recovery and explicit discard")
parser.add_argument("--protection-only",action="store_true")
parser.add_argument("--steps-only",action="store_true")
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
def api(route,data=None,connection=client):
    raw=None if data is None else json.dumps(data).encode()
    req=urllib.request.Request(url+"/api/"+route,data=raw,headers={"Origin":url,"X-Intervallo":"1","Content-Type":"application/json"})
    try:
        with connection.open(req,timeout=55) as res:return json.load(res)
    except urllib.error.HTTPError as error:
        raise AssertionError((route,error.code,error.read().decode())) from error
def wait(phase,timeout=22,position=0):
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        state=api("status")["state"]
        if state["Phase"]==phase and state["Position"]>=position:return state
        if state["Phase"]=="error":raise AssertionError(state)
        time.sleep(.15)
    raise AssertionError((phase,state))
def check_projection_window(pid, restore=False, close=False, key=None, capture=None):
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
            if capture:
                overlay=user.FindWindowExW(hwnd,0,"Intervallo.Protection",None)
                assert overlay
                capture_protection(overlay, capture)
                return
            if key is not None:
                user.PostMessageW.argtypes=[W.HWND,W.UINT,W.WPARAM,W.LPARAM]
                assert user.PostMessageW(hwnd,0x100,key,1)
                return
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

def check_parallel_editor():
    editor = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    demo = api("status")["project"]
    a = dict(demo, ID="", Name="Projection A", Film="studio/Conto alla rovescia 60 s.mp4", BreakMode="none")
    a = api("studio/save", {"Project": a})
    b = dict(demo, ID="", Name="Projection B")
    control("start")
    wait("first", position=1)
    initial = api("status")["live"]

    def edit():
        api("studio/check", {"Project": b}, editor)
        saved = api("studio/save", {"Project": b, "ArchiveOnly": True}, editor)
        assert saved["ID"] and saved["ID"] != a["ID"]
        preview = url + "/api/studio/clip?path=" + quote(b["Film"])
        requests = 0
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            req = urllib.request.Request(preview, headers={"Range":"bytes=0-524287"})
            with editor.open(req, timeout=6) as response:
                assert response.status == 206 and response.read()
            requests += 1
            time.sleep(.1)
        return saved["ID"], requests

    start = time.monotonic()
    latency = []
    with ThreadPoolExecutor(max_workers=1) as pool:
        job = pool.submit(edit)
        while True:
            tick = time.monotonic()
            live = api("status")["live"]
            latency.append(time.monotonic() - tick)
            assert live["state"]["Phase"] == "first" and live["SessionID"] == initial["SessionID"]
            assert live["Revision"] == initial["Revision"] and live["project"]["ID"] == a["ID"]
            if job.done():
                break
            time.sleep(.15)
        saved_id, previews = job.result()
    elapsed = time.monotonic() - start
    played = (live["PositionMS"] - initial["PositionMS"]) / 1000
    assert abs(elapsed - played) < 1.5, (elapsed, played)
    control("stop")
    assert api("status")["project"]["ID"] == a["ID"]
    assert api("studio/project?id=" + saved_id)["project"]["Name"] == b["Name"]
    api("studio/select", {"ID": demo["ID"]})
    print(f"Editor concorrente, verifica e salvataggio di B, {previews} anteprime, "
          f"A avanzata di {played:.2f} s in {elapsed:.2f} s, "
          f"risposta massima su {len(latency)} letture di stato {max(latency)*1000:.0f} ms", flush=True)

def capture_protection(hwnd, name):
    """Sample the visible child surface itself, never the desktop or other apps."""
    import ctypes as c, struct, zlib
    from ctypes import wintypes as W
    gdi=c.windll.gdi32
    u=c.windll.user32
    u.GetDC.restype=gdi.CreateCompatibleDC.restype=gdi.CreateDIBSection.restype=gdi.SelectObject.restype=W.HANDLE
    u.IsWindowVisible.argtypes=[W.HWND]
    assert u.IsWindowVisible(hwnd)
    rect=W.RECT()
    u.GetClientRect(W.HWND(hwnd),c.byref(rect))
    w,h=rect.right,rect.bottom
    assert w>0 and h>0
    dc=W.HANDLE(u.GetDC(W.HWND(hwnd)))
    mem=W.HANDLE(gdi.CreateCompatibleDC(dc))
    header=struct.pack("<IiiHHIIiiII",40,w,-h,1,32,0,0,0,0,0,0)
    buf=c.c_void_p()
    bmp=W.HANDLE(gdi.CreateDIBSection(dc,header,0,c.byref(buf),None,0))
    old=W.HANDLE(gdi.SelectObject(mem,bmp))
    try:
        assert gdi.BitBlt(mem,0,0,w,h,dc,0,0,0xCC0020)
        gdi.GdiFlush()
        raw=c.string_at(buf,w*h*4)
    finally:
        gdi.SelectObject(mem,old)
        gdi.DeleteObject(bmp)
        gdi.DeleteDC(mem)
        u.ReleaseDC(W.HWND(hwnd),dc)
    rgb=bytearray(w*h*3)
    for i in range(3):rgb[i::3]=raw[2-i::4]
    if name.startswith("black"):
        assert not any(rgb), ("black", min(rgb),max(rgb))
        print(f"Nero RGB 0,0,0 su tutti i {w*h} pixel.",flush=True)
    else:
        assert max(rgb)>225
        # A short message must be the only non-black area.
        margin=(h//2-min(h,w*9//16)//12)*w*3
        assert not any(rgb[:margin]) and not any(rgb[-margin:]), "Unexpected courtesy decorations"
        def chunk(key,payload):
            return struct.pack(">I",len(payload))+key+payload+struct.pack(">I",zlib.crc32(key+payload))
        rows=b"".join(b"\0"+rgb[i:i+w*3] for i in range(0,len(rgb),w*3))
        dest=profile/(name+".png")
        dest.write_bytes(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(rows))+chunk(b"IEND",b""))
        print(dest,flush=True)

def check_protection():
    output=api("sound")["output"]
    assert not output["Courtesy"] and not output["UseCourtesy"]
    for text in ["","Grazie per la pazienza"]:
        api("sound",dict(Action="save",Output=dict(output,Courtesy=text,Volume=0)))
        control("test")
        wait("first")
        for mode in ["black","courtesy","black-again"]:
            control(mode.split("-")[0])
            expected="courtesy" if mode=="courtesy" and text else "black"
            assert api("status")["live"]["Mask"]==expected
            time.sleep(.45)
            check_projection_window(child.pid,capture=expected)
        control("return")
        wait("first")
        control("stop")

def check_steps():
    global child,url
    demo=api("status")["project"]
    manual=dict(Kind="image",File=demo["Opening"],Seconds=0,Advance="manual",MinWait=2,MaxWait=0)
    auto=dict(Kind="image",File=demo["Closing"],Seconds=1,Advance="auto")
    leader=dict(Kind="video",File="studio/Conto alla rovescia 2 s.mp4",Seconds=2,NaturalSeconds=2,Advance="manual")
    p=dict(demo,ID="",Name="Tempi per elemento",Cut=2,LeadIn=[manual,auto],AutoResume=False,
           Sequence=[dict(manual,MinWait=5),leader,dict(manual,MinWait=1,MaxWait=3),auto])
    api("studio/save",dict(Project=p))
    def blocked(command):
        try:control(command)
        except AssertionError as e:assert "409" in str(e),e
        else:raise AssertionError(command+" anticipato")
    def step(index,ready=False,still=False,timeout=12):
        until=time.monotonic()+timeout
        while time.monotonic()<until:
            s=api("status")["state"]
            if s["Phase"]=="segment" and s["SegmentIndex"]==index and s["Manual"] and (not ready or not s["Minimum"]) and (not still or s["Still"]):return s
            time.sleep(.10)
        raise AssertionError(s)
    control("start")
    assert wait("lead")["Manual"]
    blocked("next")
    time.sleep(2.5)
    assert wait("lead")["SegmentIndex"]==0
    control("next")
    wait("first")
    assert step(0)["Minimum"]>0
    blocked("next")
    blocked("shorten")
    time.sleep(.3)
    child.kill();child.wait()
    child,url=launch()
    control("recover")
    assert step(0)["Minimum"]>0
    blocked("next")
    step(0,True)
    control("next")
    step(1,True,True)
    control("next")
    assert step(2)["Minimum"]>0
    blocked("next")
    wait("second")
    control("stop")
    print("Prefilm manuale, minimo dopo riavvio, countdown intermedio, massimo e finale automatico OK",flush=True)
    p.update(LeadIn=[],Sequence=[dict(manual,MinWait=2)],AutoResume=True)
    api("studio/save",dict(Project=p))
    control("start")
    assert wait("holding")["Minimum"]>0
    blocked("resume")
    time.sleep(2.6)
    control("resume");wait("second");control("stop")
    control("full");wait("first");wait("segment");wait("second");wait("idle")
    print("Ripresa finale manuale e prova completa senza arresti OK",flush=True)

def check_recovery_files():
    global child, url
    files = profile / "Media"
    files.mkdir()
    for name in ("lead.jpg", "pause.jpg", "cover.jpg"):
        shutil.copyfile(root / "media" / "intervallo.jpg", files / name)
    api("storage", {"Path":str(files)})
    original = api("status")["project"]
    lead = dict(Kind="image", File="0/lead.jpg", Seconds=1)
    card = dict(Kind="image", File="0/pause.jpg", Seconds=1)
    a = dict(original, ID="", Name="Prima serata", LeadIn=[lead], Sequence=[card],
             AutoResume=True, Cut=2, Cover="0/cover.jpg")
    a = api("studio/save", {"Project":a})
    (files / "cover.jpg").unlink()
    api("studio/check", {"Project":a})
    with client.open(url + "/api/studio/selected-cover", timeout=5) as response:
        assert response.url.endswith("/static/sala.webp"), response.url
    control("start")
    wait("second",position=4)
    control("pause")
    time.sleep(.5)
    child.kill()
    child.wait()
    (files / "lead.jpg").unlink()
    (files / "pause.jpg").unlink()
    child, url = launch()
    pending = api("status")["interrupted"]
    assert pending["State"]["Phase"]=="second"
    api("studio/select", {"ID":original["ID"]})
    control("recover")
    assert wait("second")["Paused"]
    assert api("status")["live"]["project"]["ID"] == a["ID"]
    control("play")
    wait("second",position=6)
    control("stop")
    assert api("status")["project"]["ID"] == original["ID"]
    print("Copertina predefinita e ripresa in seconda parte senza prefilm né cartello già usati OK",flush=True)

    shutil.copyfile(root / "media" / "intervallo.jpg", files / "pause.jpg")
    b = dict(original, ID="", Name="Serata successiva", Sequence=[card], Cut=12)
    api("studio/save", {"Project":b})
    control("start")
    wait("first",position=1)
    control("pause")
    time.sleep(.5)
    child.kill()
    child.wait()
    (files / "pause.jpg").unlink()
    child, url = launch()
    saved = api("status")["interrupted"]
    try:
        control("recover")
    except AssertionError as error:
        assert "409" in str(error) and "Intervallo" in str(error), error
    else:
        raise AssertionError("Cartello futuro mancante ignorato")
    api("studio/select", {"ID":original["ID"]})
    api("control", {"Command":"discard-recovery", "RecoveryID":saved["SessionID"]})
    child.kill()
    child.wait()
    child, url = launch()
    assert not api("status")["interrupted"]
    control("start")
    wait("first",position=1)
    control("stop")
    print("Contenuto futuro assente bloccato, abbandono persistente e avvio del film selezionato OK",flush=True)

child,url=launch()
try:
    api("studio/demo",{})
    if args.steps_only:
        check_steps()
        raise SystemExit(0)
    if args.protection_only:
        check_protection()
        raise SystemExit(0)
    if args.recovery_only:
        check_recovery_files()
        raise SystemExit(0)
    check_parallel_editor()
    if args.editor_only:
        raise SystemExit(0)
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

child,url=launch()
try:
    state=api("status")
    assert not state["interrupted"]
    p=state["project"]
    p.update(LeadIn=[],Cut=4,CutMillis=0,ResumeAtMS=0,AutoResume=True,Sequence=[dict(Kind="image",File=p["Opening"],Seconds=1)])
    api("studio/save",dict(Project=p,Base=state["revision"]))
    control("start");wait("second",position=1)
    control("mute");control("pause")
    before=api("status")["live"]
    time.sleep(.45)
    child.kill();child.wait()
    child,url=launch()
    saved=api("status")["interrupted"]
    assert saved["State"]["Phase"]=="second" and saved["Taken"] and saved["State"]["Paused"]
    assert abs(saved["PositionMS"]-before["PositionMS"])<5000 and saved["Sound"]["Mute"]
    control("recover");assert wait("second")["Paused"]
    control("play");wait("second",position=5)
    control("black");assert api("status")["live"]["Mask"]=="black"
    control("courtesy");check_projection_window(child.pid)
    control("return");wait("second");control("stop")
    print("Recupero dopo arresto, pausa, muto e protezione schermo OK",flush=True)
    state=api("status");p=state["project"]
    p.update(BreakMode="manual",ResumeAtMS=None,AutoResume=False,MaxWait=0,Sequence=[dict(Kind="video",File="studio/Conto alla rovescia 2 s.mp4",Seconds=2,NaturalSeconds=2)])
    api("studio/save",dict(Project=p,Base=state["revision"]))
    control("start");wait("first",position=1);control("break");wait("holding")
    time.sleep(.4);child.kill();child.wait()
    child,url=launch()
    control("recover");wait("holding");control("resume");wait("second");control("stop")
    status=api("status")
    control("full");wait("first");wait("segment");wait("second");wait("idle")
    assert api("status")["revision"]==status["revision"]
    p.update(BreakMode="none",Sequence=None,Cut=0)
    api("studio/save",dict(Project=p,Base=status["revision"]))
    control("start");wait("first");control("forward10");wait("done")
    print("Attesa recuperata, prova completa, countdown singolo e film senza pausa OK",flush=True)
    samples=profile/"Prova"
    samples.mkdir()
    clip=samples/"clip.mp4"
    shutil.copyfile(root/"media"/"sala.mp4",clip)
    api("storage",{"Path":str(samples)})
    p.update(BreakMode="programmed",Cut=6,Sequence=[dict(Kind="video",File="0/clip.mp4",Seconds=2)],AutoResume=True)
    api("studio/save",dict(Project=p,Base=api("status")["revision"]))
    control("start");wait("first",position=1)
    clip.unlink()
    try:control("break")
    except AssertionError as err:assert "409" in str(err)
    else:raise AssertionError("Mancata rilevazione della clip rimossa")
    lost=api("status")
    assert lost["state"]["Phase"]=="error" and lost["live"]["Mask"]=="black"
    check_projection_window(child.pid)
    control("courtesy");control("return");wait("second");control("stop")
    print("Scomparsa della clip, finestra protetta e ritorno al film OK",flush=True)
    if shutil.which("ffmpeg"):
        sub=samples/"sottotitoli.srt"
        sub.write_text("1\n00:00:00,000 --> 00:00:15,000\nIntervallo\n",encoding="utf-8")
        dual=samples/"lingue.mkv"
        subprocess.run(["ffmpeg","-v","error","-i",str(root/"media"/"sala.mp4"),"-f","lavfi","-i","anullsrc=channel_layout=stereo:sample_rate=48000","-i",str(sub),"-map","0:v:0","-map","1:a","-map","1:a","-map","2:s","-metadata:s:a:0","language=ita","-metadata:s:a:1","language=eng","-metadata:s:s:0","language=ita","-c:v","copy","-c:a","aac","-c:s","srt","-t","17",str(dual)],check=True)
        tr=api("assets/tracks?path=0/lingue.mkv")
        assert len(tr["audio"])==2 and len(tr["subs"])==1,tr
        track,subtitle=tr["audio"][1]["ID"],tr["subs"][0]["ID"]
        p.update(Film="0/lingue.mkv",AudioTrack=track,Subtitle=subtitle,Sequence=[dict(Kind="video",File="studio/Una sala al tramonto.mp4",Seconds=2)],ResumeAtMS=3000)
        api("studio/save",dict(Project=p,Base=api("status")["revision"]))
        control("start");wait("first",position=1);control("mute")
        control("break");wait("segment");control("undo");wait("first")
        wait("segment");wait("second")
        live=api("status")["live"]
        assert live["Sound"]["Mute"] and live["AudioName"]=="Audio #"+str(track),live
        assert live["SubtitleID"]==subtitle,live
        assert live["PositionMS"]<6000
        control("stop")
        print("Due lingue, sottotitoli, anticipo annullato e muto alla ripresa OK",flush=True)
        longfilm=samples/"lungometraggio.mp4"
        subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=s=96x54:r=4","-t","4390","-c:v","libx264","-preset","ultrafast","-g","8","-pix_fmt","yuv420p",str(longfilm)],check=True)
        p.update(Film="0/lungometraggio.mp4",AudioTrack=None,Subtitle=None,Cut=2,ResumeAtMS=4350000,
                 Sequence=[dict(Kind="image",File=p["Opening"],Seconds=1)])
        api("studio/save",dict(Project=p,Base=api("status")["revision"]))
        control("start");wait("second",position=4354)
        child.kill();child.wait()
        child,url=launch()
        saved=api("status")["interrupted"]
        assert saved["State"]["Phase"]=="second" and abs(4354000-saved["PositionMS"])<=5000,saved
        print("Arresto a 01:12:34, recupero proposto in ms",saved["PositionMS"],flush=True)
        control("recover");wait("second",position=4349)
        check_projection_window(child.pid,key=0x77)
        time.sleep(.65);assert api("status")["state"]["Paused"]
        check_projection_window(child.pid,key=0x78)
        time.sleep(.65);assert not api("status")["state"]["Paused"]
        check_projection_window(child.pid,key=0x79)
        time.sleep(.65);assert api("status")["live"]["Mask"]=="black"
        control("return");wait("second",position=4349);control("stop")
        print("Tasti F8 F9 F10 e ritorno alla posizione della seconda parte OK",flush=True)
        p.update(Film="studio/Una sala al tramonto.mp4",ResumeAtMS=None,
                 Sequence=[dict(Kind="image",File=p["Opening"],Seconds=15)])
        api("studio/save",dict(Project=p,Base=api("status")["revision"]))
        control("start");wait("segment");control("extend")
        time.sleep(.55)
        child.kill();child.wait()
        child,url=launch()
        saved=api("status")["interrupted"]
        assert 70000<=saved["RemainingMS"]<=75000,saved
        control("recover");r=wait("segment");assert 69<=r["Remaining"]<=75,r
        control("stop")
        print("Residuo e variazione di durata dopo riavvio OK",flush=True)
finally:
    if child.poll() is None:child.terminate();child.wait()
