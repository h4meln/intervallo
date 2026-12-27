package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type Segment struct {
	Advance        string `json:",omitempty"`
	MinWait        int    `json:",omitempty"`
	MaxWait        int    `json:",omitempty"`
	Repeat         bool   `json:",omitempty"`
	Kind, File     string
	Seconds        int
	NaturalSeconds int `json:",omitempty"`
	Design         *CardDesign
}

// Empty Advance keeps the original behaviour of projections saved before 0.12.
func (p Project) item(lead bool, i int) Segment {
	if lead {
		return p.LeadIn[i]
	}
	s := p.Sequence[i]
	if s.Advance == "" && i == len(p.Sequence)-1 && !p.AutoResume {
		s.Advance = "manual"
		s.MaxWait = p.MaxWait
		s.Repeat = p.RepeatFinal
	}
	return s
}
func (s Segment) once() bool {
	return s.Advance == "manual" && !s.Repeat && s.Kind == "video" && strings.HasPrefix(s.File, "studio/Conto alla rovescia ")
}
func (s Segment) playSeconds() int {
	if s.Advance != "manual" {
		return s.Seconds
	}
	if !s.once() {
		return 0
	}
	if s.NaturalSeconds > 0 {
		return s.NaturalSeconds
	}
	return max(1, s.Seconds)
}

func (p Project) cutMS() int { return p.Cut*1000 + p.CutMillis }
func (catalog mediaCatalog) checkAsset(key, kind string) error {
	path, err := catalog.resolve(key)
	if err == nil && mediaKind(path) == kind {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return nil
		}
	}
	return errors.New("file non disponibile o formato non valido")
}
func (catalog mediaCatalog) validateSequence(p Project) error {
	if len(p.Sequence) < 1 || len(p.Sequence) > 128 {
		return errors.New("Inserisci da 1 a 128 elementi nell’intervallo.")
	}
	if err := catalog.checkAsset(p.Film, "video"); err != nil {
		return fmt.Errorf("Film: %w", err)
	}
	return catalog.validateItems(p.Sequence, !p.AutoResume)
}

func (catalog mediaCatalog) validateItems(items []Segment, manual bool) error {
	for i, item := range items {
		if item.Kind != "image" && item.Kind != "video" {
			return errors.New("Tipo di elemento non valido.")
		}
		manualEnd := item.Advance == "manual" || item.Advance == "" && i == len(items)-1 && manual
		if item.Advance != "" && item.Advance != "manual" && item.Advance != "auto" ||
			item.MinWait < 0 || item.MinWait > 86400 || item.MaxWait < 0 || item.MaxWait > 86400 ||
			item.NaturalSeconds < 0 || item.NaturalSeconds > 86400 || item.MaxWait > 0 && item.MaxWait < item.MinWait {
			return fmt.Errorf("Controlla i tempi di attesa dell’elemento %d.", i+1)
		}
		if item.Seconds < 0 || item.Seconds > 86400 || (item.Seconds == 0 && !manualEnd) {
			return fmt.Errorf("Controlla la durata dell’elemento %d.", i+1)
		}
		if err := catalog.checkAsset(item.File, item.Kind); err != nil {
			return fmt.Errorf("Elemento %d: %w", i+1, err)
		}
	}
	return nil
}
func (app *App) beginBreak(ms int) error {
	resume := ms
	if r := app.show().ResumeAtMS; r != nil && !app.early && app.show().programmed() && ms == app.show().cutMS() {
		resume = *r
	}
	return app.breakAt(ms, resume)
}

// An explicit destination from the remote takes precedence over ResumeAtMS.
func (app *App) breakAt(ms, resume int) error {
	app.taken = true
	app.actualCut = ms
	app.resumeMS = resume
	app.positionMS = resume
	p := app.show()
	if p.Sequence != nil {
		return app.showSegment(0)
	}
	return app.advance("opening", p.Opening, p.OpeningSeconds)
}
func (app *App) showSegment(i int) error {
	p := app.show()
	if i >= len(p.Sequence) {
		return app.resumeFilm()
	}
	return app.playItem("segment", i, p.item(false, i), app.resumeMS/1000)
}
func (app *App) leadIn(i int) error {
	p := app.show()
	if i >= len(p.LeadIn) {
		return app.enter("first", p.Film, app.firstStart(), 0)
	}
	return app.playItem("lead", i, p.item(true, i), 0)
}
func (p Project) phaseItem(phase string, i int) Segment {
	if phase == "outro" {
		return p.LeadOut[i]
	}
	return p.item(phase == "lead", i)
}
func (app *App) afterFilm() bool {
	return app.state.Phase == "outro" || app.state.Phase == "error" && app.active != nil && app.active.State.Phase == "outro"
}

// Only natural completion (including the shortened rehearsal) reaches here.
// Stopping or losing the projection window never launches the closing list.
func (app *App) showOutro(i int) error {
	p := app.show()
	if i >= len(p.LeadOut) {
		app.finish("done")
		return nil
	}
	app.early = false
	app.positionMS = app.duration
	app.state = State{Phase: "outro", SegmentIndex: i, Position: app.duration / 1000, Rehearsal: app.state.Rehearsal}
	if app.active != nil {
		// Retain the failed item for a retry, never jump back into the film.
		next := *app.active
		next.State = app.state
		next.PositionMS = app.positionMS
		next.ItemMS, next.RemainingMS, next.Elapsed = 0, 0, 0
		next.Early = false
		app.active = &next
	}
	return app.playItem("outro", i, p.LeadOut[i], app.duration/1000)
}
func (app *App) advanceItem() error {
	if app.state.Minimum > 0 || app.state.Once {
		return errors.New("Attendi il tempo minimo prima di proseguire.")
	}
	i := app.state.SegmentIndex + 1
	if app.state.Phase == "outro" {
		return app.showOutro(i)
	}
	if app.state.Phase == "lead" {
		return app.leadIn(i)
	}
	return app.showSegment(i)
}
func (app *App) waitOnItem(item Segment, still bool) {
	st := &app.state
	if st.Phase == "segment" && st.SegmentIndex == len(app.show().Sequence)-1 {
		st.Phase = "holding"
	}
	st.Manual, st.Still, st.Once = true, still, false
	st.Minimum, st.Remaining = item.MinWait, item.MaxWait
	app.since = time.Now()
	app.deadline = time.Time{}
	if item.MaxWait > 0 {
		app.deadline = app.since.Add(time.Duration(item.MaxWait) * time.Second)
	}
}
func (app *App) waitAfterCountdown(phase string, i int, item Segment, position int) error {
	file, err := app.resolve("studio/Ripresa.jpg")
	if err != nil {
		return err
	}
	app.vlc.film = false
	if err = app.vlc.play(file, 0, false); err != nil {
		return err
	}
	app.state = State{Phase: phase, SegmentIndex: i, Position: position, Rehearsal: app.state.Rehearsal}
	app.waitOnItem(item, true)
	return nil
}
func (app *App) playItem(phase string, i int, item Segment, position int) error {
	file, err := app.resolve(item.File)
	if err != nil {
		return err
	}
	if stamp(file).Size == 0 {
		return fmt.Errorf("Contenuto %d · %s non disponibile. Ricollega il file o torna al film.", i+1, filepath.Base(item.File))
	}
	app.vlc.film = false
	if err = app.vlc.play(file, app.itemStart, item.Kind == "video" && !item.once()); err != nil {
		return err
	}
	app.itemStart = 0
	seconds := item.playSeconds()
	app.state = State{Phase: phase, SegmentIndex: i, Position: position, Rehearsal: app.state.Rehearsal, Remaining: seconds, Once: item.once()}
	if item.Advance == "manual" && !item.once() {
		app.waitOnItem(item, false)
		if phase == "lead" && item.Kind == "image" && i+1 == len(app.show().LeadIn) && app.firstStart() == 0 {
			if film, e := app.resolve(app.show().Film); e == nil {
				app.vlc.cueFilm(film)
			}
		}
	} else {
		app.deadline = time.Now().Add(time.Duration(seconds) * time.Second)
	}
	return nil
}
func (app *App) tickItem(status Playback) error {
	st := &app.state
	if st.Phase == "lead" && app.vlc != nil {
		app.vlc.primeFrame()
	}
	item := app.show().phaseItem(st.Phase, st.SegmentIndex)
	if st.Manual {
		st.Minimum = max(0, item.MinWait-app.elapsed())
	}
	if st.Once && (st.Remaining == 0 || status.State == "ended") {
		return app.waitAfterCountdown(st.Phase, st.SegmentIndex, item, st.Position)
	}
	if !app.deadline.IsZero() && st.Remaining == 0 && st.Minimum == 0 {
		return app.advanceItem()
	}
	if !st.Still && item.Kind == "video" && status.State == "ended" {
		file, err := app.resolve(item.File)
		if err != nil {
			return err
		}
		return app.vlc.play(file, 0, true)
	}
	return nil
}
func (app *App) resumeFilm() error {
	return app.enter("second", app.show().Film, app.resumeMS, 0)
}
