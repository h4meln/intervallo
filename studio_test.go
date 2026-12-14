package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func testApp(t *testing.T) *App {
	t.Helper()
	dir := t.TempDir()
	app := &App{quit: make(chan struct{}), configPath: filepath.Join(dir, "progetto.json"), importDir: filepath.Join(dir, "Importati"), pin: "1234ABCD", previewToken: token(32), importSlot: make(chan struct{}, 1)}
	app.config.Appearance = defaultAppearance()
	app.state.Phase = "idle"
	if err := app.installMedia(); err != nil {
		t.Fatal(err)
	}
	return app
}
func call(t *testing.T, app *App, method, path, body string, remote bool, auth string) *httptest.ResponseRecorder {
	t.Helper()
	host := "127.0.0.1:18765"
	if remote {
		host = "192.168.10.8:18765"
	}
	req := httptest.NewRequest(method, "http://"+host+path, strings.NewReader(body))
	req.RemoteAddr = "127.0.0.1:50123"
	if remote {
		req.RemoteAddr = "192.168.10.20:50124"
	}
	if method == "POST" {
		req.Header.Set("Origin", "http://"+host)
		req.Header.Set("X-Intervallo", "1")
	}
	req.Header.Set("X-Pin", auth)
	res := httptest.NewRecorder()
	app.serve(res, req)
	return res
}
func TestGuidedPagesAreIndependentDocuments(t *testing.T) {
	app := testApp(t)
	for path, info := range routes {
		res := call(t, app, "GET", path, "", false, "")
		if res.Code != 200 || !strings.Contains(res.Body.String(), "data-view=\""+info.View+"\"") || !strings.Contains(res.Body.String(), "/static/"+info.Module+".js") {
			t.Fatalf("page %s failed", path)
		}
	}
}
func TestProjectsKeepPreviousShowAndRejectConcurrentEdit(t *testing.T) {
	app := testApp(t)
	if r := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	p := app.config.Project
	p.Name = "Nuovo spettacolo"
	p.ID = "second"
	if err := app.storeProject(p); err != nil {
		t.Fatal(err)
	}
	if len(app.config.projects()) != 2 {
		t.Fatal("old project lost")
	}
	original := revision(p)
	p.Name = "Seconda revisione"
	body, _ := json.Marshal(map[string]any{"Project": p, "Base": original})
	if r := call(t, app, "POST", "/api/studio/save", string(body), false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	if r := call(t, app, "POST", "/api/studio/save", string(body), false, ""); r.Code != 409 {
		t.Fatalf("stale edit accepted: %d", r.Code)
	}
	var saved Config
	data, err := os.ReadFile(app.configPath)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &saved); err != nil || len(saved.projects()) != 2 || saved.Project.Name != p.Name {
		t.Fatal("save did not survive reload")
	}
}
func TestDashboardValidationAndPersistence(t *testing.T) {
	app := testApp(t)
	a := app.config.Appearance
	a.Room = "Sala Nuova"
	a.RoomIcon = "cappello"
	a.Theme = "notte"
	slices.Reverse(a.Widgets)
	a.Widgets[0].Visible = false
	a.Widgets[1].Title = "La scaletta"
	data, _ := json.Marshal(a)
	r := call(t, app, "POST", "/api/studio/appearance", string(data), true, app.pin)
	if r.Code != 200 || app.config.Appearance.Widgets[1].Title != "La scaletta" {
		t.Fatal(r.Body.String())
	}
	page := call(t, app, "GET", "/accesso", "", true, "")
	if !strings.Contains(page.Body.String(), "/static/sale/cappello.png") {
		t.Fatal("remote login has wrong room icon")
	}
	invalid := a
	invalid.RoomIcon = "unknown"
	payload, _ := json.Marshal(invalid)
	if res := call(t, app, "POST", "/api/studio/appearance", string(payload), true, app.pin); res.Code != 400 {
		t.Fatal("invalid room icon accepted")
	}
	before, _ := os.ReadFile(app.configPath)
	a.Widgets[1].Key = a.Widgets[0].Key
	data, _ = json.Marshal(a)
	if r = call(t, app, "POST", "/api/studio/appearance", string(data), true, app.pin); r.Code != 400 {
		t.Fatal("duplicate module")
	}
	after, _ := os.ReadFile(app.configPath)
	if string(after) != string(before) {
		t.Fatal("invalid layout changed saved data")
	}
}
func TestRemoteAccessAndPreview(t *testing.T) {
	app := testApp(t)
	if r := call(t, app, "GET", "/api/status", "", true, ""); r.Code != 401 {
		t.Fatal("remote status without PIN")
	}
	if r := call(t, app, "POST", "/api/studio/display", "{}", true, app.pin); r.Code != 403 {
		t.Fatal("remote changed physical display")
	}
	if r := call(t, app, "GET", "/api/access", "", true, ""); strings.Contains(r.Body.String(), app.pin) {
		t.Fatal("remote PIN exposure")
	}
	path := "/api/studio/clip?path=studio%2FUna%20sala%20al%20tramonto.mp4"
	if r := call(t, app, "GET", path, "", true, ""); r.Code != 401 {
		t.Fatal("unpaired preview")
	}
	r := call(t, app, "GET", "/api/status", "", true, app.pin)
	cookie := r.Result().Cookies()[0]
	req := httptest.NewRequest("GET", "http://192.168.10.8:18765"+path, nil)
	req.RemoteAddr = "192.168.10.20:5000"
	req.AddCookie(cookie)
	req.Header.Set("Range", "bytes=0-63")
	res := httptest.NewRecorder()
	app.serve(res, req)
	if res.Code != http.StatusPartialContent || res.Body.Len() != 64 {
		t.Fatalf("seek range: %d %d", res.Code, res.Body.Len())
	}
}
func TestCommandBodyReadBeforeDemoActivation(t *testing.T) {
	app := testApp(t)
	res := call(t, app, "POST", "/api/studio/demo", strings.Repeat("x", 4097), false, "")
	if res.Code != 400 || app.config.Project.ID == "demo-sala" {
		t.Fatal("oversized command body was accepted", res.Code)
	}
	req := httptest.NewRequest("POST", "http://127.0.0.1:18765/api/studio/demo", strings.NewReader("{}"))
	req.RemoteAddr = "127.0.0.1:50000"
	req.Header.Set("Origin", "http://127.0.0.1:18765")
	req.Header.Set("X-Intervallo", "1")
	req.Close = true
	res = httptest.NewRecorder()
	app.serve(res, req)
	var remaining [1]byte
	if n, _ := req.Body.Read(remaining[:]); n != 0 || res.Code != 200 {
		t.Fatal("demo response left request bytes unread", res.Code, n)
	}
}
func TestLocalShutdownOnlyWhenIdle(t *testing.T) {
	app := testApp(t)
	if r := call(t, app, "POST", "/api/shutdown", "{}", true, app.pin); r.Code != 403 {
		t.Fatal(r.Code)
	}
	app.state.Phase = "first"
	if r := call(t, app, "POST", "/api/shutdown", "{}", false, ""); r.Code != 409 {
		t.Fatal(r.Code)
	}
	app.state.Phase = "idle"
	if app.stopping() {
		t.Fatal("chiusura anticipata")
	}
	for range 2 {
		if r := call(t, app, "POST", "/api/shutdown", "{}", false, ""); r.Code != 200 {
			t.Fatal(r.Code)
		}
	}
	if !app.stopping() || app.control("start") == nil {
		t.Fatal("nuova proiezione durante la chiusura")
	}
}
func TestCatalogAndLegacyProject(t *testing.T) {
	app := testApp(t)
	dir := t.TempDir()
	app.config.Roots = []string{dir}
	movie := filepath.Join(dir, "catalogo.mp4")
	if err := os.WriteFile(movie, []byte("file"), 0600); err != nil {
		t.Fatal(err)
	}
	data := `{"Name":"Vecchio progetto","Film":"0/catalogo.mp4","Cut":12,"Opening":"studio/Intervallo.jpg","Closing":"studio/Ripresa.jpg","Loop":"0/catalogo.mp4","OpeningSeconds":5,"LoopSeconds":60,"ResumeSeconds":0}`
	var legacy Project
	if err := json.Unmarshal([]byte(data), &legacy); err != nil {
		t.Fatal(err)
	}
	if err := app.validate(legacy); err != nil {
		t.Fatal(err)
	}
	if p, err := app.resolve(legacy.Film); err != nil || !strings.EqualFold(p, movie) {
		t.Fatal("legacy root numbering")
	}
	entries, err := app.catalog().browse("0/")
	if err != nil || len(entries) != 1 || entries[0].Path != legacy.Film {
		t.Fatal("legacy media inaccessible")
	}
	if _, err = app.resolve("0/../progetto.json"); err == nil {
		t.Fatal("invalid storage path")
	}
	legacy.Loop = ""
	if err = app.validate(legacy); err != nil {
		t.Fatal("card-only interval rejected")
	}
}
