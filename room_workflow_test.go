package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestDeviceSurvivesRestartAndRevocation(t *testing.T) {
	app := testApp(t)
	app.config.Project = Project{Name: "Prima proiezione"}
	pair := func(pin string) *httptest.ResponseRecorder {
		return call(t, app, "POST", "/api/pair", "{}", true, pin)
	}
	if pair("invalid").Code != 401 {
		t.Fatal("wrong PIN accepted")
	}
	res := pair(app.pin)
	cookies := res.Result().Cookies()
	if res.Code != 200 || len(cookies) != 1 {
		t.Fatalf("association: %v", res.Body)
	}
	device := cookies[0]
	if !device.HttpOnly || device.MaxAge < 31536000 || device.Path != "/api/" {
		t.Fatal("device cookie missing persistence or scope")
	}
	raw, err := os.ReadFile(app.configPath)
	if err != nil || strings.Contains(string(raw), device.Value) {
		t.Fatal("invalid device storage")
	}
	restart := &App{configPath: app.configPath, pin: "NEWPIN"}
	if err := restart.restoreConfig(); err != nil {
		t.Fatal(err)
	}
	get := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", "http://192.168.10.8:18765/api/"+path, nil)
		req.RemoteAddr = "192.168.10.20:5000"
		req.AddCookie(device)
		res := httptest.NewRecorder()
		restart.serve(res, req)
		return res
	}
	if get("status").Code != 200 || !strings.Contains(get("access").Body.String(), `"paired":true`) {
		t.Fatal("association lost on restart")
	}
	list := call(t, restart, "GET", "/api/studio/devices", "", false, "")
	var devices []struct{ ID string }
	if err := json.Unmarshal(list.Body.Bytes(), &devices); err != nil || len(devices) != 1 {
		t.Fatal("device list", err)
	}
	other := call(t, restart, "POST", "/api/pair", `{"Name":"Secondo PC"}`, true, restart.pin).Result().Cookies()[0]
	body := `{"ID":"` + devices[0].ID + `"}`
	if call(t, restart, "POST", "/api/studio/unpair", body, true, restart.pin).Code != 403 {
		t.Fatal("remote revoke allowed")
	}
	if call(t, restart, "POST", "/api/studio/unpair", body, false, "").Code != 200 {
		t.Fatal("host revoke failed")
	}
	if err := restart.restoreConfig(); err != nil {
		t.Fatal(err)
	}
	if get("status").Code != 401 || get("studio/clip?path=studio%2FUna%20sala%20al%20tramonto.mp4").Code != http.StatusUnauthorized {
		t.Fatal("revocation not persisted")
	}
	device = other
	if get("status").Code != 200 {
		t.Fatal("second device lost its association")
	}
}

func TestProjectCoversAndArchiveDeletion(t *testing.T) {
	app := testApp(t)
	if r := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); r.Code != 200 {
		t.Fatal(r.Body)
	}
	first := app.config.Project
	second := first
	second.ID, second.Name, second.Cover = "second", "Seconda proiezione", "studio/Ripresa.jpg"
	if err := app.storeProject(second); err != nil {
		t.Fatal(err)
	}
	cfg := app.config
	cfg.Appearance.Cover = "studio/Intervallo.jpg"
	if err := app.save(cfg); err != nil {
		t.Fatal(err)
	}
	if err := app.restoreConfig(); err != nil {
		t.Fatal(err)
	}
	first = app.config.Library[0]
	if first.Cover != "studio/Intervallo.jpg" || app.config.Project.Cover != second.Cover || app.config.Appearance.Cover != "" {
		t.Fatal("room cover migration changed show overrides")
	}
	file, err := app.catalog().resolve(second.Film)
	if err != nil {
		t.Fatal(err)
	}
	payload := func(value any) string {
		raw, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	post := func(route string, value any) int {
		return call(t, app, "POST", "/api/studio/"+route, payload(value), false, "").Code
	}
	del := func(id, base string) int { return post("delete", map[string]string{"ID": id, "Base": base}) }
	if post("save", map[string]any{"Project": first, "Base": revision(first), "SelectedOnly": true}) != 409 || app.config.Project.ID != second.ID {
		t.Fatal("stale dashboard replaced selected show")
	}
	app.state.Phase = "first"
	if del(second.ID, revision(second)) != 409 {
		t.Fatal("running show removed")
	}
	if del(first.ID, revision(first)) != 200 || app.config.Project.ID != second.ID {
		t.Fatal("deleting other show interrupted current show")
	}
	app.state.Phase = "idle"
	if del(second.ID, "old") != 409 || del(second.ID, revision(second)) != 200 {
		t.Fatal("unexpected archive revision behavior")
	}
	if del(second.ID, revision(second)) != 404 || post("save", map[string]any{"Project": second, "Base": revision(second)}) != 409 {
		t.Fatal("stale edit recreated show")
	}
	if err := app.restoreConfig(); err != nil || len(app.config.projects()) != 0 || app.config.Project.Film != "" {
		t.Fatal("deleted show reappeared")
	}
	if _, err := os.Stat(file); err != nil {
		t.Fatal("media removed")
	}
	second.Cover = "missing/unavailable.jpg"
	if err := app.validate(second); err != nil {
		t.Fatalf("cover blocks playback: %v", err)
	}
}
