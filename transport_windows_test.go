package main

import (
	"context"
	"os"
	"testing"
	"time"
)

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
			if err = app.tick(); err != nil {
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
