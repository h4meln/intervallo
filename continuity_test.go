package main

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func demoSequence() Project {
	return Project{ID: "film", Name: "In sala", Film: "studio/Una sala al tramonto.mp4", Cut: 4, Sequence: []Segment{{Kind: "image", File: "studio/Ripresa.jpg", Seconds: 2}}}
}
func TestCheckpointAndMigration(t *testing.T) {
	app := testApp(t)
	p := demoSequence()
	p.ResumeAtMS = new(int)
	if e := app.storeProject(p); e != nil {
		t.Fatal(e)
	}
	if e := app.initializeRoom(); e != nil {
		t.Fatal(e)
	}
	if _, e := os.Stat(app.configPath + ".pre-0.11"); e != nil {
		t.Fatal(e)
	}
	old := PlaybackSession{RoomID: app.config.RoomID, SessionID: "123", Revision: revision(p), Project: p, State: State{Phase: "second", Paused: true}, PositionMS: 4354000, Taken: true}
	name := filepath.Join(filepath.Dir(app.configPath), "sessione.json")
	if e := saveSession(name, &old); e != nil {
		t.Fatal(e)
	}
	if e := saveSession(name, &old); e != nil {
		t.Fatal(e)
	}
	_ = os.WriteFile(name, []byte("{"), 0600)
	next := &App{configPath: app.configPath}
	if e := next.restoreConfig(); e != nil {
		t.Fatal(e)
	}
	if e := next.initializeRoom(); e != nil {
		t.Fatal(e)
	}
	s := next.pending
	if s == nil || s.PositionMS != 4354000 || !s.Taken || !s.State.Paused || s.Project.ResumeAtMS == nil || s.Project.resume() != 0 {
		t.Fatal("recupero da copia precedente", s)
	}
	close(app.audit)
	close(app.writes)
	close(next.audit)
	close(next.writes)
}
func TestPreflightRefusesDisguisedMedia(t *testing.T) {
	app := testApp(t)
	dir := t.TempDir()
	app.config.Roots = []string{dir}
	for _, f := range []string{"fake.jpg", "truncated.mp4"} {
		if err := os.WriteFile(filepath.Join(dir, f), []byte("this is not a film"), 0600); err != nil {
			t.Fatal(err)
		}
		p := demoSequence()
		p.Sequence[0] = Segment{Kind: mediaKind(f), File: "0/" + f, Seconds: 3}
		b, _ := json.Marshal(map[string]any{"Project": p})
		for _, action := range []string{"check", "save"} {
			res := call(t, app, "POST", "/api/studio/"+action, string(b), false, "")
			if res.Code != 400 || !strings.Contains(res.Body.String(), f) || !strings.Contains(res.Body.String(), "Sostituisci") {
				t.Fatal(res.Code, res.Body.String())
			}
		}
	}
	if _, err := chooseDisplay("missing-display"); err == nil {
		t.Fatal("schermo mancante accettato")
	}
}
func TestParallelArchiveAndTemplates(t *testing.T) {
	app := testApp(t)
	a := demoSequence()
	if err := app.storeProject(a); err != nil {
		t.Fatal(err)
	}
	app.state = State{Phase: "first", Position: 1}
	app.active = &PlaybackSession{Project: a, Revision: revision(a)}
	b := a
	b.Name = "B"
	b.ID = ""
	b.BreakMode = "none"
	b.Cut = 0
	raw, _ := json.Marshal(map[string]any{"Project": b, "ArchiveOnly": true})
	r := call(t, app, "POST", "/api/studio/save", string(raw), true, app.pin)
	if r.Code != 200 || app.config.Project.ID != a.ID || app.show().Name != a.Name || app.state.Position != 1 || len(app.config.Library) != 2 {
		t.Fatal(r.Code, r.Body.String())
	}
	if call(t, app, "POST", "/api/assets", `{"Action":"hide","File":"studio/Ripresa.jpg"}`, false, "").Code != 409 {
		t.Fatal("file attivo non protetto")
	}
	raw, _ = json.Marshal(map[string]any{"Action": "template", "Template": Template{Name: "Serata", Sequence: a.Sequence}})
	if r = call(t, app, "POST", "/api/assets", string(raw), false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	a.Sequence[0].Seconds = 6
	if app.config.Templates[0].Sequence[0].Seconds != 2 {
		t.Fatal("il modello condivide la scaletta")
	}
	app.state = State{Phase: "error", Error: "prima"}
	app.active = nil
	id := app.config.Library[1].ID
	r = call(t, app, "POST", "/api/studio/select", fmt.Sprintf(`{"ID":%q}`, id), false, "")
	if r.Code != 200 || app.state.Error != "" || app.state.Phase != "idle" {
		t.Fatal(app.state)
	}
}
func TestRehearsalKeepsTheOriginal(t *testing.T) {
	p := demoSequence()
	p.BreakMode = "manual"
	p.LeadIn = []Segment{{Kind: "video", Seconds: 90}}
	p.Sequence[0].Seconds = 0
	before := revision(p)
	q := rehearsal(p, 15000)
	if !q.AutoResume || q.LeadIn[0].Seconds != 3 || q.Sequence[0].Seconds != 2 || q.cutMS() != 5000 || before != revision(p) {
		t.Fatal(q)
	}
}
func TestCommandExpiryAndTick(t *testing.T) {
	app := testApp(t)
	app.config.Project = demoSequence()
	app.config.RoomID = token(16)
	app.version = 31
	app.state = State{Phase: "segment"}
	app.deadline = time.Now().Add(time.Second)
	c := Command{Command: "extend", RoomID: app.config.RoomID, CommandID: "x", Version: 31, Expires: time.Now().Add(time.Minute).UnixMilli()}
	if _, e := app.execute(context.Background(), c); e != nil {
		t.Fatal(e)
	}
	until := app.deadline
	if _, e := app.execute(context.Background(), c); e != nil || !until.Equal(app.deadline) {
		t.Fatal("ripetizione", e)
	}
	c.CommandID = "y"
	if _, e := app.execute(context.Background(), c); e == nil {
		t.Fatal("versione superata")
	}
	c.CommandID = "z"
	c.Expires = 1
	c.Version = app.version
	if _, e := app.execute(context.Background(), c); e == nil {
		t.Fatal("comando scaduto")
	}
	a, b := app.snapshot(), app.snapshot()
	if a.Version != b.Version || a.Sequence >= b.Sequence {
		t.Fatal("contatori non indipendenti")
	}
}
func TestThreeRoomsTLS(t *testing.T) {
	center := testApp(t)
	center.config.RoomID = token(16)
	dir := filepath.Dir(center.configPath)
	center.startCoordinator(dir)
	defer close(center.quit)
	cert, err := roomCertificate(filepath.Join(dir, "cert"))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(http.HandlerFunc(center.receiveRoom))
	srv.TLS = &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13}
	srv.StartTLS()
	defer srv.Close()
	h := center.hub
	var second *App
	var rooms []*App
	var secondLink Link
	for i := 1; i <= 2; i++ {
		a := testApp(t)
		a.config.RoomID = token(16)
		a.config.Project = demoSequence()
		a.liveReel = testReel(t, byte(i*90))
		rooms = append(rooms, a)
		a.version = 1
		a.state = State{Phase: "segment"}
		a.deadline = time.Now().Add(time.Second)
		a.active = &PlaybackSession{Project: a.config.Project, Revision: revision(a.config.Project), SessionID: token(16)}
		a.startCoordinator(filepath.Dir(a.configPath))
		defer close(a.quit)
		h.Lock()
		h.invite = token(16)
		h.expires = time.Now().Add(time.Minute)
		h.role = "control"
		if i == 2 {
			h.role = "view"
		}
		link := Link{Address: strings.TrimPrefix(srv.URL, "https://"), Pin: fmt.Sprintf("%x", sha256.Sum256(cert.Certificate[0])), Secret: h.invite}
		h.Unlock()
		var peer Peer
		if e := transmit(roomClient(link), link, "/join", Pulse{Data: a.localView()}, &peer); e != nil {
			t.Fatal(e)
		}
		link.Secret = peer.Key
		link.Role = peer.Role
		a.hub.Lock()
		a.hub.cfg.Link = link
		a.hub.Unlock()
		a.hub.notify()
		if i == 1 {
			second = a
			secondLink = link
		}
	}
	for i := 0; i < 80; i++ {
		h.Lock()
		n := len(h.reels)
		h.Unlock()
		if n == 2 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	h.Lock()
	n := len(h.views)
	h.Unlock()
	if n != 2 {
		t.Fatal("mancano le sale", n)
	}
	snap := second.localView()
	for i, peer := range rooms {
		view := peer.localView()
		res := call(t, center, "GET", "/api/studio/reel?room="+view.RoomID+"&session="+view.SessionID, "", false, "")
		if res.Code != 200 || string(res.Body.Bytes()) != string(peer.liveReel) {
			t.Fatal("wrong TLS filmstrip", i, res.Code)
		}
	}
	c := Command{CommandID: token(8), Command: "extend", RoomID: snap.RoomID, SessionID: snap.SessionID, Version: snap.Version, Revision: snap.Revision, ProjectID: snap.Project.ID, Phase: "segment", Expires: time.Now().Add(10 * time.Second).UnixMilli()}
	for range 2 {
		if _, e := h.forward(context.Background(), c); e != nil {
			t.Fatal(e)
		}
	}
	if second.localView().Version != 2 {
		t.Fatal("eseguito due volte")
	}
	second.hub.Lock()
	second.hub.cfg.Link = Link{}
	second.hub.Unlock()
	h.Lock()
	v := h.views[snap.RoomID]
	v.Last = 0
	h.views[snap.RoomID] = v
	h.Unlock()
	if _, e := h.forward(context.Background(), c); e == nil {
		t.Fatal("inoltro con sala scollegata")
	}
	h.Lock()
	delete(h.cfg.Peers, snap.RoomID)
	h.Unlock()
	if e := transmit(roomClient(secondLink), secondLink, "/pulse", Pulse{Data: snap}, &Command{}); e == nil {
		t.Fatal("revoca inefficace")
	}
}
