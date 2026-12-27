package main

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io/fs"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

//go:embed web/views/*.html web/static/* media/*
var studioFiles embed.FS

type route struct{ Title, View, Module, Nav string }

var routes = map[string]route{
	"/libreria":           {"Libreria", "assets", "assets", "assets"},
	"/sale":               {"Le mie sale", "rooms", "rooms", "rooms"},
	"/":                   {"Panoramica", "home", "home", "home"},
	"/progetti":           {"Proiezioni", "library", "library", "library"},
	"/prepara/film":       {"Scegli il film", "film", "wizard", "library"},
	"/prepara/intervallo": {"Prepara l’intervallo", "interval", "wizard", "library"},
	"/prepara/verifica":   {"Verifica la proiezione", "review", "wizard", "library"},
	"/diretta":            {"Telecomando", "live", "live", "live"},
	"/postazione":         {"Postazione e rete", "station", "station", "station"},
	"/aspetto":            {"Personalizza la regia", "appearance", "appearance", "appearance"},
	"/guida":              {"Guida rapida", "guide", "guide", "guide"},
	"/accesso":            {"Collega il dispositivo", "login", "login", ""},
}

var templates = template.Must(template.ParseFS(studioFiles, "web/views/*.html"))
var staticFS, _ = fs.Sub(studioFiles, "web/static")
var staticHandler = http.StripPrefix("/static/", http.FileServer(http.FS(staticFS)))

func (app *App) serveStudio(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != "GET" {
		return false
	}
	if strings.HasPrefix(r.URL.Path, "/static/") {
		if r.URL.Path == "/static/sala.webp" || strings.HasPrefix(r.URL.Path, "/static/sale/") {
			w.Header().Set("Cache-Control", "private, max-age=86400")
		}
		staticHandler.ServeHTTP(w, r)
		return true
	}
	if r.URL.Path == "/favicon.ico" {
		app.Lock()
		key := app.config.Appearance.RoomIcon
		app.Unlock()
		http.Redirect(w, r, "/static/sale/"+key+".png", http.StatusTemporaryRedirect)
		return true
	}
	info, ok := routes[r.URL.Path]
	if !ok {
		return false
	}
	if info.View == "home" || info.View == "live" {
		w.Header().Add("Link", "</api/studio/selected-cover>; rel=preload; as=image")
	}
	app.Lock()
	page := struct {
		route
		RoomIcon, RoomName, Version, VLCURL string
		Icons                               []roomIcon
	}{info, app.config.Appearance.RoomIcon, app.config.Appearance.Room, appVersion, vlcURL, roomIcons}
	app.Unlock()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = templates.ExecuteTemplate(w, "top", page)
	_ = templates.ExecuteTemplate(w, info.View, page)
	_ = templates.ExecuteTemplate(w, "bottom", page)
	return true
}

var defaultFiles = map[string]string{
	"studio/Conto alla rovescia 60 s.mp4": "leader.mp4",
	"studio/Intervallo.jpg":               "intervallo.jpg",
	"studio/Ripresa.jpg":                  "ripresa.jpg",
	"studio/Una sala al tramonto.mp4":     "sala.mp4",
}

func (app *App) installMedia() error {
	dir := filepath.Join(filepath.Dir(app.configPath), "Studio-v1")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	for _, file := range defaultFiles {
		data, err := studioFiles.ReadFile("media/" + file)
		if err != nil {
			return err
		}
		name := filepath.Join(dir, file)
		if existing, err := os.ReadFile(name); err == nil && sha256.Sum256(existing) == sha256.Sum256(data) {
			continue
		}
		tmp, err := os.CreateTemp(dir, "media-*")
		if err != nil {
			return err
		}
		_, err = tmp.Write(data)
		closeErr := tmp.Close()
		if err == nil {
			err = closeErr
		}
		if err == nil {
			err = os.Rename(tmp.Name(), name)
		}
		if err != nil {
			_ = os.Remove(tmp.Name())
			return err
		}
	}
	// installMedia has verified the embedded demo against the local copy.
	film := filepath.Join(dir, "sala.mp4")
	app.demoReelKey = reelKey(film, stamp(film))
	return nil
}

type Widget struct {
	Key, Size string
	Title     string
	Visible   bool
}
type roomIcon struct{ Key, Label string }

// Order also identifies the Windows icon groups (IDs 1 through 4).
var roomIcons = []roomIcon{
	{"classica", "Bruna classica"}, {"foulard", "Foulard blu"},
	{"fiocco", "Fiocco rosso"}, {"cappello", "Cappello di paglia"},
}

func roomIconIndex(key string) int {
	return slices.IndexFunc(roomIcons, func(icon roomIcon) bool { return icon.Key == key })
}

type Appearance struct {
	RoomIcon                     string
	Room, Theme, Accent, Density string
	Cover                        string `json:"Cover,omitempty"`
	Widgets                      []Widget
}

func defaultAppearance() Appearance {
	return Appearance{RoomIcon: roomIcons[0].Key, Room: "Sala principale", Theme: "carta", Accent: "terracotta", Density: "ampia", Widgets: []Widget{{"connection", "normal", "", true}, {"show", "normal", "", true}, {"sequence", "wide", "", true}}}
}
func (a Appearance) valid() bool {
	if roomIconIndex(a.RoomIcon) < 0 || strings.TrimSpace(a.Room) == "" || len([]rune(a.Room)) > 60 || !slices.Contains([]string{"carta", "notte"}, a.Theme) || !slices.Contains([]string{"terracotta", "petrolio", "indaco"}, a.Accent) || !slices.Contains([]string{"ampia", "compatta"}, a.Density) || len(a.Widgets) != 3 {
		return false
	}
	seen := map[string]bool{}
	for _, w := range a.Widgets {
		if len([]rune(w.Title)) > 48 || seen[w.Key] || !slices.Contains([]string{"show", "sequence", "connection"}, w.Key) || !slices.Contains([]string{"normal", "wide"}, w.Size) {
			return false
		}
		seen[w.Key] = true
	}
	return true
}
func revision(p Project) string {
	data, _ := json.Marshal(p)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
func (c Config) projects() []Project {
	list := slices.Clone(c.Library)
	if c.Project.Film != "" && !slices.ContainsFunc(list, func(p Project) bool { return p.ID == c.Project.ID }) {
		list = append(list, c.Project)
	}
	if list == nil {
		list = []Project{}
	}
	return list
}
func (app *App) storeProject(p Project) error {
	return app.archive(p, true)
}
func (app *App) archive(p Project, selectRoom bool) error {
	next := app.config
	list := next.projects()
	i := slices.IndexFunc(list, func(q Project) bool { return q.ID == p.ID })
	if i < 0 {
		list = append(list, p)
	} else {
		list[i] = p
	}
	next.Library = list
	if selectRoom {
		next.Project = p
	}
	return app.save(next)
}

func (app *App) studioAPI(w http.ResponseWriter, r *http.Request, local bool) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/studio/") {
		return false
	}
	w.Header().Set("Content-Type", "application/json")
	if r.Method == "GET" && r.URL.Path == "/api/studio/reel" {
		app.serveReel(w, r, local)
		return true
	}
	if r.Method == "POST" && r.URL.Path == "/api/studio/draft" {
		app.saveDraft(w, r)
		return true
	}
	if r.Method == "POST" && (r.URL.Path == "/api/studio/save" || r.URL.Path == "/api/studio/check") {
		app.verifyAndSave(w, r)
		return true
	}
	if r.Method == "GET" && r.URL.Path == "/api/studio/qr" {
		app.pairingCode(w, r, local)
		return true
	}
	if r.Method == "GET" && r.URL.Path == "/api/studio/engine" {
		engine, err := loadEngine()
		if err == nil && r.URL.Query().Get("probe") == "1" {
			var file string
			file, err = app.snapshotCatalog().resolve("studio/Una sala al tramonto.mp4")
			if err == nil {
				_, err = durationMS(file)
			}
		}
		if err != nil {
			answer(w, map[string]any{"ready": false, "detail": err.Error()})
		} else {
			answer(w, map[string]any{"ready": true, "detail": "LibVLC " + engine.version + " · 64 bit"})
		}
		return true
	}
	if r.Method == "GET" && r.URL.Path == "/api/studio/selected-cover" {
		app.Lock()
		key := app.config.Project.Cover
		app.Unlock()
		target := "/static/sala.webp"
		if key != "" {
			target = "/api/studio/image?size=cover&path=" + url.QueryEscape(key)
		}
		http.Redirect(w, r, target, http.StatusTemporaryRedirect)
		return true
	}
	if r.Method == "GET" && r.URL.Path == "/api/studio/image" {
		file, err := app.snapshotCatalog().resolve(r.URL.Query().Get("path"))
		if err != nil || mediaKind(file) != "image" {
			if r.URL.Query().Get("size") == "cover" {
				http.Redirect(w, r, "/static/sala.webp", http.StatusTemporaryRedirect)
				return true
			}
			reject(w, 404, errors.New("Immagine non disponibile."))
			return true
		}
		w.Header().Set("Cache-Control", "private, no-cache")
		w.Header().Set("Vary", "Cookie, X-Pin")
		w.Header().Del("Content-Type")
		if r.URL.Query().Get("size") == "cover" {
			app.serveCover(w, r, file)
			return true
		}
		http.ServeFile(w, r, file)
		return true
	}
	app.Lock()
	defer app.Unlock()
	decode := func(v any) error { return json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(v) }
	var err error
	switch r.Method + " " + r.URL.Path {
	case "GET /api/studio/project":
		for _, p := range app.config.projects() {
			if p.ID == r.URL.Query().Get("id") {
				answer(w, map[string]any{"project": p, "revision": revision(p)})
				return true
			}
		}
		reject(w, 404, errors.New("Proiezione non trovata."))
		return true
	case "GET /api/studio/library":
		answer(w, app.config.projects())
		return true
	case "GET /api/studio/displays":
		answer(w, displays())
		return true
	case "POST /api/studio/appearance":
		var a Appearance
		if err = decode(&a); err != nil {
			break
		}
		if a.RoomIcon == "" {
			a.RoomIcon = app.config.Appearance.RoomIcon
		}
		if !a.valid() {
			err = errors.New("Controlla il nome della sala e le preferenze dei riquadri.")
			break
		}
		next := app.config
		a.Cover = ""
		a.Widgets = defaultAppearance().Widgets
		next.Appearance = a
		err = app.save(next)
	case "GET /api/studio/devices", "POST /api/studio/unpair":
		if !local {
			reject(w, 403, errors.New("Gestisci i dispositivi dal PC di sala."))
			return true
		}
		if r.Method == "GET" {
			type device struct {
				ID, Name string
			}
			devices := []device{}
			for id, expires := range app.config.Devices {
				if validAssociation(expires) && len(id) == 64 {
					devices = append(devices, device{id, app.config.DeviceNames[id]})
				}
			}
			slices.SortFunc(devices, func(a, b device) int { return strings.Compare(a.ID, b.ID) })
			answer(w, devices)
			return true
		}
		var input struct{ ID string }
		if err = decode(&input); err != nil {
			break
		}
		if _, ok := app.config.Devices[input.ID]; !ok {
			reject(w, 404, errors.New("Dispositivo già scollegato."))
			return true
		}
		next := app.config
		next.Devices = maps.Clone(next.Devices)
		next.DeviceNames = maps.Clone(next.DeviceNames)
		delete(next.Devices, input.ID)
		delete(next.DeviceNames, input.ID)
		err = app.save(next)
	case "POST /api/studio/delete":
		var input struct{ ID, Base string }
		if err = decode(&input); err != nil {
			break
		}
		list := app.config.projects()
		i := slices.IndexFunc(list, func(p Project) bool { return p.ID == input.ID })
		if input.ID == "" || i < 0 {
			reject(w, 404, errors.New("Proiezione già rimossa o non disponibile."))
			return true
		}
		selected := input.ID == app.config.Project.ID
		if selected && app.running() {
			reject(w, 409, errors.New("Ferma la proiezione prima di eliminarla."))
			return true
		}
		if revision(list[i]) != input.Base {
			reject(w, 409, errors.New("La proiezione è cambiata. Riapri l’archivio prima di eliminarla."))
			return true
		}
		next := app.config
		next.Library = slices.Delete(list, i, i+1)
		if selected {
			next.Project = Project{Name: "Prima proiezione", Cut: 60, OpeningSeconds: 5, LoopSeconds: 20}
		}
		err = app.save(next)
		if err == nil && selected {
			app.state = State{Phase: "idle"}
		}
	case "POST /api/studio/display":
		if !local {
			reject(w, 403, errors.New("Scegli lo schermo dal PC di proiezione."))
			return true
		}
		if app.running() {
			err = errors.New("Ferma la proiezione prima di cambiare schermo.")
			break
		}
		var input struct{ ID string }
		if err = decode(&input); err != nil {
			break
		}
		if _, err = chooseDisplay(input.ID); err != nil {
			break
		}
		next := app.config
		next.Display = input.ID
		err = app.save(next)

	case "POST /api/studio/select", "POST /api/studio/demo":
		if app.running() {
			err = errors.New("Ferma prima la proiezione in corso.")
			break
		}
		if r.URL.Path == "/api/studio/demo" {
			p := Project{ID: "demo-sala", Name: "Una sala al tramonto", Film: "studio/Una sala al tramonto.mp4", Cut: 7, Opening: "studio/Intervallo.jpg", Closing: "studio/Ripresa.jpg", OpeningSeconds: 2, LoopSeconds: 3}
			for _, saved := range app.config.projects() {
				if saved.ID == p.ID {
					p = saved
					break
				}
			}
			err = app.storeProject(p)
			if err == nil {
				app.warmSelectedFilm()
			}
			break
		}
		var input struct{ ID string }
		if err = decode(&input); err != nil {
			break
		}
		err = errors.New("Proiezione non trovata.")
		for _, p := range app.config.projects() {
			if p.ID == input.ID {
				next := app.config
				if p.DraftStep != "" {
					err = errors.New("Completa la bozza prima di avviare la proiezione.")
					break
				}
				next.Project = p
				err = app.save(next)
				if err == nil {
					app.warmSelectedFilm()
				}
				break
			}
		}

	default:
		reject(w, 404, errors.New("Pagina non disponibile."))
		return true
	}
	if err != nil {
		reject(w, 400, err)
	} else {
		answer(w, map[string]bool{"ok": true})
	}
	return true
}

// All filesystem and decoder work happens outside the projection mutex. Saving
// rechecks the live state and the editor revision immediately before commit.
func (app *App) verifyAndSave(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Project                   Project
		Base                      string
		DraftID                   string
		SelectedOnly, ArchiveOnly bool
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&input); err != nil {
		reject(w, 400, errors.New("Progetto non leggibile."))
		return
	}
	p := input.Project
	p.DraftStep = ""
	if p.DraftEmptySequence && p.Sequence == nil {
		p.Sequence = []Segment{}
	}
	p.DraftEmptySequence = false
	app.Lock()
	catalog := app.catalog()
	screen, out, live := app.config.Display, app.config.Output, app.running()
	app.Unlock()
	report := catalog.inspect(r.Context(), p, screen, out, live)
	if !live && report.Error == "" {
		app.prepareFilmReel(report.filmPath, report.Millis, "")
	}
	if r.URL.Path == "/api/studio/check" || report.Error != "" {
		if report.Error != "" {
			w.WriteHeader(400)
		}
		answer(w, report)
		return
	}
	app.Lock()
	defer app.Unlock()
	if screen != app.config.Display || out != app.config.Output || app.running() && (!input.ArchiveOnly || p.ID != "" && app.show().ID == p.ID) {
		reject(w, 409, errors.New("La sala è occupata o le uscite sono cambiate. Salva una scheda diversa senza selezionarla."))
		return
	}
	if input.SelectedOnly && (p.ID == "" || p.ID != app.config.Project.ID) {
		reject(w, 409, errors.New("La proiezione selezionata è cambiata. Controlla la scaletta in panoramica."))
		return
	}
	if p.ID == "" {
		p.ID = token(8)
		if input.DraftID != "" {
			key, err := hex.DecodeString(input.DraftID)
			if err != nil || len(key) != 16 {
				reject(w, 400, errors.New("Identificativo della bozza non valido."))
				return
			}
			p.ID = input.DraftID
			for _, saved := range app.config.projects() {
				if saved.ID == p.ID {
					if revision(saved) == revision(p) {
						answer(w, saved)
						return
					}
					reject(w, 409, errors.New("Questa bozza è già stata salvata. Riaprila dall’archivio."))
					return
				}
			}
		}
	} else {
		list := app.config.projects()
		i := slices.IndexFunc(list, func(q Project) bool { return q.ID == p.ID })
		if i < 0 || revision(list[i]) != input.Base {
			reject(w, 409, errors.New("Un altro operatore ha modificato questo progetto. Riaprilo dall’archivio per caricare la versione salvata."))
			return
		}
	}
	if err := app.archive(p, !input.ArchiveOnly); err != nil {
		reject(w, 500, err)
		return
	}
	answer(w, p)
}

// Incomplete shows live in the room archive but never replace the show on the projector.
func (app *App) saveDraft(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Project             Project
		Base, DraftID, Step string
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&input); err != nil {
		reject(w, 400, errors.New("Bozza non leggibile."))
		return
	}
	p := input.Project
	if input.Step != "film" && input.Step != "interval" && input.Step != "review" {
		reject(w, 400, errors.New("Passaggio non valido."))
		return
	}
	p.DraftStep = input.Step
	p.DraftEmptySequence = p.Sequence != nil && len(p.Sequence) == 0
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" {
		p.Name = "Proiezione senza titolo"
	}
	if len([]rune(p.Name)) > 120 || len(p.Sequence) > 128 || len(p.LeadIn) > 128 || len(p.LeadOut) > 128 {
		reject(w, 400, errors.New("Controlla il titolo e la lunghezza della scaletta."))
		return
	}
	if p.ID == "" {
		p.ID = input.DraftID
	}
	key, err := hex.DecodeString(p.ID)
	if err != nil || len(key) != 16 {
		reject(w, 400, errors.New("Identificativo della bozza non valido."))
		return
	}
	app.Lock()
	defer app.Unlock()
	next := app.config
	list := next.projects()
	i := slices.IndexFunc(list, func(q Project) bool { return q.ID == p.ID })
	if i >= 0 {
		if list[i].DraftStep == "" || (revision(list[i]) != input.Base && revision(list[i]) != revision(p)) {
			reject(w, 409, errors.New("La bozza è cambiata. Riaprila dall’archivio."))
			return
		}
		list[i] = p
	} else {
		if input.Project.ID != "" || input.Base != "" {
			reject(w, 409, errors.New("La bozza è stata rimossa."))
			return
		}
		list = append(list, p)
	}
	next.Library = list
	if err := app.save(next); err != nil {
		reject(w, 500, err)
		return
	}
	answer(w, p)
}
