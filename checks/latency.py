"""Measure command round trips through two real regie without opening a screen."""
from statistics import median
import os
import time
from room_profiles import Room

center, target = Room(0), Room(1)
try:
    center.start()
    target.start()
    target.api("studio/demo", {})
    invitation = center.api("rooms", {"Action":"invite", "Role":"control"})
    target.api("rooms", {"Action":"join", "Code":invitation["code"],
                        "Address":"127.0.0.1:" + str(invitation["port"])})
    route = "rooms/" + target.id + "/control"
    elapsed = []
    for i in range(12):
        time.sleep((.17, .45, .08, .27)[i % 4])
        view = next(v for v in center.api("rooms")["rooms"] if v["Data"]["RoomID"] == target.id)
        assert view["Online"] and view["Control"]
        s = view["Data"]
        c = dict(RoomID=target.id, ProjectID=s["project"]["ID"], Phase="idle",
                 Version=s["Version"], Revision=s["Revision"], CommandID="latency-"+str(i),
                 Command="stop" if i%2 else "next", Expires=int(time.time()*1000)+12000)
        before = time.perf_counter()
        response = center.api(route, c, 200 if i%2 else 409)
        elapsed.append(round(1000*(time.perf_counter()-before)))
        if i%2:
            assert response["state"]["Phase"]=="idle" and response["Version"]==s["Version"]+1
        else:
            assert "Nessun elemento" in response["error"], response
    print("Round trips in ms", elapsed, "median",median(elapsed),"max",max(elapsed))
    if os.getenv("INTERVALLO_CHECK_LATENCY"):
        assert median(elapsed) < 200 and max(elapsed) < 900
    center.api("rooms",dict(Action="revoke",ID=target.id))
    center.api(route,c,409)
finally:
    target.stop()
    center.stop()
