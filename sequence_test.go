package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLinkedOriginal(t *testing.T) {
	app := testApp(t)
	app.config.Project.Name = "Prima proiezione"
	file := filepath.Join(t.TempDir(), "Film à la carte.mp4")
	if err := os.WriteFile(file, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	entry, err := app.registerLink(file, "video")
	if err != nil {
		t.Fatal(err)
	}
	again, err := app.registerLink(file, "video")
	if err != nil || again != entry {
		t.Fatal("il riferimento è cambiato", err)
	}
	restored, err := readConfig(app.configPath)
	if err != nil {
		t.Fatal(err)
	}
	app.config = restored
	resolved, err := app.resolve(entry.Path)
	if err != nil || resolved != file {
		t.Fatal("il collegamento deve puntare all’originale", resolved, err)
	}
	if files, _ := os.ReadDir(app.importDir); len(files) != 0 {
		t.Fatal("copia inattesa")
	}
	if _, err := app.resolve(entry.Path + "altro.mp4"); err == nil {
		t.Fatal("file non selezionato")
	}
	if res := call(t, app, "POST", "/api/link-file?kind=video", "{}", true, app.pin); res.Code != 403 {
		t.Fatal(res.Code)
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if _, err := app.resolve(entry.Path); err == nil {
		t.Fatal("file mancante")
	}
}
func TestSequenceValidationAndStaleControls(t *testing.T) {
	app := testApp(t)
	p := Project{Name: "Prova", Film: "studio/Una sala al tramonto.mp4", Cut: 4, CutMillis: 525, Sequence: []Segment{{Kind: "image", File: "studio/Ripresa.jpg", Seconds: 0}}}
	if err := app.validate(p); err != nil {
		t.Fatal(err)
	}
	if p.cutMS() != 4525 {
		t.Fatal("tempo di stacco impreciso")
	}
	p.AutoResume = true
	if err := app.validate(p); err == nil {
		t.Fatal("ripresa automatica senza durata")
	}
	p.Sequence[0].Seconds = 4
	if err := app.validate(p); err != nil {
		t.Fatal(err)
	}
	p.Sequence[0].Kind = "video"
	if err := app.validate(p); err == nil {
		t.Fatal("tipo di media errato")
	}
	p.Sequence = []Segment{}
	if err := app.validate(p); err == nil {
		t.Fatal("sequenza vuota")
	}
	for _, cmd := range []string{"pause", "play", "back10", "forward10"} {
		if err := app.control(cmd); err == nil || app.state.Phase != "idle" {
			t.Fatal(cmd)
		}
	}
	app.state = State{Phase: "segment", SegmentIndex: 1}
	if res := call(t, app, "POST", "/api/control", `{"Command":"next","Phase":"segment","SegmentIndex":0}`, false, ""); res.Code != 409 {
		t.Fatal("comando obsoleto", res.Code)
	}
}
