package main

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	dns "golang.org/x/net/dns/dnsmessage"
)

func sampleRoom() roomIdentity {
	return roomIdentity{ID: strings.Repeat("a", 32), Name: "Sala d’estate", Icon: "fiocco", Pin: strings.Repeat("b", 64), Port: 18766}
}

func TestDirectoryRecordsAndFiltering(t *testing.T) {
	id := sampleRoom()
	ip := net.IPv4(192, 168, 2, 12)
	var msg dns.Message
	if err := msg.Unpack(announcement(id, ip, directoryTTL)); err != nil {
		t.Fatal(err)
	}
	c, ok := parseRoom(msg, ip)
	if !ok || c.roomIdentity != id || c.address != "192.168.2.12:18766" {
		t.Fatalf("Unexpected room %+v", c)
	}
	if _, ok := parseRoom(msg, net.IPv4(192, 168, 2, 13)); ok {
		t.Fatal("mismatched origin")
	}
	msg.Truncated = true
	if _, ok := parseRoom(msg, ip); ok {
		t.Fatal("partial record")
	}
	bad := id
	bad.Name = "Sala\u202e ABC"
	if bad.valid() {
		t.Fatal("direction control in room name")
	}
	h := &Coordinator{cfg: Registry{Peers: map[string]Peer{}}}
	h.found = map[string]candidate{id.ID: c}
	now := time.Now()
	if len(h.available("ours", now)) != 1 || len(h.available(id.ID, now)) != 0 {
		t.Fatal("self filtering")
	}
	h.cfg.Peers[id.ID] = Peer{Key: "existing"}
	if len(h.available("ours", now)) != 0 {
		t.Fatal("already associated")
	}
	delete(h.cfg.Peers, id.ID)
	if err := msg.Unpack(announcement(id, ip, 0)); err != nil {
		t.Fatal(err)
	}
	bye, ok := parseRoom(msg, ip)
	h.found[id.ID] = bye
	if !ok || len(h.available("ours", time.Now())) != 0 || len(h.found) != 0 {
		t.Fatal("goodbye did not remove the room")
	}
}

func pairingTestApp(t *testing.T) *App {
	t.Helper()
	app := testApp(t)
	app.config.RoomID = strings.Repeat("c", 32)
	app.hub = &Coordinator{path: filepath.Join(t.TempDir(), "sale.json"),
		cfg: Registry{Peers: map[string]Peer{}, Visible: true}, views: map[string]RoomView{}}
	return app
}

func TestInvitationExpiryAndLocalApproval(t *testing.T) {
	app := pairingTestApp(t)
	h := app.hub
	p := &pairSession{incoming: true, digits: "012345", lastContact: time.Now().Add(-6 * time.Second),
		pairCommit: pairCommit{ID: token(32), Other: sampleRoom(), Until: time.Now().Add(time.Minute)}}
	p.offer.To = h.identity(app.config.RoomID, app.config.Appearance)
	h.pair = p
	body := `{"Action":"accept","ID":"` + p.ID + `"}`
	const path = "/api/rooms/discovery"
	if h.requestView().State != "checking" || call(t, app, "POST", path, body, false, "").Code != 409 || p.approved {
		t.Fatal("accepted during network loss")
	}
	p.lastContact = time.Now()
	for _, route := range []string{path, "/api/rooms/incoming"} {
		req := httptest.NewRequest("POST", route, strings.NewReader(body))
		req.TLS = &tls.ConnectionState{}
		w := httptest.NewRecorder()
		app.roomAPI(w, req, false)
		if w.Code != 403 || p.approved {
			t.Fatal("allowed remote operator", route)
		}
	}
	p.Until = time.Now().Add(-time.Second)
	if call(t, app, "POST", path, body, false, "").Code != 409 || h.pair != nil || h.decisions[p.ID].state != "expired" {
		t.Fatal("late approval")
	}
}

func TestPendingLinkReconciliation(t *testing.T) {
	for _, abandon := range []bool{false, true} {
		app := pairingTestApp(t)
		h := app.hub
		rec := pairCommit{ID: token(32), Key: token(32), Role: "view", Other: sampleRoom(), Until: time.Now().Add(time.Minute)}
		h.cfg.Committing = &rec
		h.pair = &pairSession{committing: true, pairCommit: rec}
		pulse := func(key string) int {
			body, _ := json.Marshal(Pulse{Data: Snapshot{RoomID: rec.Other.ID}})
			req := httptest.NewRequest("POST", "/pulse", bytes.NewReader(body))
			req.RemoteAddr = "192.168.2.12:51123"
			req.Header.Set("Authorization", key)
			w := httptest.NewRecorder()
			app.receiveRoom(w, req)
			return w.Code
		}
		if pulse("wrong") != 403 || len(h.cfg.Peers) != 0 {
			t.Fatal("unexpected promotion")
		}
		if h.requestView().CanAbandon || app.pairAction("abandon", rec.ID, "", "", false, roomIdentity{}) == nil {
			t.Fatal("early abandonment")
		}
		h.pair.Until = time.Now().Add(-time.Second)
		h.expirePair(time.Now())
		if !h.requestView().CanAbandon {
			t.Fatal("no way to abandon a stalled grant")
		}
		if abandon {
			if err := app.pairAction("abandon", rec.ID, "", "", false, roomIdentity{}); err != nil {
				t.Fatal(err)
			}
			if pulse(rec.Key) != 403 || len(h.cfg.Peers) != 0 {
				t.Fatal("late pulse revived an abandoned invitation")
			}
		} else {
			if pulse(rec.Key) != 200 || pulse(rec.Key) != 200 || len(h.cfg.Peers) != 1 || h.cfg.Peers[rec.Other.ID].Role != "view" {
				t.Fatal("lost response caused invalid association")
			}
			delete(h.cfg.Peers, rec.Other.ID)
			if pulse(rec.Key) != 403 {
				t.Fatal("revoked room was recreated")
			}
		}
		var saved Registry
		data, err := os.ReadFile(h.path)
		if err != nil || json.Unmarshal(data, &saved) != nil || saved.Committing != nil || h.pair != nil || (len(saved.Peers) == 0) != abandon {
			t.Fatal("reconciliation not persisted", err)
		}
	}
}
