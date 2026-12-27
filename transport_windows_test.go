package main

import (
	"context"
	"os"
	"testing"
	"time"
)

// The player loop holds the app lock across each tick. A tick that ends
// the show temporarily releases it during player teardown.
func tickPlayerForTest(app *App) error {
	app.Lock()
	defer app.Unlock()
	return app.tick()
}

// Use real LibVLC and two child video surfaces, keeping the parent hidden.
func TestManualSlateToFilm(t *testing.T) {
	if os.Getenv("INTERVALLO_TEST_SLATE") == "" {
		t.Skip("requires LibVLC 3 x64")
	}
	app := testApp(t)
	p := demoSequence()
	p.LeadIn = []Segment{{Kind: "image", File: "studio/Intervallo.jpg", Advance: "manual"}}
	app.config.Project = p
	app.config.RoomID = token(16)
	for _, hold := range []int{0, 1100, 2300, 6400} {
		v, err := launchPlayer("", true, "classica")
		if err != nil {
			t.Fatal(err)
		}
		v.screen.shown = true
		app.vlc = v
		v.setup(p, SoundSettings{Mute: true})
		app.state = State{Rehearsal: true}
		if err = app.leadIn(0); err != nil {
			app.closePlayer()
			t.Fatal(err)
		}
		next := v.players[1-v.active]
		for i := 0; i < hold; i += 250 {
			time.Sleep(250 * time.Millisecond)
			if err = tickPlayerForTest(app); err != nil {
				app.closePlayer()
				t.Fatal(err)
			}
		}
		if hold > 0 && (v.engine.call("media_player_get_state", next) != 4 || v.engine.call("media_player_has_vout", next) == 0 || v.engine.call("audio_get_mute", next) == 0 || v.active != 0) {
			app.closePlayer()
			t.Fatal("expected paused, muted standby behind the image")
		}
		if app.state.Phase != "lead" || !app.state.Manual {
			app.closePlayer()
			t.Fatal(err, app.state)
		}
		c := Command{Command: "next", CommandID: token(16), Phase: "lead", RoomID: app.config.RoomID}
		start := time.Now()
		result, err := app.execute(context.Background(), c)
		elapsed := time.Since(start)
		t.Log("From manual slate to film", elapsed, "after holding", hold, "ms")
		if err != nil || result.State.Phase != "first" {
			app.closePlayer()
			t.Fatal(result.State, err)
		}
		again, err := app.execute(context.Background(), c)
		if err != nil || again.Version != result.Version {
			app.closePlayer()
			t.Fatal("duplicate command", err)
		}
		time.Sleep(500 * time.Millisecond)
		status, err := v.status()
		t.Log("position after half a second", status)
		app.closePlayer()
		if err != nil || status.State != "playing" || status.TimeMS > 1100 {
			t.Fatal(status, err)
		}
	}
}

func TestAfterFilmPlayback(t *testing.T) {
	if os.Getenv("INTERVALLO_TEST_SLATE") == "" {
		t.Skip("requires LibVLC 3 x64")
	}
	for _, phase := range []string{"first", "second", "stop"} {
		t.Run(phase, func(t *testing.T) {
			app := testApp(t)
			p := demoSequence()
			p.LeadOut = []Segment{
				{Kind: "image", File: "studio/Intervallo.jpg", Advance: "manual", MinWait: 1},
				{Kind: "video", File: "studio/Una sala al tramonto.mp4", Seconds: 1, Advance: "auto"},
				{Kind: "image", File: "studio/Ripresa.jpg", Advance: "manual", MaxWait: 2},
			}
			if phase != "second" {
				p.BreakMode = "none"
			}
			app.config.Project = p
			app.config.RoomID = token(16)
			v, err := launchPlayer("", true, "classica")
			if err != nil {
				t.Fatal(err)
			}
			v.screen.shown = true
			app.vlc = v
			defer app.closePlayer()
			v.setup(p, SoundSettings{Mute: true})
			app.active = &PlaybackSession{RoomID: app.config.RoomID, Project: p, Revision: revision(p), SessionID: token(16)}
			app.duration = 18000
			app.taken = phase == "second"
			if phase == "stop" {
				if err = app.enter("first", p.Film, 0, 0); err != nil {
					t.Fatal(err)
				}
				if _, err = app.execute(context.Background(), Command{Command: "stop"}); err != nil || app.state.Phase != "idle" || app.vlc != nil {
					t.Fatal("stop started the closing credits", err)
				}
				return
			}
			if err = app.enter(phase, p.Film, 15750, 0); err != nil {
				t.Fatal(err)
			}
			wait := func(phase string, i int) {
				t.Helper()
				for until := time.Now().Add(8 * time.Second); time.Now().Before(until); {
					if app.state.Phase == phase && app.state.SegmentIndex == i {
						return
					}
					if app.vlc == nil {
						break
					}
					if err = tickPlayerForTest(app); err != nil {
						t.Fatal(err)
					}
					time.Sleep(90 * time.Millisecond)
				}
				t.Fatal("did not reach", phase, i, app.state)
			}
			wait("outro", 0)
			app.changed()
			if _, err = app.execute(context.Background(), Command{Command: "next"}); err == nil || app.state.Phase != "outro" {
				t.Fatal("minimum wait skipped")
			}
			saved := *app.active
			if !saved.valid() || saved.State.Phase != "outro" {
				t.Fatal("invalid outro checkpoint")
			}
			if _, err = app.execute(context.Background(), Command{Command: "black"}); err != nil {
				t.Fatal(err)
			}
			res, err := app.execute(context.Background(), Command{Command: "return", Phase: "outro"})
			if err != nil || !res.AfterFilm || res.State.Phase != "outro" || res.Mask != "" {
				t.Fatal("blackout replayed the movie", err, res.State)
			}
			time.Sleep(1150 * time.Millisecond)
			if err = tickPlayerForTest(app); err != nil {
				t.Fatal(err)
			}
			c := Command{Command: "next", CommandID: token(16), Phase: "outro", Version: app.version}
			if _, err = app.execute(context.Background(), c); err != nil {
				t.Fatal(err)
			}
			wait("outro", 1)
			if _, err = app.execute(context.Background(), c); err != nil || app.state.SegmentIndex != 1 {
				t.Fatal("duplicate command skipped a clip")
			}
			wait("outro", 2)
			if phase == "first" {
				if _, err = app.execute(context.Background(), Command{Command: "next"}); err != nil {
					t.Fatal(err)
				}
			}
			wait("done", 0)
			if app.vlc != nil || app.active != nil || app.pending != nil {
				t.Fatal("projection still open")
			}
		})
	}
}
