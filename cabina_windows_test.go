package main

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"net/url"
	"os"
	"testing"
	"time"
)

func testReel(t *testing.T, red byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	sheet := image.NewRGBA(image.Rect(0, 0, reelWidth*reelCount, reelHeight))
	for i := 0; i < len(sheet.Pix); i += 4 {
		sheet.Pix[i], sheet.Pix[i+3] = red, 255
	}
	if err := jpeg.Encode(&buf, sheet, nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestCabinaSessionIsolation(t *testing.T) {
	a := pairingTestApp(t)
	data := testReel(t, 40)
	if !validReel(data) || validReel([]byte("bad")) {
		t.Fatal("invalid sheet validation")
	}
	a.active = &PlaybackSession{SessionID: "one", Project: demoSequence()}
	a.liveReel = data
	id := a.config.RoomID
	const peer = "peer"
	a.hub.cfg.Peers[peer] = Peer{Role: "view"}
	a.hub.views[peer] = RoomView{Data: Snapshot{RoomID: peer, SessionID: "two"}, Last: time.Now().UnixMilli()}
	a.hub.reels = map[string][]byte{peer: data}
	check := func(room, session string, want int) {
		t.Helper()
		path := "/api/studio/reel?room=" + room + "&session=" + session
		res := call(t, a, "GET", path, "", false, "")
		if res.Code != want || want == 200 && !bytes.Equal(res.Body.Bytes(), data) {
			t.Fatal(room, session, res.Code)
		}
		if call(t, a, "GET", path, "", true, "").Code != 401 {
			t.Fatal("unpaired access")
		}
	}
	check(id, "one", 200)
	check(peer, "two", 200)
	check(id, "two", 404)
	check(peer, "one", 404)
	delete(a.hub.cfg.Peers, peer)
	check(peer, "two", 404)
	a.active = nil
	check(id, "one", 404)
}

func TestCabinaDemoReady(t *testing.T) {
	a := testApp(t)
	file, _ := a.resolve(demoSequence().Film)
	if !validReel(a.cachedReel(reelKey(file, stamp(file)))) {
		t.Fatal("demo must be ready on the first run")
	}
	if a.cachedReel(reelKey("other.mp4", stamp(file))) != nil {
		t.Fatal("demo sheet used for another file")
	}
}

func TestCabinaReel(t *testing.T) {
	if os.Getenv("INTERVALLO_TEST_CABINA") == "" {
		t.Skip("requires LibVLC")
	}
	a := testApp(t)
	p := demoSequence()
	file, _ := a.resolve(p.Film)
	a.demoReelKey = "" // Exercise the real decoder and disk cache.
	res := call(t, a, "GET", "/api/assets/tracks?path="+url.QueryEscape(p.Film), "", false, "")
	if res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	for until := time.Now().Add(time.Minute); ; {
		a.Lock()
		pending := a.reelJob != nil
		a.Unlock()
		if !pending || time.Now().After(until) {
			break
		}
		time.Sleep(90 * time.Millisecond)
	}
	info := stamp(file)
	b := a.cachedReel(reelKey(file, info))
	if !validReel(b) {
		t.Fatal("missing cached filmstrip")
	}
	info.Modified++
	if a.cachedReel(reelKey(file, info)) != nil {
		t.Fatal("stale reel")
	}
	t.Log("reel size", len(b))
	if dst := os.Getenv("INTERVALLO_TEST_REEL"); dst != "" {
		if err := os.WriteFile(dst, b, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
func TestCabinaPausedSeek(t *testing.T) {
	if os.Getenv("INTERVALLO_TEST_CABINA") == "" {
		t.Skip("requires LibVLC")
	}
	a := testApp(t)
	p := demoSequence()
	p.Cut = 10
	p.CutMillis = 150
	p.Sequence[0].Advance = "auto"
	resume := 13000
	p.ResumeAtMS = &resume
	a.config.Project = p
	a.duration = 18000
	v, err := launchPlayer("", true, "classica")
	if err != nil {
		t.Fatal(err)
	}
	v.screen.shown = true
	a.vlc = v
	defer a.closePlayer()
	v.setup(p, SoundSettings{Mute: true})
	a.active = &PlaybackSession{Project: p, Revision: revision(p), SessionID: token(16), Sound: SoundSettings{Mute: true}}
	a.state = State{Rehearsal: true}
	if err = a.enter("first", p.Film, 0, 0); err != nil {
		t.Fatal(err)
	}
	send := func(c Command, ok bool) Snapshot {
		t.Helper()
		c.Version = a.version
		s, e := a.execute(context.Background(), c)
		if (e == nil) != ok {
			t.Fatal(c.Command, e)
		}
		return s
	}
	send(Command{Command: "pause"}, true)
	ms := 6350
	s := send(Command{Command: "seek", TargetMS: &ms}, true)
	time.Sleep(450 * time.Millisecond)
	real, err := v.status()
	t.Log("paused seek", real)
	if err != nil || !s.State.Paused || real.State != "paused" || real.TimeMS < ms-150 || real.TimeMS > ms+150 {
		t.Fatal(s.State, real, err)
	}
	ms = p.cutMS()
	send(Command{Command: "seek", TargetMS: &ms}, false)
	if s = send(Command{Command: "seek", TargetMS: &ms, Cross: "skip"}, true); s.State.Phase != "second" || !s.State.Paused {
		t.Fatal(s.State)
	}

	// Repeat the cut from the first part with an independent project return time.
	a.taken = false
	if err := a.enter("first", p.Film, 1000, 0); err != nil {
		t.Fatal(err)
	}
	s = send(Command{Command: "seek", TargetMS: &ms, Cross: "break"}, true)
	if s.ResumeMS != ms || s.State.Phase != "segment" {
		t.Fatal("explicit seek replaced by planned return point", s.ResumeMS, s.State)
	}
}
