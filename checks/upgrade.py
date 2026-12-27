"""Check a V2 profile and recovery from an interrupted configuration write."""
from pathlib import Path
import json, os, shutil, subprocess, tempfile, urllib.request
root=Path(__file__).resolve().parents[1]
profile=Path(tempfile.mkdtemp(prefix="intervallo-upgrade-"))
directory=profile/"Intervallo"
directory.mkdir()
filename=directory/"progetto.json"
# Use exactly the fields emitted by the earlier release.
project=dict(Name="Proiezione precedente",Film="0/sala.mp4",Cut=7,Opening="0/intervallo.jpg",Loop="0/sala.mp4",Closing="0/ripresa.jpg",OpeningSeconds=1,LoopSeconds=4,ResumeSeconds=0)
draft=dict(Name="Bozza precedente",ID="b"*32,DraftStep="film",Cut=0)
source={"Roots":[str(root/"media")],"Project":project,"Library":[draft],
        "Linked":{"linked/old/sala.mp4":str(root/"media"/"sala.mp4")},
        "Devices":{"f"*64:-1},"DeviceNames":{"f"*64:"Telefono"}}
filename.write_text(json.dumps(source),encoding="utf-8")
exe=profile/"Intervallo.exe"
shutil.copy2(root/os.environ.get("INTERVALLO_TEST_BINARY","Intervallo.exe"),exe)
env=os.environ|{"APPDATA":str(profile),"INTERVALLO_NO_BROWSER":"1"}
client=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def launch():
    child=subprocess.Popen([str(exe)],env=env,stdout=subprocess.PIPE,text=True)
    lines=[child.stdout.readline().strip() for _ in range(5)]
    return child,lines[1].split()[-1]
def api(route,data=None):
    req=urllib.request.Request(url+"/api/"+route,data=None if data is None else json.dumps(data).encode(),headers={"Content-Type":"application/json","Origin":url,"X-Intervallo":"1"})
    with client.open(req,timeout=12) as res:return json.load(res)
child,url=launch()
try:
    state=api("status")
    assert state["live"]["Sound"]["Courtesy"]==""
    for key,value in project.items():assert state["project"][key]==value
    assert state["project"]["ID"] and len(api("studio/library"))==2
    assert json.loads((directory/"progetto.json.pre-0.11").read_text(encoding="utf-8"))==source
    migrated=json.loads(filename.read_text(encoding="utf-8"))
    room_id=state["live"]["RoomID"]
    assert migrated["RoomID"]==room_id and migrated["Linked"]==source["Linked"]
    assert migrated["Devices"]==source["Devices"] and api("studio/library")[0]["DraftStep"]=="film"
    assert api("studio/check",{"Project":state["project"]})["length"]==18
    look=state["appearance"];assert look["RoomIcon"]=="classica";look["RoomIcon"]="fiocco";look["Room"]="Sala di ripresa";api("studio/appearance",look)
    api("studio/demo",{})
    assert len(api("studio/library"))==3
finally:
    child.terminate();child.wait()
filename.write_text('{"interrotto"',encoding="utf-8")
child,url=launch()
try:
    restored=api("status")
    assert restored["live"]["RoomID"]==room_id
    assert restored["recovery"] and restored["appearance"]["Room"]=="Sala di ripresa" and restored["appearance"]["RoomIcon"]=="fiocco"
    assert restored["project"]["Film"]==project["Film"]
    print("Configurazione V2, lettura cartelle, verifica media e recupero dopo scrittura interrotta OK")
    output=api("sound")["output"]
    api("sound",dict(Action="save",Output=dict(output,Courtesy="Grazie",UseCourtesy=True)))
    api("sound",dict(Action="save",Output=dict(output,Courtesy="",UseCourtesy=True)))
finally:
    child.terminate();child.wait()
child,url=launch()
try:
    output=api("sound")["output"]
    assert output["Courtesy"]=="" and not output["UseCourtesy"]
    print("Messaggio vuoto conservato dopo il riavvio OK")
finally:
    child.terminate();child.wait()
