package main

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func TestRoomDraftConflictsAndPromotion(t *testing.T) {
	app := testApp(t)
	if r := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	selected := app.config.Project
	id := token(16)
	post := func(p Project, step, base string) int {
		t.Helper()
		data, _ := json.Marshal(map[string]any{"Project": p, "Step": step, "Base": base, "DraftID": id})
		return call(t, app, "POST", "/api/studio/draft", string(data), true, app.pin).Code
	}
	if post(Project{}, "film", "") != 200 {
		t.Fatal("empty draft rejected")
	}
	config, err := readConfig(app.configPath)
	if err != nil || config.Project.ID != selected.ID {
		t.Fatal("draft displaced active project", err)
	}
	saved := config.Library[len(config.Library)-1]
	if saved.DraftStep != "film" || saved.ID != id || saved.Name == "" {
		t.Fatal(saved)
	}
	if r := call(t, app, "POST", "/api/studio/select", `{"ID":"`+id+`"}`, false, ""); r.Code == 200 {
		t.Fatal("selected incomplete draft")
	}
	next := selected
	next.ID = id
	next.Name = "Prima di sabato"
	if post(next, "review", revision(saved)) != 200 || post(saved, "film", revision(saved)) != 409 {
		t.Fatal("concurrent draft update")
	}
	record := app.config.Library[len(config.Library)-1]
	body, _ := json.Marshal(map[string]any{"Project": record, "Base": revision(record)})
	if r := call(t, app, "POST", "/api/studio/save", string(body), false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	if app.config.Project.ID != id || app.config.Project.DraftStep != "" || len(app.config.Library) != 2 {
		t.Fatal("promotion created a duplicate")
	}
}

func TestRememberedRoomDevice(t *testing.T) {
	app := testApp(t)
	app.config.Project.Name = "Sala"
	req := httptest.NewRequest("GET", "http://192.168.10.8:18765/api/access", nil)
	req.RemoteAddr = "192.168.10.20:5000"
	paired := call(t, app, "POST", "/api/pair", `{"Name":"Telefono di sala"}`, true, app.pin)
	cookie := paired.Result().Cookies()[0]
	req.AddCookie(cookie)
	key := app.deviceKey(req)
	app.config.Devices[key] = time.Now().Add(time.Hour).Unix()
	app.config.Devices["expired"] = time.Now().Add(-time.Hour).Unix()
	if err := app.save(app.config); err != nil {
		t.Fatal(err)
	}
	if err := app.restoreConfig(); err != nil {
		t.Fatal(err)
	}
	c, err := readConfig(app.configPath)
	if err != nil || c.Devices[key] != untilRevoked || validAssociation(c.Devices["expired"]) {
		t.Fatal("invalid migration", err)
	}
	refresh := httptest.NewRecorder()
	app.serve(refresh, req)
	if len(refresh.Result().Cookies()) != 1 || !refresh.Result().Cookies()[0].HttpOnly {
		t.Fatal("missing protected cookie renewal")
	}
	if r := call(t, app, "POST", "/api/studio/unpair", `{"ID":"`+key+`"}`, false, ""); r.Code != 200 || app.knownDevice(req) {
		t.Fatal("revocation failed")
	}
}

func TestCountdownLengths(t *testing.T) {
	app := testApp(t)
	for _, seconds := range []int{1, 7, 59, 60} {
		path, err := app.resolve(countdownName(seconds))
		if err != nil || filepath.Ext(path) != ".mp4" {
			t.Fatal(path, err)
		}
		ms, err := durationMS(path)
		if err != nil || ms != seconds*1000 {
			t.Fatal(seconds, ms, err)
		}
	}
	if _, err := app.resolve(countdownName(61)); err == nil {
		t.Fatal("out-of-range countdown")
	}
}
