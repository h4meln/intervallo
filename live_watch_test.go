package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

// Simulate an automatic change while the operator still sees the previous slate.
func TestLateNextUpdatesOnlyTheSameRundown(t *testing.T) {
	a := pairingTestApp(t)
	p := demoSequence()
	p.Sequence = append(p.Sequence, Segment{Kind: "video", File: "import/clip.mp4", Seconds: 548})
	a.active = &PlaybackSession{Project: p, Revision: revision(p), SessionID: token(16)}
	a.state = State{Phase: "segment", SegmentIndex: 1}
	a.version = 5
	c := Command{Command: "next", RoomID: a.config.RoomID, ProjectID: p.ID, Revision: a.active.Revision, SessionID: a.active.SessionID, Phase: "segment", SegmentIndex: new(int), Version: 4, Expires: time.Now().Add(15 * time.Second).UnixMilli()}
	check := func(path string, cmd Command, advanced bool) {
		t.Helper()
		cmd.CommandID = token(16)
		data, _ := json.Marshal(cmd)
		w := call(t, a, "POST", path, string(data), false, "")
		var reply struct {
			Code, Error string
			Live        *Snapshot
		}
		if w.Code != 409 || json.Unmarshal(w.Body.Bytes(), &reply) != nil || reply.Error == "" || a.version != 5 || a.state.SegmentIndex != 1 {
			t.Fatalf("unexpected result for %s: %d %s", path, w.Code, w.Body.String())
		}
		if advanced {
			if reply.Code != "step_advanced" || reply.Live == nil || reply.Live.Version != 5 || reply.Live.State.SegmentIndex != 1 {
				t.Fatal("missing updated view", w.Body.String())
			}
		} else if reply.Code != "" || reply.Live != nil {
			t.Fatal("unrelated conflict treated as an advance", cmd)
		}
	}
	const local = "/api/control"
	check(local, c, true)
	check("/api/rooms/"+a.config.RoomID+"/control", c, true)
	for _, change := range []func(*Command){
		func(c *Command) { c.SessionID = "different" },
		func(c *Command) { c.Revision = "changed" },
		func(c *Command) { c.ProjectID = "different" },
		func(c *Command) { c.Command = "stop" },
		func(c *Command) { c.Phase = "lead" },
		func(c *Command) { c.Expires = 1 },
		func(c *Command) { c.SegmentIndex = &a.state.SegmentIndex },
	} {
		other := c
		change(&other)
		check(local, other, false)
	}
	a.mask = "black"
	check(local, c, false)
}

func TestLiveWatch(t *testing.T) {
	for _, name := range []string{"local", "remote", "cancel", "already changed"} {
		t.Run(name, func(t *testing.T) {
			a := pairingTestApp(t)
			a.version = 9
			id := a.config.RoomID
			remote := name == "remote"
			h := a.hub
			if remote {
				id = sampleRoom().ID
				h.views[id] = RoomView{Data: Snapshot{RoomID: id, Version: 9}, Last: time.Now().UnixMilli()}
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			req := httptest.NewRequest("GET", "/api/status", nil).WithContext(ctx)
			req.Header.Set("X-Intervallo-Room", id)
			req.Header.Set("X-Intervallo-Version", "9")
			if name == "already changed" {
				req.Header.Set("X-Intervallo-Version", "8")
			}
			done := make(chan struct{})
			go func() { a.watchLive(req, remote); close(done) }()
			if name != "already changed" {
				until := time.Now().Add(livePoll / 2)
				for {
					a.Lock()
					subscribed := a.liveSignal != nil
					a.Unlock()
					if remote {
						h.Lock()
						subscribed = h.liveSignals[id] != nil
						h.Unlock()
					}
					if subscribed {
						break
					}
					if time.Now().After(until) {
						t.Fatal("no subscriber")
					}
					time.Sleep(time.Millisecond)
				}
				select {
				case <-done:
					t.Fatal("returned before change")
				default:
				}
				switch name {
				case "remote":
					h.Lock()
					h.signalObservers(id)
					h.Unlock()
				case "cancel":
					cancel()
				default:
					a.Lock()
					a.advanceVersion()
					a.Unlock()
				}
			}
			select {
			case <-done:
			case <-time.After(livePoll / 2):
				t.Fatal("missed transition")
			}
		})
	}
}

// Keep the window's completion signal pending, then the recovery file flush.
// Both are allowed to take time without blocking snapshots or a room pulse.
func TestStatusDuringSlowStop(t *testing.T) {
	a := pairingTestApp(t)
	p := demoSequence()
	a.config.Project = p
	a.version = 23
	a.state = State{Phase: "first", Paused: true}
	a.active = &PlaybackSession{RoomID: a.config.RoomID, Project: p, Revision: revision(p), SessionID: token(16)}
	released := make(chan struct{})
	a.vlc = &Player{active: -1, screen: &Screen{done: released}}
	a.writes = make(chan *PlaybackSession, 1)
	signal := a.liveSignal.subscribe()
	stopped := make(chan Snapshot, 1)
	go func() {
		s, err := a.execute(context.Background(), Command{Command: "stop", CommandID: "one", Version: 23})
		if err != nil {
			t.Error(err)
		}
		stopped <- s
	}()
	select {
	case <-signal:
	case <-time.After(time.Second):
		close(released)
		t.Fatal("no closing notification")
	}
	check := func() {
		t.Helper()
		live := a.localView()
		if !live.Finishing || !live.Protected || !live.State.Paused || live.Version != 23 {
			t.Fatal("inconsistent closing state", live.State)
		}
		for _, cmd := range []string{"stop", "start", "play"} {
			if _, err := a.execute(context.Background(), Command{Command: cmd}); err == nil {
				t.Fatal("command allowed during stop", cmd)
			}
		}
	}
	check()
	close(released)
	select {
	case s := <-a.writes:
		check()
		close(s.flushed)
	case <-time.After(time.Second):
		t.Fatal("missing recovery flush")
	}
	select {
	case live := <-stopped:
		if live.State.Phase != "idle" || live.Finishing || live.Protected || live.SessionID != "" || live.Version != 24 {
			t.Fatal("did not return to idle", live.State)
		}
	case <-time.After(time.Second):
		t.Fatal("stop blocked")
	}
}
