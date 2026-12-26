package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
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
	app.taken = true
	app.actualCut = ms
	app.resumeMS = ms
	if r := app.show().ResumeAtMS; r != nil && !app.early && app.show().programmed() && ms == app.show().cutMS() {
		app.resumeMS = *r
	}
	app.positionMS = app.resumeMS
	p := app.show()
	if p.Sequence != nil {
		return app.showSegment(0)
	}
	return app.advance("opening", p.Opening, p.OpeningSeconds)
}
func (app *App) showSegment(i int) error {
	p := app.show()
	if i == len(p.Sequence) {
		if p.AutoResume {
			return app.resumeFilm()
		}
		if p.finalCountdown() {
			if err := app.playItem("holding", i-1, Segment{File: "studio/Ripresa.jpg", Kind: "image"}, app.resumeMS/1000); err != nil {
				return err
			}
		}
		app.hold()
		return nil
	}
	item := p.Sequence[i]
	if i == len(p.Sequence)-1 && !p.AutoResume {
		if p.finalCountdown() {
			item.Seconds = max(1, item.NaturalSeconds, item.Seconds)
			if item.NaturalSeconds > 0 {
				item.Seconds = item.NaturalSeconds
			}
		} else {
			item.Seconds = 0
		}
	}
	return app.playItem("segment", i, item, app.resumeMS/1000)
}

func (app *App) leadIn(i int) error {
	p := app.show()
	if i >= len(p.LeadIn) {
		return app.enter("first", p.Film, app.firstStart(), 0)
	}
	return app.playItem("lead", i, p.LeadIn[i], 0)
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
	if err = app.vlc.play(file, app.itemStart, item.Kind == "video" && !(phase == "segment" && i == len(app.show().Sequence)-1 && app.show().finalCountdown())); err != nil {
		return err
	}
	app.itemStart = 0
	app.state = State{Phase: phase, SegmentIndex: i, Position: position, Rehearsal: app.state.Rehearsal, Remaining: item.Seconds}
	if item.Seconds == 0 {
		app.hold()
	} else {
		app.deadline = time.Now().Add(time.Duration(item.Seconds) * time.Second)
	}
	return nil
}
func (app *App) resumeFilm() error {
	return app.enter("second", app.show().Film, app.resumeMS, 0)
}
