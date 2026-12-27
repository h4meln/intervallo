"""Exercise multicast and mutual TLS using isolated Windows profiles, without projecting."""
import time
from room_profiles import Room, base

center, second, third = rooms = [Room(i) for i in range(3)]
route = "rooms/discovery"


def wait(room, predicate, scan=False, seconds=17):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        data = room.api(route + ("?scan=1" if scan else ""))
        if predicate(data):
            return data
        time.sleep(.22)
    raise AssertionError((room.id, data))


def lookup(target):
    data = wait(center, lambda d: any(s["ID"] == target.id for s in d["rooms"]), True)
    ids = [s["ID"] for s in data["rooms"]]
    assert len(set(ids)) == len(ids) and center.id not in ids
    return next(s for s in data["rooms"] if s["ID"] == target.id)


def offer(target, role):
    found = lookup(target)
    body = dict(Action="start", ID=found["ID"], Pin=found["Pin"], Role=role)
    sent = center.api(route, body)["request"]
    center.api(route, body, 409)
    center.api(route, dict(Action="accept", ID=sent["ID"]), 409)
    left = wait(center, lambda d: not d["request"] or d["request"]["Digits"])
    assert left["request"], left
    right = wait(target, lambda d: d["request"])
    a, b = left["request"], right["request"]
    assert a["Digits"] == b["Digits"] and len(a["Digits"]) == 6 and a["Digits"].isdigit()
    assert a["ID"] == b["ID"] and a["Role"] == b["Role"] == role
    assert b["Incoming"] and not a["Incoming"]
    assert target.api("rooms/incoming")["request"]["ID"] == b["ID"]
    assert not center.api("rooms/incoming")["request"]
    assert not any(v["Data"]["RoomID"] == target.id for v in center.api("rooms")["rooms"])
    return b["ID"]


def result(room, state):
    return wait(room, lambda d: d["result"] and d["result"]["State"] == state)


def peer(target):
    return next((v for v in center.api("rooms")["rooms"] if v["Data"]["RoomID"] == target.id), None)


try:
    print("Profili di prova", base)
    for i, room in enumerate(rooms):
        room.start()
        look = room.api("status")["appearance"]
        look.update(Room="Regia di prova" if not i else "Sala di prova", RoomIcon=["classica","fiocco","cappello"][i])
        room.api("studio/appearance", look)
        assert not room.api(route)["visible"]
        room.api(route, dict(Action="visibility", Visible=True))
    a, b = lookup(second), lookup(third)
    assert a["Name"] == b["Name"] and a["ID"] != b["ID"]
    print("mDNS e DNS-SD reali, nessun duplicato, sale omonime distinte")
    rid = offer(second, "view")
    second.api(route,dict(Action="decline", ID=rid))
    result(center,"declined")
    second.api(route,dict(Action="accept", ID=rid),409)
    time.sleep(1.05)
    rid = offer(second,"control")
    center.api(route,dict(Action="cancel", ID=rid))
    result(second,"cancelled")
    result(center,"cancelled")
    print("Confronto delle cifre, annullamento, rifiuto e conferma tardiva OK")
    time.sleep(1.05)
    for target, role in [(second,"view"),(third,"control")]:
        rid = offer(target,role)
        target.api(route, dict(Action="accept", ID=rid))
        target.api(route, dict(Action="accept", ID=rid),409)
        if target is second:
            # Interrupt after approval, between persisting the pending grant
            # and sending the commit. The restarted coordinator must reconcile.
            wait(center, lambda d: (d["request"] or {}).get("State") == "checking")
            center.stop()
            assert second.api(route)["request"]["State"] == "checking"
            center.start()
            print("Coordinatore riavviato durante la conferma")
        result(center,"linked")
        result(target,"linked")
        assert peer(target)["Control"] == (role=="control")
        assert all(s["ID"]!=target.id for s in center.api(route+"?scan=1")["rooms"])
    print("Conferma unica, due ruoli, sale associate escluse")
    def blocked():
        center.api("rooms/"+second.id+"/control", dict(CommandID="view-test",RoomID=second.id,Version=1,
          ProjectID="sample",Revision="sample",Phase="idle",Expires=int(time.time()*1000)+12000, Command="stop"),409)
    blocked()
    center.stop()
    center.start()
    wait(center,lambda _:peer(second)["Online"] and peer(third)["Online"])
    assert center.api(route)["visible"]
    center.api("rooms",dict(Action="revoke", ID=second.id))
    time.sleep(1.3)
    assert peer(second) is None
    blocked()
    second.api("rooms",dict(Action="unlink"))
    second.api(route,dict(Action="visibility",Visible=False))
    invite=center.api("rooms",dict(Action="invite", Role="view"))
    second.api("rooms",dict(Action="join",Address="127.0.0.1:"+str(invite["port"]),Code=invite["code"]))
    wait(center,lambda _:peer(second) and peer(second)["Online"])
    blocked()
    print("Persistenza, sola lettura, revoca e codice manuale OK")
finally:
    for room in rooms:
        room.stop()
