package main

import (
	"errors"
	"fmt"
	"os"
	"time"
)

type Segment struct {
	Kind, File     string
	Seconds        int
	NaturalSeconds int `json:",omitempty"`
	Design         *CardDesign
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
		manualEnd := i == len(items)-1 && manual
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
	app.resumeMS = ms
	p := app.config.Project
	if p.Sequence != nil {
		return app.showSegment(0)
	}
	return app.advance("opening", p.Opening, p.OpeningSeconds)
}
func (app *App) showSegment(i int) error {
	p := app.config.Project
	if i == len(p.Sequence) {
		if p.AutoResume {
			return app.resumeFilm()
		}
		app.state.Phase = "holding"
		app.state.Remaining = 0
		app.deadline = time.Time{}
		return nil
	}
	item := p.Sequence[i]
	if i == len(p.Sequence)-1 && !p.AutoResume {
		item.Seconds = 0
	}
	return app.playItem("segment", i, item, app.resumeMS/1000)
}

func (app *App) leadIn(i int) error {
	p := app.config.Project
	if i >= len(p.LeadIn) {
		return app.enter("first", p.Film, 0, 0)
	}
	return app.playItem("lead", i, p.LeadIn[i], 0)
}

func (app *App) playItem(phase string, i int, item Segment, position int) error {
	file, err := app.resolve(item.File)
	if err != nil {
		return err
	}
	if err = app.vlc.play(file, 0, item.Kind == "video"); err != nil {
		return err
	}
	app.state = State{Phase: phase, SegmentIndex: i, Position: position, Rehearsal: app.state.Rehearsal, Remaining: item.Seconds}
	if item.Seconds == 0 {
		app.state.Phase = "holding"
		app.deadline = time.Time{}
	} else {
		app.deadline = time.Now().Add(time.Duration(item.Seconds) * time.Second)
	}
	return nil
}
func (app *App) resumeFilm() error {
	return app.enter("second", app.config.Project.Film, app.resumeMS, 0)
}
