package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

type Command struct {
	Command, CommandID, RoomID, SessionID, ProjectID, Revision, Phase string
	RecoveryID                                                        string
	Version                                                           uint64
	Expires                                                           int64
	SegmentIndex, TargetMS                                            *int
	Cross                                                             string
	Volume                                                            int
	Operator                                                          string
	Relink                                                            string
}
type Snapshot struct {
	SubtitleID                                          int
	Interrupted                                         *PlaybackSession `json:",omitempty"`
	ReturnMS                                            int
	Destination                                         string
	RoomID, SessionID, Revision                         string
	Version, Sequence                                   uint64
	Timestamp                                           int64
	PositionMS, DurationMS, ResumeMS, Elapsed, UntilCut int
	End, Mask, Warning, Probe, AudioName                string
	Early, Full, Protected, AfterFilm                   bool
	Reel                                                bool `json:",omitempty"`
	Finishing                                           bool `json:",omitempty"`
	Sound                                               SoundSettings
	Project                                             Project    `json:"project"`
	State                                               State      `json:"state"`
	Appearance                                          Appearance `json:"appearance"`
}

func (app *App) snapshot() Snapshot {
	app.sequence++
	p := app.show()
	st := app.state
	s := Snapshot{RoomID: app.config.RoomID, Version: app.version, Sequence: app.sequence, Timestamp: time.Now().UnixMilli(), Project: p, State: st, Appearance: app.config.Appearance, Revision: revision(p), PositionMS: app.positionMS, ResumeMS: app.resumeMS, DurationMS: app.duration, Mask: app.mask, Protected: app.vlc != nil, Full: app.full, Early: app.early, Sound: app.config.Output, Probe: app.lastProbe}
	s.ReturnMS = app.positionMS
	s.AfterFilm = app.afterFilm()
	if app.finalizing && app.active != nil {
		s.Finishing = true
		s.Protected = true
	}
	if !app.running() {
		s.Interrupted = app.pending
	}
	if app.taken && !s.AfterFilm && !app.filmPhase() && (app.state.Phase != "error" || app.active != nil && app.active.State.Phase != "second") {
		s.ReturnMS = app.resumeMS
	}
	if d, e := chooseDisplay(app.config.Display); e == nil {
		s.Destination = fmt.Sprintf("%s · %d × %d", d.Name, d.Width, d.Height)
	}
	if app.active != nil {
		s.SessionID = app.active.SessionID
		s.Reel = len(app.liveReel) > 0
		s.Revision = app.active.Revision
		s.Sound = app.active.Sound
	}
	if app.vlc != nil {
		s.Warning = app.vlc.warning
		if app.vlc.active >= 0 && app.filmPhase() {
			s.SubtitleID = int(int32(app.vlc.engine.call("video_get_spu", app.vlc.players[app.vlc.active])))
			n := int32(app.vlc.engine.call("audio_get_track", app.vlc.players[app.vlc.active]))
			if n >= 0 {
				s.AudioName = fmt.Sprintf("Audio #%d", n)
			}
		}
	}
	if app.writeFailed.Load() {
		s.Warning += " Recupero non aggiornato. Controlla il disco."
	}
	if st.Manual || st.Phase == "holding" || st.Phase == "closing" {
		s.Elapsed = app.elapsed()
	}
	if st.Phase == "first" && p.programmed() {
		s.UntilCut = max(0, (p.cutMS()-app.positionMS+999)/1000)
	}
	s.End = app.prediction()
	return s
}
func (app *App) status(roots []string) map[string]any {
	s := app.snapshot()
	return map[string]any{"roots": roots, "project": s.Project, "state": s.State, "appearance": s.Appearance, "revision": s.Revision, "display": app.config.Display, "recovery": app.recovery, "interrupted": app.pending, "live": s}
}
func (app *App) prediction() string {
	if !app.running() || app.state.Paused || app.mask != "" || app.state.Rehearsal || app.duration <= 0 {
		return ""
	}
	p := app.show()
	st := app.state
	// A manual step has no exact end time, even with an upper bound.
	if st.Manual || st.Once {
		return "Fine da definire"
	}
	seconds := (app.duration - app.positionMS + 999) / 1000
	if st.Phase == "lead" {
		seconds = st.Remaining + (app.duration+999)/1000
		for _, v := range p.LeadIn[st.SegmentIndex+1:] {
			if v.Advance == "manual" {
				return "Fine da definire"
			}
			seconds += v.Seconds
		}
	}
	if st.Phase != "second" && st.Phase != "outro" && p.BreakMode != "none" {
		if !app.inBreak() {
			if !p.programmed() {
				return "Fine da definire"
			}
			seconds += (p.cutMS() - p.resume()) / 1000
		} else {
			seconds = (app.duration-app.resumeMS+999)/1000 + st.Remaining
		}
		if p.Sequence == nil {
			if p.ResumeSeconds == 0 {
				return "Fine da definire"
			}
			if !app.inBreak() {
				seconds += p.OpeningSeconds
			}
			if !app.inBreak() || st.Phase == "opening" {
				seconds += p.LoopSeconds
			}
			if st.Phase != "closing" {
				seconds += p.ResumeSeconds
			}
		} else {
			start := 0
			if app.inBreak() {
				start = st.SegmentIndex + 1
			}
			for i := start; i < len(p.Sequence); i++ {
				item := p.item(false, i)
				if item.Advance == "manual" {
					return "Fine da definire"
				}
				seconds += item.Seconds
			}

		}
	}
	tail := p.LeadOut
	if st.Phase == "outro" {
		seconds = st.Remaining
		tail = tail[st.SegmentIndex+1:]
	}
	for _, item := range tail {
		if item.Advance == "manual" {
			return "Fine da definire"
		}
		seconds += item.Seconds
	}
	return "Fine prevista alle " + time.Now().Add(time.Duration(seconds)*time.Second).Format("15:04")
}
func (app *App) operatorAPI(w http.ResponseWriter, r *http.Request, local bool) bool {
	path := r.URL.Path
	if strings.HasPrefix(path, "/api/rooms") {
		app.roomAPI(w, r, local)
		return true
	}
	if strings.HasPrefix(path, "/api/assets") || path == "/api/sound" {
		app.assetsAPI(w, r, local)
		return true
	}
	if r.Method != "POST" {
		return false
	}
	if path == "/api/project" {
		var p Project
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&p) != nil {
			reject(w, 400, errors.New("Progetto non leggibile."))
			return true
		}
		app.Lock()
		if p.ID == "" {
			p.ID = app.config.Project.ID
		}
		base := ""
		for _, q := range app.config.projects() {
			if p.ID == q.ID {
				base = revision(q)
			}
		}
		app.Unlock()
		data, _ := json.Marshal(map[string]any{"Project": p, "Base": base})
		if base == "" {
			p.ID = ""
			data, _ = json.Marshal(map[string]any{"Project": p})
		}
		r.Body = io.NopCloser(bytes.NewReader(data))
		app.verifyAndSave(w, r)
		return true
	}
	if path != "/api/control" {
		return false
	}
	var c Command
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&c); err != nil {
		reject(w, 400, err)
		return true
	}
	c.Operator = r.RemoteAddr
	s, err := app.execute(r.Context(), c)
	if err != nil {
		commandFailure(w, c, s, err)
	} else {
		answer(w, map[string]any{"ok": true, "live": s})
	}
	return true
}
func (app *App) execute(ctx context.Context, c Command) (s Snapshot, err error) {
	app.Lock()
	defer app.Unlock()
	defer func() {
		s = app.snapshot()
		if app.audit != nil {
			result := "ok"
			if err != nil {
				result = err.Error()
			}
			data, _ := json.Marshal([]any{time.Now(), s.RoomID, c.Operator, c.CommandID, c.Command, result})
			select {
			case app.audit <- string(data):
			default:
			}
		}
	}()
	if app.finalizing {
		return s, errors.New("Chiusura della sessione in corso.")
	}
	if app.stopping() {
		return s, errors.New("Regia in chiusura.")
	}
	if c.CommandID != "" {
		if app.seen == nil {
			app.seen = map[string]string{}
		}
		if result, ok := app.seen[c.CommandID]; ok {
			if result != "" {
				err = errors.New(result)
			}
			return
		}
		if len(app.seen) > 8192 {
			app.seen = map[string]string{}
		}
		app.seen[c.CommandID] = "Comando in corso. Controlla lo stato."
		defer func() {
			result := ""
			if err != nil {
				result = err.Error()
			}
			app.seen[c.CommandID] = result
		}()
	}
	if err = app.checkCommand(c); err != nil {
		return
	}
	switch c.Command {
	case "start", "test", "full", "recover", "restart", "point":
		err = app.start(ctx, c)
	case "discard-recovery":
		err = app.discardRecovery(c.RecoveryID)
	case "return":
		if app.vlc == nil || app.mask == "" || app.active == nil {
			return s, errors.New("Nessuna protezione attiva.")
		}
		if app.afterFilm() {
			if err = app.checkOutputs(); err != nil {
				return
			}
			app.mask = ""
			saved := *app.active
			if app.state.Phase == "error" || app.state.Rehearsal {
				err = app.showOutro(saved.State.SegmentIndex)
			} else {
				err = app.restore(saved)
			}
			if err != nil {
				app.fail(err)
			}
			break
		}
		pos := app.snapshot().ReturnMS
		phase := "first"
		if app.taken {
			phase = "second"
		}
		if c.TargetMS != nil && *c.TargetMS != pos {
			return s, errors.New("Il punto di ripresa è cambiato. Controlla il telecomando.")
		}
		if pos < 0 || pos >= app.duration {
			return s, errors.New("Controlla il punto di ripresa.")
		}
		if err = app.checkOutputs(); err != nil {
			return
		}
		app.mask = ""
		err = app.enter(phase, app.show().Film, pos, 0)
		if err != nil {
			app.fail(err)
		}
	case "seek":
		if app.vlc == nil || !app.filmPhase() || app.mask != "" || c.TargetMS == nil || *c.TargetMS < 0 || *c.TargetMS >= app.duration {
			return s, errors.New("Scegli un tempo valido durante il film.")
		}
		ms := *c.TargetMS
		if app.state.Phase == "first" && app.show().programmed() && ms >= app.show().cutMS() {
			switch c.Cross {
			case "skip":
				app.taken = true
				app.state.Phase = "second"
			case "break":
				err = app.breakAt(ms, ms)
				if err != nil {
					app.fail(err)
				}
				app.changed()
				return
			default:
				return s, errors.New("Scegli se effettuare o saltare l’intervallo.")
			}
		}
		p := app.vlc
		p.engine.call("media_player_set_time", p.players[p.active], uintptr(ms))
		app.positionMS = ms
		app.state.Position = ms / 1000
	case "mute", "volume":
		if app.vlc == nil || app.mask != "" || c.Volume < 0 || c.Volume > 100 {
			return s, errors.New("Controlla il volume.")
		}
		if c.Command == "mute" {
			app.vlc.sound.Mute = !app.vlc.sound.Mute
		} else {
			app.vlc.sound.Volume = c.Volume
		}
		app.vlc.applySound()
		copySession := *app.active
		copySession.Sound = app.vlc.sound
		app.active = &copySession
	default:
		if app.mask != "" && c.Command != "stop" && c.Command != "black" && c.Command != "courtesy" {
			return s, errors.New("Schermo protetto. Scegli Torna al film.")
		}
		err = app.control(c.Command)
	}
	if err == nil || app.state.Phase == "error" {
		app.changed()
	}
	return
}
func (app *App) checkCommand(c Command) error {
	if c.Expires > 0 && time.Now().UnixMilli() > c.Expires {
		return errors.New("Comando scaduto. Verifica la sala.")
	}
	return app.checkTarget(c)
}

var errChangedTarget = errors.New("Lo stato della sala è cambiato. Controlla il telecomando.")

// A late "next" belongs to the old card, never to the video now on screen.
// Return the actual snapshot, including through the coordinator. Keep the 409
// so clients know the requested action was not executed or retried.
func commandFailure(w http.ResponseWriter, c Command, s Snapshot, err error) {
	st := s.State
	sameSection := c.Phase == st.Phase || c.Phase == "segment" && st.Phase == "holding"
	if err.Error() == errChangedTarget.Error() && c.Command == "next" && c.SessionID != "" && c.SessionID == s.SessionID &&
		c.ProjectID == s.Project.ID && c.Revision == s.Revision && c.RoomID == s.RoomID && c.Version > 0 && c.Version < s.Version &&
		c.SegmentIndex != nil && *c.SegmentIndex >= 0 && *c.SegmentIndex == st.SegmentIndex-1 &&
		(c.Phase == "lead" || c.Phase == "segment" || c.Phase == "outro") && sameSection && s.Mask == "" && st.Error == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusConflict)
		answer(w, map[string]any{"error": "La scaletta è già passata al contenuto successivo.", "code": "step_advanced", "live": s})
		return
	}
	reject(w, 409, err)
}

func (app *App) checkTarget(c Command) error {
	if c.RecoveryID != "" && (app.pending == nil || app.pending.SessionID != c.RecoveryID) {
		return errors.New("Il recupero è cambiato. Controlla lo stato della sala.")
	}
	if c.RoomID != "" && c.RoomID != app.config.RoomID || c.Version != 0 && c.Version != app.version || c.SessionID != "" && (app.active == nil || app.active.SessionID != c.SessionID) || c.ProjectID != "" && c.ProjectID != app.show().ID || c.Revision != "" && c.Revision != revision(app.show()) && (app.active == nil || app.active.Revision != c.Revision) || c.Phase != "" && (c.Phase != app.state.Phase || c.SegmentIndex != nil && *c.SegmentIndex != app.state.SegmentIndex) {
		return errChangedTarget
	}
	return nil
}
func (app *App) start(ctx context.Context, c Command) error {
	if app.running() || app.starting {
		return errors.New("Proiezione già in corso o in preparazione.")
	}
	p := app.config.Project
	selected := revision(p)
	out := app.config.Output
	initialOutput := out
	screen := app.config.Display
	old := app.pending
	restore := c.Command == "recover" || c.Command == "point" || c.Command == "restart"
	if restore {
		if old == nil || !old.valid() {
			return errors.New("Nessuna sessione da recuperare.")
		}
		if c.Command == "point" && (c.TargetMS == nil || *c.TargetMS < 0) {
			return errors.New("Scegli un punto nel film.")
		}
		p = old.Project
		if c.Relink != "" {
			p.Film = c.Relink
		}
		if c.Command != "restart" {
			out.Volume = old.Sound.Volume
			out.Mute = old.Sound.Mute
		}
	} else if old != nil && c.Command == "start" && (app.state.Phase != "error" || old.Revision != selected) {
		return errors.New("Scegli come gestire la sessione interrotta.")
	}
	plan, startMS := p, 0
	if restore {
		plan, startMS = recoveryPlan(p, old, c)
	}
	if app.reelJob != nil {
		app.reelJob.cancel()
		app.reelJob = nil
	}
	app.starting = true
	defer func() { app.starting = false }()
	v := app.version
	catalog := app.catalog()
	app.Unlock()
	report := catalog.inspectAt(ctx, plan, screen, out, false, startMS)
	reel := app.cachedReel(reelKey(report.filmPath, report.Film))
	app.Lock()
	if report.Error != "" {
		return errors.New(report.Error)
	}
	if app.version != v || app.running() || app.pending != old || revision(app.config.Project) != selected || screen != app.config.Display || initialOutput != app.config.Output || app.stopping() || ctx.Err() != nil {
		return errors.New("La sala è cambiata durante la verifica.")
	}
	// Expiry limits admission, not the work of an already accepted command.
	if err := app.checkTarget(c); err != nil {
		return err
	}
	if plan.outroOnly {
		report.Film = old.Film
		report.Millis = old.PositionMS
	}
	if restore && report.Film != old.Film && c.Relink == "" {
		return errors.New("Il film è cambiato. Ricollega il file e conferma la verifica.")
	}
	if c.Command == "point" && (c.TargetMS == nil || *c.TargetMS < 0 || *c.TargetMS >= report.Millis) {
		return errors.New("Scegli un punto nel film.")
	}
	trial := c.Command == "test" || c.Command == "full"
	player, err := launchPlayer(screen, trial, app.config.Appearance.RoomIcon)
	if err != nil {
		return err
	}
	app.vlc = player
	app.liveReel = reel
	app.duration = report.Millis
	app.full = c.Command == "full"
	app.previous = app.state
	app.lastProbe = ""
	app.early = false
	app.taken = false
	app.actualCut = 0
	app.resumeMS = 0
	app.itemStart = 0
	app.positionMS = 0
	app.mask = ""
	app.active = &PlaybackSession{RoomID: app.config.RoomID, SessionID: token(16), Project: p, Revision: revision(p), Film: report.Film, Sound: out}
	if app.full {
		app.active.Project = rehearsal(p, report.Millis)
	}
	player.setup(p, out)
	app.state = State{Rehearsal: trial}
	if restore && c.Command != "restart" {
		saved := *old
		saved.Project = p
		if c.Command == "point" {
			saved.State = State{Phase: "first"}
			saved.RemainingMS = 0
			saved.PositionMS = *c.TargetMS
			if saved.Taken || p.programmed() && saved.PositionMS >= p.cutMS() {
				saved.State.Phase = "second"
				saved.Taken = true
			}
		}
		if !plan.outroOnly && saved.PositionMS >= report.Millis {
			err = errors.New("Il punto salvato supera la durata. Scegli un altro punto.")
		} else {
			if c.Command == "point" && !old.Taken && p.programmed() && saved.PositionMS >= p.cutMS() && c.Cross == "break" {
				err = app.breakAt(saved.PositionMS, saved.PositionMS)
			} else {
				err = app.restore(saved)
			}
		}
	} else if c.Command == "test" && p.programmed() {
		err = app.enter("first", p.Film, max(0, p.cutMS()-5000), 0)
	} else {
		err = app.leadIn(0)
	}
	if err != nil {
		app.fail(err)
		return err
	}
	if !trial {
		app.pending = nil
	}
	return nil
}

// Probe devices independently of ticking the local player.
func missingOutput(display, device string) error {
	if _, e := chooseDisplay(display); e != nil {
		return e
	}
	if device != "" {
		for _, d := range audioDevices() {
			if d.ID == device {
				return nil
			}
		}
		return errors.New("Uscita audio scollegata. Ricollega il dispositivo o termina e scegli un’altra uscita in Postazione.")
	}
	return nil
}
func (app *App) checkOutputs() error {
	return missingOutput(app.config.Display, app.config.Output.Device)
}
func (app *App) watchOutputs() {
	tick := time.NewTicker(4 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-app.quit:
			return
		case <-tick.C:
		}
		app.Lock()
		v, display, device := app.vlc, app.config.Display, app.config.Output.Device
		app.Unlock()
		if v == nil || display == "" && device == "" {
			continue
		}
		if err := missingOutput(display, device); err != nil {
			app.Lock()
			if v == app.vlc && app.mask == "" {
				app.fail(err)
				app.changed()
			}
			app.Unlock()
		}
	}
}
