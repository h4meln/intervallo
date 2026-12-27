package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

func addresses(port int) (urls []string) {
	interfaces, _ := net.Interfaces()
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 {
			continue
		}
		addresses, _ := iface.Addrs()
		for _, address := range addresses {
			ip, _, _ := net.ParseCIDR(address.String())
			if ip.To4() != nil && ip.IsPrivate() {
				urls = append(urls, fmt.Sprintf("http://%s:%d", ip.String(), port))
			}
		}
	}

	return
}
func (app *App) addresses() []string {
	if app.port == 0 {
		return app.localURLs
	}
	return addresses(app.port)
}

type PlaybackSession struct {
	flushed                                                       chan struct{}
	RoomID, SessionID, Revision                                   string
	Project                                                       Project
	Film                                                          FileStamp
	State                                                         State
	PositionMS, ResumeMS, ActualCut, ItemMS, RemainingMS, Elapsed int
	Taken, Early                                                  bool
	Sound                                                         SoundSettings
}
type FileStamp struct{ Size, Modified int64 }

func stamp(path string) FileStamp {
	f, e := os.Stat(path)
	if e != nil {
		return FileStamp{}
	}
	return FileStamp{f.Size(), f.ModTime().UnixNano()}
}

type runtimeState struct {
	finalizing, starting                       bool
	active, pending                            *PlaybackSession
	version, sequence                          uint64
	mask                                       string
	full, taken, early                         bool
	previous                                   State
	lastProbe                                  string
	duration, positionMS, actualCut, itemStart int
	since, lastWrite                           time.Time
	writes                                     chan *PlaybackSession
	writeFailed                                atomic.Bool
	seen                                       map[string]string
	audit                                      chan string
}

func (app *App) initializeRoom() error {
	if app.config.RoomID == "" {
		if old, err := os.ReadFile(app.configPath); err == nil {
			if _, err := os.Stat(app.configPath + ".pre-0.11"); os.IsNotExist(err) {
				if err := writeAtomic(app.configPath+".pre-0.11", old); err != nil {
					return err
				}
			}
		}
		app.config.RoomID = token(16)
		app.config.Output = SoundSettings{Volume: 80}
		warning := app.recovery
		if err := app.save(app.config); err != nil {
			return err
		}
		app.recovery = warning
	}
	app.version = uint64(time.Now().UnixMilli())
	name := filepath.Join(filepath.Dir(app.configPath), "sessione.json")
	for _, file := range []string{name, name + ".bak"} {
		data, err := os.ReadFile(file)
		if os.IsNotExist(err) {
			continue
		}
		var s PlaybackSession
		if err != nil || json.Unmarshal(data, &s) != nil || s.RoomID != app.config.RoomID || (s.SessionID != "" && (revision(s.Project) != s.Revision || !s.valid())) {
			app.recovery = "Salvataggio della sessione danneggiato. Controlla l’eventuale copia di recupero."
			continue
		}
		if s.SessionID != "" {
			app.pending = &s
		}
		break
	}
	app.writes = make(chan *PlaybackSession, 1)
	app.audit = make(chan string, 256)
	go func() {
		for line := range app.audit {
			if f, e := os.OpenFile(filepath.Join(filepath.Dir(name), "comandi.jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600); e == nil {
				_, _ = fmt.Fprintln(f, line)
				_ = f.Close()
			}
		}
	}()
	go func() {
		for s := range app.writes {
			app.writeFailed.Store(saveSession(name, s) != nil)
			if s.flushed != nil {
				close(s.flushed)
			}
		}
	}()
	return nil
}
func (s PlaybackSession) valid() bool {
	if s.State.Rehearsal || s.PositionMS < 0 || s.State.SegmentIndex < 0 || s.ItemMS < 0 {
		return false
	}
	switch s.State.Phase {
	case "first", "second", "opening", "loop", "closing":
		return true
	case "segment", "holding":
		return s.State.SegmentIndex < len(s.Project.Sequence)
	case "outro":
		return s.State.SegmentIndex < len(s.Project.LeadOut)
	case "lead":
		return s.State.SegmentIndex < len(s.Project.LeadIn)
	}
	return false
}
func saveSession(name string, s *PlaybackSession) error {
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if old, err := os.ReadFile(name); err == nil && json.Valid(old) {
		if err = writeAtomic(name+".bak", old); err != nil {
			return err
		}
	}
	if err = writeAtomic(name, data); err != nil {
		return err
	}
	if s.SessionID == "" {
		return writeAtomic(name+".bak", data)
	}
	return nil
}

// Only the player lock publishes. Coalesce obsolete checkpoints on slow disks.
func (app *App) publish(s *PlaybackSession) {
	if app.writes == nil {
		return
	}
	select {
	case <-app.writes:
	default:
	}
	app.writes <- s
}
func (app *App) checkpoint() {
	if app.active == nil || app.state.Rehearsal {
		return
	}
	app.lastWrite = time.Now()
	s := *app.active
	if app.mask == "" && app.state.Phase != "error" {
		s.State = app.state
		s.PositionMS, s.ResumeMS, s.ActualCut = app.positionMS, app.resumeMS, app.actualCut
		s.Taken, s.Early = app.taken, app.early
		s.RemainingMS = 0
		if !app.deadline.IsZero() {
			s.RemainingMS = max(1, int(time.Until(app.deadline).Milliseconds()))
		}
		s.Elapsed = app.elapsed()
		s.ItemMS = 0
		if app.vlc != nil && !app.filmPhase() {
			if p, e := app.vlc.status(); e == nil {
				s.ItemMS = p.TimeMS
			}
		}
		if !s.valid() {
			return
		}
		snapshot := s
		app.active = &snapshot
	}
	if s.valid() {
		app.publish(&s)
	}
}
func (app *App) changed() {
	app.advanceVersion()
	app.sinceIfNeeded()
	app.checkpoint()
	if app.hub != nil {
		app.hub.notify()
	}
}
func (app *App) sinceIfNeeded() {
	if app.since.IsZero() {
		app.since = time.Now()
	}
}
func (app *App) elapsed() int {
	if app.since.IsZero() {
		return 0
	}
	return max(0, int(time.Since(app.since).Seconds()))
}
func (app *App) show() Project {
	if app.active != nil {
		return app.active.Project
	}
	return app.config.Project
}
func (app *App) filmPhase() bool { return app.state.Phase == "first" || app.state.Phase == "second" }
func (app *App) inBreak() bool {
	switch app.state.Phase {
	case "opening", "loop", "segment", "holding", "closing":
		return true
	}
	return false
}
func (p Project) programmed() bool { return p.BreakMode == "" || p.BreakMode == "programmed" }
func (p Project) finalCountdown() bool {
	return len(p.Sequence) > 0 && p.item(false, len(p.Sequence)-1).once()
}
func (p Project) resume() int {
	if p.ResumeAtMS != nil {
		return *p.ResumeAtMS
	}
	return p.cutMS()
}
func (app *App) firstStart() int {
	if app.full && app.show().programmed() {
		return max(0, app.show().cutMS()-5000)
	}
	return 0
}
func rehearsal(p Project, duration int) Project {
	b, _ := json.Marshal(p)
	p = Project{}
	_ = json.Unmarshal(b, &p)
	if p.BreakMode == "manual" {
		p.BreakMode = "programmed"
		p.Cut = 0
		p.CutMillis = 0
		ms := min(duration/2, 5000)
		p.Cut = ms / 1000
		p.CutMillis = ms % 1000
	}
	if p.Sequence == nil && p.BreakMode != "none" {
		p.Sequence = []Segment{{Kind: "image", File: p.Opening}}
		if p.Loop != "" {
			p.Sequence = append(p.Sequence, Segment{Kind: "video", File: p.Loop, Seconds: p.LoopSeconds})
		}
		p.Sequence = append(p.Sequence, Segment{Kind: "image", File: p.Closing})
	}
	p.AutoResume = true
	for _, list := range [][]Segment{p.LeadIn, p.Sequence, p.LeadOut} {
		for i, x := range list {
			n := 2
			if x.Kind == "video" {
				n = 3
				if x.NaturalSeconds > 0 {
					n = min(n, x.NaturalSeconds)
				}
				if x.Seconds > 0 {
					n = min(n, x.Seconds)
				}
			}
			list[i].Seconds = n
			list[i].Advance = "auto"
			list[i].MinWait, list[i].MaxWait = 0, 0
		}
	}
	return p
}

// Called under the player lock. No command may start a new session until
// the single writer has closed the old one in both recovery files.
func (app *App) clearRecovery() error {
	if app.writes != nil {
		done := make(chan struct{})
		app.finalizing = true
		app.publish(&PlaybackSession{RoomID: app.config.RoomID, flushed: done})
		app.Unlock()
		<-done
		app.Lock()
		app.finalizing = false
		if app.writeFailed.Load() {
			return errors.New("Non è stato possibile chiudere il recupero su disco. Controlla lo spazio disponibile e riprova.")
		}
	}
	app.pending = nil
	return nil
}

func (app *App) discardRecovery(id string) error {
	if app.running() || app.starting || app.active != nil || app.pending == nil || id == "" || app.pending.SessionID != id {
		return errors.New("Il recupero non è più disponibile. Controlla lo stato della sala.")
	}
	if err := app.clearRecovery(); err != nil {
		return err
	}
	app.state = State{Phase: "idle"}
	app.positionMS, app.resumeMS, app.actualCut, app.duration, app.itemStart = 0, 0, 0, 0, 0
	app.taken, app.early = false, false
	app.deadline = time.Time{}
	app.mask, app.lastProbe = "", ""
	return nil
}

func (app *App) finish(phase string) {
	// LibVLC may block while stopping a paused decoder or closing its window.
	// Only this call owns the detached player. Keep serving status and room
	// heartbeats, but reject transport and start commands until teardown ends.
	if player := app.vlc; player != nil {
		app.finalizing = true
		app.vlc = nil
		app.liveSignal.notify()
		if app.hub != nil {
			app.hub.notify()
		}
		app.Unlock()
		player.close()
		app.Lock()
		app.finalizing = false
	}
	if app.full {
		app.state = app.previous
	} else {
		if !app.state.Rehearsal {
			// A failure is reported through the persistent writeFailed warning.
			_ = app.clearRecovery()
		}
		app.state = State{Phase: phase}
	}
	app.active = nil
	app.liveReel = nil
	app.full = false
	app.mask = ""
	app.early = false
	app.taken = false
	app.resumeMS = 0
	app.positionMS = 0
	app.itemStart = 0
	app.actualCut = 0
	app.deadline = time.Time{}
}
func (app *App) protect(kind string) {
	if app.mask == "" && app.state.Phase != "error" {
		app.checkpoint()
	}
	app.showProtection(kind == "courtesy")
}
func (app *App) showProtection(withMessage bool) {
	message := ""
	if withMessage {
		message = strings.TrimSpace(app.vlc.sound.Courtesy)
	}
	app.mask = "black"
	if message != "" {
		app.mask = "courtesy"
	}
	app.vlc.cover(message)
}
func (app *App) fail(err error) {
	if app.full {
		app.lastProbe = fmt.Sprintf("Prova interrotta · %s · %s", app.state.Phase, err)
		app.finish("idle")
		return
	}
	if app.vlc != nil && app.vlc.screen.alive() {
		if app.taken && !app.state.Rehearsal && app.state.Phase != "second" && !app.afterFilm() && app.active != nil {
			// A broken interval asset must not trap recovery on the same asset.
			s := *app.active
			s.State = State{Phase: "second", Position: app.resumeMS / 1000}
			s.PositionMS, s.ResumeMS, s.ActualCut = app.resumeMS, app.resumeMS, app.actualCut
			s.Taken = true
			s.RemainingMS = 0
			app.active = &s
		}
		app.showProtection(app.vlc.sound.UseCourtesy)
	} else {
		app.closePlayer()
		app.mask = ""
		if !app.state.Rehearsal && app.active != nil && app.active.valid() {
			app.pending = app.active
		}
		app.active = nil
		app.liveReel = nil
	}
	app.state.Phase = "error"
	app.state.Error = err.Error()
}
func (app *App) restore(s PlaybackSession) error {
	app.resumeMS, app.actualCut, app.taken, app.early = s.ResumeMS, s.ActualCut, s.Taken, s.Early
	p := s.Project
	var err error
	switch s.State.Phase {
	case "first", "second":
		err = app.enter(s.State.Phase, p.Film, s.PositionMS, 0)
	case "segment", "holding", "lead", "outro":
		i := s.State.SegmentIndex
		if s.State.Phase == "outro" && !s.State.Manual && s.RemainingMS == 0 {
			// A failed opening has no timer yet. Initialize the item rather
			// than overwriting its new deadline with the empty checkpoint.
			return app.showOutro(i)
		}
		lead := s.State.Phase == "lead"
		item := p.phaseItem(s.State.Phase, i)
		if s.State.Still || s.State.Phase == "holding" && item.once() {
			err = app.waitAfterCountdown(s.State.Phase, i, item, s.State.Position)
		} else {
			if item.Kind == "video" {
				app.itemStart = s.ItemMS
			}
			if s.State.Phase == "outro" {
				err = app.showOutro(i)
			} else if lead {
				err = app.leadIn(i)
			} else {
				err = app.showSegment(i)
			}
		}
		// Older checkpoints did not persist the per-item wait flags.
		s.State.Manual, s.State.Still, s.State.Once = app.state.Manual, app.state.Still, app.state.Once
	case "opening":
		err = app.advance("opening", p.Opening, s.State.Remaining)
	case "loop":
		if p.Loop == "" {
			err = app.advance("loop", p.Opening, s.State.Remaining)
		} else {
			err = app.enter("loop", p.Loop, s.ItemMS, s.State.Remaining)
		}
	case "closing":
		err = app.advance("closing", p.Closing, s.State.Remaining)
	default:
		return errors.New("Fase di recupero non valida.")
	}
	if err != nil {
		return err
	}
	app.state = s.State
	app.positionMS = s.PositionMS
	app.since = time.Now().Add(-time.Duration(s.Elapsed) * time.Second)
	app.deadline = time.Time{}
	if s.RemainingMS > 0 {
		app.deadline = time.Now().Add(time.Duration(s.RemainingMS) * time.Millisecond)
	}
	if s.State.Paused {
		return app.filmTransport("pause")
	}
	return nil
}
