package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Optional real LibVLC exercise. Keep the parent window hidden, all audio muted,
// and all files in the disposable test profile.
func TestEarlyBreakTiming(t *testing.T) {
	if os.Getenv("INTERVALLO_TEST_LIVE_TIMING") == "" {
		t.Skip("requires LibVLC 3 x64")
	}
	a := testApp(t)
	p := demoSequence()
	a.config.RoomID = token(16)
	p.Cut = 12
	p.LeadIn = []Segment{{Kind: "image", File: "studio/Intervallo.jpg", Advance: "manual"}}
	file, err := a.resolve(p.Film)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(a.importDir, 0700); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(a.importDir, "clip.mp4"), b, 0600); err != nil {
		t.Fatal(err)
	}
	p.Sequence = []Segment{
		{Kind: "image", File: "studio/Intervallo.jpg", Advance: "auto", Seconds: 5},
		{Kind: "video", File: "import/clip.mp4", Advance: "auto", Seconds: 548},
		{Kind: "image", File: "studio/Ripresa.jpg", Advance: "manual"},
	}
	a.config.Project = p
	sound := SoundSettings{Mute: true}
	for i, full := range []bool{false, true, false, true} {
		start := time.Now()
		report := a.catalog().inspect(context.Background(), p, "", sound, false)
		if report.Error != "" {
			t.Fatal(report.Error)
		}
		inspection := time.Since(start)
		v, err := launchPlayer("", true, "classica")
		if err != nil {
			t.Fatal(err)
		}
		v.screen.shown = true
		a.vlc = v
		defer a.closePlayer()
		a.duration = report.Millis
		a.full = full
		a.active = &PlaybackSession{Project: p, Revision: revision(p), SessionID: token(16), Sound: sound}
		if full {
			a.active.Project = rehearsal(p, a.duration)
		}
		v.setup(p, sound)
		a.state = State{Rehearsal: true}
		if err = a.leadIn(0); err != nil {
			t.Fatal(err)
		}
		t.Log("full", full, "inspection", inspection.Round(time.Millisecond), "total to first slate", time.Since(start).Round(time.Millisecond))
		send := func(c Command) Snapshot {
			t.Helper()
			s, err := a.execute(context.Background(), c)
			if err != nil {
				t.Fatal(c.Command, err)
			}
			return s
		}
		command := func(s Snapshot, name string) Command {
			return Command{Command: name, CommandID: token(16), RoomID: s.RoomID, ProjectID: p.ID, Revision: s.Revision, SessionID: s.SessionID, Version: s.Version, Phase: s.State.Phase, SegmentIndex: &s.State.SegmentIndex, Expires: time.Now().Add(15 * time.Second).UnixMilli()}
		}
		stop := func(s Snapshot) {
			t.Helper()
			started := time.Now()
			closed := send(command(s, "stop"))
			t.Log("stop", s.State.Phase, "paused", s.State.Paused, time.Since(started).Round(time.Millisecond))
			if closed.Protected || closed.Finishing || closed.SessionID != "" || a.vlc != nil {
				t.Fatal("stop did not release the session")
			}
		}
		if full {
			stop(a.snapshot())
			continue
		}
		movie := send(command(a.snapshot(), "next"))
		if i == 0 {
			paused := send(command(movie, "pause"))
			if !paused.State.Paused {
				t.Fatal("expected paused film")
			}
			stop(paused)
			continue
		}
		slate := send(command(movie, "break"))
		if !slate.Early || slate.State.Phase != "segment" {
			t.Fatal(slate.State)
		}
		video := send(command(slate, "next"))
		end := send(command(video, "next"))
		if video.State.SegmentIndex != 1 || end.State.Phase != "holding" || end.State.SegmentIndex != 2 {
			t.Fatal(video.State, end.State)
		}
		movie = send(command(end, "undo"))
		slate = send(command(movie, "break"))
		late := command(slate, "next")
		for until := time.Now().Add(9 * time.Second); a.state.SegmentIndex == 0 && time.Now().Before(until); {
			time.Sleep(100 * time.Millisecond)
			before := a.state
			if err = tickPlayerForTest(a); err != nil {
				t.Fatal(err)
			}
			if a.state.SegmentIndex != before.SegmentIndex {
				a.changed()
			}
		}
		current, err := a.execute(context.Background(), late)
		t.Log("late command", err)
		if err == nil || current.State.SegmentIndex != 1 {
			t.Fatal("stale skip applied to video")
		}
		end = send(command(current, "next"))
		if end.State.Phase != "holding" {
			t.Fatal("fresh skip rejected", end.State)
		}
		stop(end)
	}
}
