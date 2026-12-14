package main

import (
	"encoding/json"
	"net/http"
	"os"
	"testing"
)

func TestRecoveryKeepsReadableBackup(t *testing.T) {
	app := testApp(t)
	if r := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	next := app.config
	next.Appearance.Room = "Nuova sala"
	if err := app.save(next); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(app.configPath, []byte("{incompleto"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.restoreConfig(); err != nil {
		t.Fatal(err)
	}
	if app.config.Project.ID != "demo-sala" || app.recovery == "" {
		t.Fatal("missing recovery notice")
	}
	if app.config.Appearance.Room != "Sala principale" {
		t.Fatal("wrong recovery generation")
	}
	if err := app.save(app.config); err != nil {
		t.Fatal(err)
	}
	if _, err := readConfig(app.configPath + ".bak"); err != nil {
		t.Fatal("backup lost", err)
	}
}
func TestRetriedDraftCreatesOneProject(t *testing.T) {
	app := testApp(t)
	if res := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	p := app.config.Project
	p.Name = "Prova di un nuovo progetto"
	p.ID = ""
	data, _ := json.Marshal(map[string]any{"Project": p, "DraftID": "00112233445566778899aabbccddeeff"})
	for range 2 {
		if res := call(t, app, "POST", "/api/studio/save", string(data), false, ""); res.Code != 200 {
			t.Fatal(res.Body.String())
		}
	}
	if len(app.config.projects()) != 2 {
		t.Fatal("retry duplicated project")
	}
}
func TestCannotReplaceRunningProject(t *testing.T) {
	app := testApp(t)
	if res := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	p := app.config.Project
	before := revision(p)
	app.state.Phase = "closing"
	p.Name = "Altra proiezione"
	data, _ := json.Marshal(map[string]any{"Project": p, "Base": before})
	res := call(t, app, "POST", "/api/studio/save", string(data), true, app.pin)
	if res.Code != http.StatusConflict || revision(app.config.Project) != before {
		t.Fatal("in-flight project was replaced")
	}
}
