package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestOnlyRemainingMedia(t *testing.T) {
	p := demoSequence()
	p.LeadIn = []Segment{{Kind: "image", File: "past", Seconds: 2}, {Kind: "image", File: "intro", Seconds: 3}}
	p.Sequence = []Segment{{Kind: "image", File: "opening", Seconds: 2}, {Kind: "video", File: "studio/Conto alla rovescia 3 s.mp4", Seconds: 3}}
	before := revision(p)
	for _, tc := range []struct {
		phase   string
		index   int
		command string
		cross   string
		ms      int
		files   []string
	}{
		{"lead", 1, "recover", "", 0, []string{"intro", "opening", p.Sequence[1].File, "studio/Ripresa.jpg"}},
		{"first", 0, "recover", "", 1700, []string{"opening", p.Sequence[1].File, "studio/Ripresa.jpg"}},
		{"segment", 1, "recover", "", 3000, []string{p.Sequence[1].File, "studio/Ripresa.jpg"}},
		{"holding", 1, "recover", "", 3000, []string{"studio/Ripresa.jpg"}},
		{"second", 0, "recover", "", 1700, nil},
		{"second", 0, "point", "", 6000, nil},
		{"first", 0, "point", "skip", 6000, nil},
		{"first", 0, "point", "break", 6000, []string{"opening", p.Sequence[1].File, "studio/Ripresa.jpg"}},
		{"second", 0, "restart", "", 0, []string{"past", "intro", "opening", p.Sequence[1].File, "studio/Ripresa.jpg"}},
	} {
		s := PlaybackSession{State: State{Phase: tc.phase, SegmentIndex: tc.index}, PositionMS: 1700, ResumeMS: 3000, Taken: tc.phase == "second"}
		target := 6000
		plan, ms := recoveryPlan(p, &s, Command{Command: tc.command, Cross: tc.cross, TargetMS: &target})
		var files []string
		for _, f := range plan.sources()[1:] {
			files = append(files, f.Key)
		}
		if ms != tc.ms || !slices.Equal(files, tc.files) || revision(p) != before {
			t.Fatalf("%v: %v at %d", tc, files, ms)
		}
	}
	p.Sequence = nil
	p.Opening, p.Closing, p.Loop = "first.jpg", "last.jpg", "clip.mp4"
	for _, phase := range []string{"loop", "closing"} {
		plan, _ := recoveryPlan(p, &PlaybackSession{State: State{Phase: phase}}, Command{Command: "recover"})
		if uses(plan, p.Opening) || uses(plan, p.Loop) != (phase == "loop") || !uses(plan, p.Closing) {
			t.Fatal(phase, plan.sources())
		}
	}
}

func TestRecoveryDiscardIsDurableAndTargeted(t *testing.T) {
	a := testApp(t)
	if err := a.initializeRoom(); err != nil {
		t.Fatal(err)
	}
	defer close(a.writes)
	defer close(a.audit)
	p := demoSequence()
	old := &PlaybackSession{RoomID: a.config.RoomID, SessionID: "previous", Project: p, Revision: revision(p), State: State{Phase: "second"}, PositionMS: 4000, Taken: true}
	name := filepath.Join(filepath.Dir(a.configPath), "sessione.json")
	if err := saveSession(name, old); err != nil {
		t.Fatal(err)
	}
	a.pending = old
	p.Name, p.ID = "Altro spettacolo", "second"
	if err := a.storeProject(p); err != nil {
		t.Fatal(err)
	}
	for _, c := range []Command{{Command: "start"}, {Command: "stop"}, {Command: "discard-recovery", RecoveryID: "stale"}, {Command: "discard-recovery"}} {
		if _, err := a.execute(context.Background(), c); err == nil || a.pending != old {
			t.Fatal(c, err)
		}
	}
	c := Command{Command: "discard-recovery", Version: a.version, CommandID: "discard-1", RecoveryID: old.SessionID}
	for range 2 {
		if _, err := a.execute(context.Background(), c); err != nil {
			t.Fatal(err)
		}
	}
	if a.pending != nil || a.config.Project.ID != p.ID || a.state.Phase != "idle" {
		t.Fatal("selezione o recupero incoerente")
	}
	for _, fn := range []string{name, name + ".bak"} {
		data, err := os.ReadFile(fn)
		var saved PlaybackSession
		if err != nil || json.Unmarshal(data, &saved) != nil || saved.RoomID != a.config.RoomID || saved.SessionID != "" {
			t.Fatal(fn, err, string(data))
		}
	}
}

func TestCoverNeverBlocksPreflight(t *testing.T) {
	a := testApp(t)
	p := demoSequence()
	p.ID = ""
	p.Cover = "import/assente.jpg"
	body, _ := json.Marshal(map[string]any{"Project": p})
	for _, action := range []string{"check", "save"} {
		res := call(t, a, "POST", "/api/studio/"+action, string(body), false, "")
		if res.Code != 200 {
			t.Fatal(action, res.Code, res.Body.String())
		}
	}
	res := call(t, a, "GET", "/api/studio/image?size=cover&path=import/assente.jpg", "", false, "")
	if res.Code != http.StatusTemporaryRedirect || res.Header().Get("Location") != "/static/sala.webp" {
		t.Fatal(res.Code, res.Header())
	}
	p.Sequence[0].File = p.Cover
	if a.validate(p) == nil {
		t.Fatal("immagine mancante accettata in scaletta")
	}
}

func TestForwardWaitsForDeliveredPreparation(t *testing.T) {
	id := "remote"
	h := &Coordinator{cfg: Registry{Peers: map[string]Peer{id: {Role: "control"}}}, views: map[string]RoomView{id: {Last: time.Now().UnixMilli()}}, requests: map[string]*delivery{}}
	c := Command{Command: "start", RoomID: id, Expires: time.Now().Add(400 * time.Millisecond).UnixMilli()}
	go func() {
		for i := 0; i < 60; i++ {
			h.Lock()
			d := h.requests[id]
			if d != nil {
				d.sent = true
				close(d.delivered)
			}
			h.Unlock()
			if d != nil {
				time.Sleep(650 * time.Millisecond)
				d.result <- Pulse{Data: Snapshot{RoomID: id}}
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
	}()
	s, err := h.forward(context.Background(), c)
	if err != nil || s.RoomID != id {
		t.Fatal(s.RoomID, err)
	}
	c.Expires = time.Now().Add(100 * time.Millisecond).UnixMilli()
	if _, err := h.forward(context.Background(), c); err == nil || !strings.Contains(err.Error(), "prima della consegna") {
		t.Fatal(err)
	}
}

func TestStartRejectsStateChangeDuringInspection(t *testing.T) {
	a := testApp(t)
	a.config.Project = demoSequence()
	a.version = 4
	command := Command{Command: "start", Version: 4, Revision: revision(a.config.Project)}
	probeSlot <- struct{}{}
	go func() {
		defer func() { <-probeSlot }()
		for until := time.Now().Add(3 * time.Second); time.Now().Before(until); {
			a.Lock()
			if a.starting {
				a.config.Project.Name = "Sostituito"
				a.Unlock()
				return
			}
			a.Unlock()
			time.Sleep(5 * time.Millisecond)
		}
	}()
	_, e := a.execute(context.Background(), command)
	if a.vlc != nil {
		defer a.closePlayer()
	}
	if e == nil || !strings.Contains(e.Error(), "cambiata") || a.vlc != nil {
		t.Fatal(e)
	}
}

func TestStartBeyondAdmissionWindow(t *testing.T) {
	if os.Getenv("INTERVALLO_TEST_SLOW_START") != "1" {
		t.Skip("Richiede desktop Windows libero")
	}
	a := testApp(t)
	a.config.Project = demoSequence()
	a.config.RoomID = "slow"
	a.version = 10
	c := Command{RoomID: "slow", CommandID: "avvia", Command: "start", ProjectID: a.config.Project.ID, Revision: revision(a.config.Project), Phase: "idle", Version: 10, Expires: time.Now().Add(15 * time.Second).UnixMilli()}
	probeSlot <- struct{}{}
	time.AfterFunc(15500*time.Millisecond, func() { <-probeSlot })
	start := time.Now()
	s, err := a.execute(context.Background(), c)
	if a.vlc != nil {
		defer a.closePlayer()
	}
	if err != nil || s.State.Phase != "first" || time.Now().UnixMilli() <= c.Expires {
		t.Fatal(err, s.State)
	}
	t.Log("Avvio dopo", time.Since(start))
}
