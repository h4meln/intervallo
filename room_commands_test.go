package main

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCommandWakeup(t *testing.T) {
	app := pairingTestApp(t)
	h := app.hub
	id := sampleRoom().ID
	key := token(32)
	h.requests = make(map[string]*delivery)
	h.views[id] = RoomView{Online: true, Last: time.Now().UnixMilli()}
	listen := func(ctx context.Context, key string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "https://127.0.0.1/room-wait", nil).WithContext(ctx)
		r.RemoteAddr = "192.168.1.25:38888"
		r.Header.Set("X-Room-ID", id)
		r.Header.Set("Authorization", key)
		w := httptest.NewRecorder()
		h.waitRoom(w, r)
		return w
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	h.cfg.Peers[id] = Peer{Key: key, Role: "view"}
	if w := listen(ctx, key); w.Code != 403 {
		t.Fatal("read-only listener", w.Code)
	}
	h.cfg.Peers[id] = Peer{Key: key, Role: "control"}
	if w := listen(ctx, token(32)); w.Code != 403 {
		t.Fatal("wrong credential", w.Code)
	}
	startListener := func() chan *httptest.ResponseRecorder {
		done := make(chan *httptest.ResponseRecorder, 1)
		go func() { done <- listen(ctx, key) }()
		for i := 0; i < 200; i++ {
			h.Lock()
			ready := h.listeners[id] != nil
			h.Unlock()
			if ready {
				return done
			}
			time.Sleep(time.Millisecond)
		}
		t.Fatal("listener did not start")
		return done
	}
	notified := startListener()
	if w := listen(ctx, key); w.Code != 409 {
		t.Fatal("duplicate listener", w.Code)
	}
	c := Command{RoomID: id, CommandID: token(16), Command: "pause", Expires: time.Now().Add(2 * time.Second).UnixMilli()}
	cancelled, stop := context.WithCancel(ctx)
	stop()
	if _, err := h.forward(cancelled, c); err == nil {
		t.Fatal("cancelled request accepted")
	}
	done := make(chan error, 1)
	go func() { _, err := h.forward(ctx, c); done <- err }()
	w := <-notified
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != "true" {
		t.Fatal("unexpected event", w.Code, w.Body.String())
	}
	h.Lock()
	d := h.requests[id]
	h.Unlock()
	if d == nil || d.sent {
		t.Fatal("notification consumed a command")
	}
	if _, err := h.forward(ctx, c); err == nil {
		t.Fatal("two concurrent commands")
	}
	if r := call(t, app, "POST", "/api/rooms", `{"Action":"revoke","ID":"`+id+`"}`, false, ""); r.Code != 200 {
		t.Fatal(r.Code)
	}
	if err := <-done; err == nil || !strings.Contains(err.Error(), "revocata") {
		t.Fatal("revocation did not stop pending command", err)
	}
	if w := listen(ctx, key); w.Code != 403 {
		t.Fatal("revoked listener", w.Code)
	}
	h.Lock()
	h.cfg.Peers[id] = Peer{Role: "control", Key: key}
	h.Unlock()
	waiting := startListener()
	cancel()
	<-waiting
	h.Lock()
	defer h.Unlock()
	if len(h.listeners) != 0 || len(h.requests) != 0 {
		t.Fatal("pending listeners/requests after disconnect")
	}
}

func TestIncomingConfirmationCanBeAbandonedAfterTimeout(t *testing.T) {
	app := pairingTestApp(t)
	h := app.hub
	id := token(32)
	h.cfg.Link = Link{Address: "192.168.1.25:18766", PairID: id}
	h.pair = &pairSession{incoming: true, approved: true, committing: true, digits: "123456",
		pairCommit: pairCommit{ID: id, Other: sampleRoom(), Until: time.Now().Add(-time.Second)}}
	if !h.requestView().CanAbandon {
		t.Fatal("stranded invite")
	}
	if err := app.pairAction("abandon", id, "", "", false, roomIdentity{}); err != nil {
		t.Fatal(err)
	}
	if h.pair != nil || h.cfg.Link.Address != "" || h.result.State != "cancelled" {
		t.Fatal("invited room still blocked")
	}
}
