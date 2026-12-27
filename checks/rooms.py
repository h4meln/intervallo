"""Three independent Intervallo processes on one Windows PC, with disposable profiles."""
import time
from room_profiles import Room

center, second, third = rooms = [Room(i) for i in range(3)]


def wait_view(room, online=True):
    for _ in range(80):
        for v in center.api("rooms")["rooms"]:
            if v["Data"]["RoomID"] == room.id and v["Online"] == online:
                return v["Data"]
        time.sleep(0.15)
    raise AssertionError(("stato sala scaduto", room.id, online))


try:
    for i, room in enumerate(rooms):
        room.start()
        room.api("studio/demo", {})
        look = room.api("status")["appearance"]
        look["Room"] = f"Sala {i+1}"
        room.api("studio/appearance", look)
    assert len({r.id for r in rooms}) == 3
    for room, role in [(second,"control"),(third,"view")]:
        invite = center.api("rooms", {"Action": "invite", "Role": role})
        room.api("rooms", {"Action": "join", "Code": invite["code"],
                            "Address": "127.0.0.1:" + str(invite["port"])})
        wait_view(room)
    center.api("rooms", {"Action": "icon", "ID": center.id, "Icon": "fiocco"})
    assert center.api("status")["appearance"]["RoomIcon"] == "fiocco"
    center.api("rooms", {"Action": "icon", "ID": second.id, "Icon": "foulard"})
    center.api("rooms", {"Action": "icon", "ID": second.id, "Icon": "unknown"}, 400)
    assert wait_view(second)["appearance"]["RoomIcon"] == "foulard"
    assert second.api("status")["appearance"]["RoomIcon"] == "classica"
    status = second.api("status")
    project = status["project"]
    project["LeadIn"] = [dict(Kind="image", File=project["Opening"], Seconds=90),
                         dict(Kind="image", File=project["Closing"], Seconds=90)]
    second.api("studio/save", {"Project": project, "Base": status["revision"]})
    second.api("control", {"Command":"start"})
    for _ in range(35):
        state = wait_view(second)
        if state["state"]["Phase"]=="lead":break
        time.sleep(.2)
    assert state["state"]["Phase"]=="lead"
    command = {k:state[k] for k in ("RoomID","SessionID","Version","Revision")}
    command.update(CommandID="advance-1", Command="next", Phase="lead", SegmentIndex=0,
                   ProjectID=project["ID"], Expires=state["Timestamp"]+14000)
    path = "rooms/"+second.id+"/control"
    for _ in range(2):
        result = center.api(path,command)
        assert result["state"]["SegmentIndex"]==1 and result["state"]["Phase"]=="lead"
    bad=command|dict(RoomID=third.id,CommandID="wrong-room")
    center.api("rooms/"+third.id+"/control",bad,409)
    assert third.api("status")["state"]["Phase"]=="idle"
    print("Tre profili, due ruoli, avanzamento duplicato applicato una sola volta.",flush=True)
    identity=center.id
    center.stop()
    before = second.api("status")["state"]["Remaining"]
    time.sleep(2)
    assert second.api("status")["state"]["Remaining"]<before
    center.start()
    assert center.id==identity
    assert wait_view(second)["state"]["SegmentIndex"]==1
    assert wait_view(second)["appearance"]["RoomIcon"] == "foulard"
    center.api("rooms", {"Action": "icon", "ID": second.id, "Icon": ""})
    assert wait_view(second)["appearance"]["RoomIcon"] == "classica"
    print("Immagini locali e del coordinatore, persistenza e ripristino verificati.", flush=True)
    second.stop()
    wait_view(second, False)
    second.start()
    state = wait_view(second)
    saved = state["Interrupted"]
    assert saved["State"]["Phase"] == "lead"
    def remote(cmd, name, **extra):
        state = wait_view(second)
        payload = {k: state[k] for k in ("RoomID", "SessionID", "Version", "Revision")}
        payload.update(CommandID=name, Command=cmd, Phase=state["state"]["Phase"],
                       ProjectID=state["project"]["ID"], Expires=state["Timestamp"]+15000, **extra)
        return center.api(path, payload)

    cleared = remote("discard-recovery", "discard-01", RecoveryID=saved["SessionID"])
    assert not cleared.get("Interrupted") and not second.api("status")["interrupted"]
    assert remote("start", "start-02")["state"]["Phase"] == "lead"
    assert remote("next", "advance-02", SegmentIndex=0)["state"]["SegmentIndex"] == 1
    print("Abbandono e nuovo avvio via coordinatore verificati.", flush=True)
    third.stop()
    wait_view(third,False)
    center.api("rooms", {"Action":"revoke","ID":second.id})
    time.sleep(2)
    assert not any(v["Data"]["RoomID"]==second.id for v in center.api("rooms")["rooms"])
    assert second.api("status")["state"]["SegmentIndex"]==1
    second.api("control",{"Command":"stop"})
    print("Riavvio del coordinatore, timer locale, sala offline e revoca verificati.")
finally:
    for room in rooms:
        room.stop()
