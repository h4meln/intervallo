package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

type CardDesign struct {
	Title, Subtitle, Style string
	Font, Position, Scale  string `json:",omitempty"`
}
type Project struct {
	BreakMode                                       string    `json:",omitempty"`
	ResumeAtMS                                      *int      `json:",omitempty"`
	MaxWait                                         int       `json:",omitempty"`
	RepeatFinal                                     bool      `json:",omitempty"`
	AudioTrack, Subtitle                            *int      `json:",omitempty"`
	DraftStep                                       string    `json:",omitempty"`
	LeadIn                                          []Segment `json:",omitempty"`
	Cover                                           string    `json:"Cover,omitempty"`
	Sequence                                        []Segment `json:",omitempty"`
	DraftEmptySequence                              bool      `json:",omitempty"`
	AutoResume                                      bool      `json:",omitempty"`
	CutMillis                                       int       `json:",omitempty"`
	Cards                                           map[string]CardDesign
	ID                                              string
	Name, Film, Opening, Loop, Closing              string
	Cut, OpeningSeconds, LoopSeconds, ResumeSeconds int
}
type Config struct {
	Included    []string `json:",omitempty"`
	RoomID      string
	Output      SoundSettings
	Templates   []Template        `json:",omitempty"`
	Hidden      map[string]bool   `json:",omitempty"`
	DeviceNames map[string]string `json:",omitempty"`
	Devices     map[string]int64  `json:"Devices,omitempty"`
	Linked      map[string]string
	Library     []Project
	Appearance  Appearance
	Display     string
	Roots       []string
	Project     Project
}
type State struct {
	Paused              bool
	SegmentIndex        int
	Rehearsal           bool
	Phase, Error        string
	Position, Remaining int
}
type App struct {
	runtimeState
	hub              *Coordinator
	port             int
	covers           coverCache
	onRoomIconChange func()
	quit             chan struct{}
	resumeMS         int
	recovery         string
	sync.Mutex
	config          Config
	state           State
	configPath, pin string
	localURLs       []string
	vlc             *Player
	deadline        time.Time
	importDir       string
	importSlot      chan struct{}
}

func token(bytes int) string {
	data := make([]byte, bytes)
	if _, err := rand.Read(data); err != nil {
		panic(err)
	}
	return hex.EncodeToString(data)
}

func main() {
	base, err := os.UserConfigDir()
	if err != nil {
		showFailure(err)
		return
	}
	dir := filepath.Join(base, "Intervallo")
	if err := os.MkdirAll(dir, 0700); err != nil {
		showFailure(err)
		return
	}
	mutex, class, err := lockInstance(dir)
	if err != nil {
		showFailure(err)
		return
	}
	if mutex == 0 {
		return
	}
	defer syscall.CloseHandle(mutex)
	app := &App{quit: make(chan struct{}), configPath: filepath.Join(dir, "progetto.json"), pin: strings.ToUpper(token(4)), importDir: filepath.Join(dir, "Importati"), importSlot: make(chan struct{}, 1)}
	app.config.Project = Project{Name: "Prima proiezione", Cut: 60, OpeningSeconds: 5, LoopSeconds: 20}
	app.state.Phase = "idle"
	if err := app.restoreConfig(); err != nil {
		showFailure(err)
		return
	}

	if app.config.Appearance.RoomIcon == "" {
		app.config.Appearance.RoomIcon = roomIcons[0].Key
	}
	if !app.config.Appearance.valid() {
		app.config.Appearance = defaultAppearance()
	}
	if app.config.Project.ID == "" && app.config.Project.Film != "" {
		app.config.Project.ID = "prima-proiezione"
	}
	if err := app.installMedia(); err != nil {
		showFailure(err)
		return
	}
	if err := app.initializeRoom(); err != nil {
		showFailure(err)
		return
	}
	listener, err := net.Listen("tcp4", "0.0.0.0:18765")
	if err != nil {
		listener, err = net.Listen("tcp4", "0.0.0.0:0")
	}
	if err != nil {
		showFailure(err)
		return
	}
	port := listener.Addr().(*net.TCPAddr).Port
	local := fmt.Sprintf("http://127.0.0.1:%d", port)
	app.port = port
	app.localURLs = addresses(port)
	app.startCoordinator(dir)
	fmt.Println("INTERVALLO")
	fmt.Println("Regia:", local)
	fmt.Println("Secondo PC:", strings.Join(app.localURLs, "   "))
	fmt.Println("PIN:", app.pin)
	fmt.Println("La regia resta attiva in background.")
	go app.run()
	go app.watchOutputs()
	server := &http.Server{Handler: http.HandlerFunc(app.serve), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 65 * time.Second}
	if err := runStudio(app, server, listener, local, class); err != nil && err != http.ErrServerClosed {
		showFailure(err)
	}
}

func (app *App) save(next Config) error {
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	if old, readErr := readConfig(app.configPath); readErr == nil {
		backup, err := json.MarshalIndent(old, "", "  ")
		if err != nil {
			return err
		}
		if err = writeAtomic(app.configPath+".bak", backup); err != nil {
			return err
		}
	}
	if err := writeAtomic(app.configPath, data); err != nil {
		return err
	}

	iconChanged := app.config.Appearance.RoomIcon != next.Appearance.RoomIcon
	if revision(next.Project) != revision(app.config.Project) && !app.running() {
		app.state = State{Phase: "idle"}
		app.lastProbe = ""
		app.resumeMS = 0
		app.actualCut = 0
		app.early = false
		app.taken = false
		app.duration = 0
		app.positionMS = 0
		app.version++
	}
	app.config = next
	if iconChanged && app.vlc != nil {
		big, small := loadRoomIcons(next.Appearance.RoomIcon)
		setWindowIcons(app.vlc.screen.window, big, small)
	}
	if iconChanged && app.onRoomIconChange != nil {
		app.onRoomIconChange()
	}
	app.recovery = ""
	return nil
}

func answer(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

func reject(w http.ResponseWriter, status int, err error) {
	w.WriteHeader(status)
	answer(w, map[string]string{"error": err.Error()})
}

func (app *App) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'")
	addr, _, _ := net.SplitHostPort(r.RemoteAddr)
	host, _, _ := net.SplitHostPort(r.Host)
	ip := net.ParseIP(addr)
	hostIP := net.ParseIP(host)
	if ip == nil || hostIP == nil || (!ip.IsPrivate() && !ip.IsLoopback()) ||
		(hostIP.IsLoopback() && !ip.IsLoopback()) || (!hostIP.IsLoopback() && !hostIP.IsPrivate()) {
		http.Error(w, "Accesso disponibile sulla rete locale.", http.StatusForbidden)
		return
	}
	local := ip.IsLoopback() && hostIP.IsLoopback()
	if (r.Method == "HEAD" || r.Method == "GET") && r.URL.Path == "/api/studio/clip" {
		app.serveClip(w, r, local)
		return
	}
	if app.serveStudio(w, r) {
		return
	}
	scheme := "http://"
	if r.TLS != nil {
		scheme = "https://"
	}
	if r.Method == "POST" && (r.Header.Get("Origin") != scheme+r.Host || r.Header.Get("X-Intervallo") != "1") {
		http.Error(w, "Origine non autorizzata.", http.StatusForbidden)
		return
	}
	if r.URL.Path == "/api/access" && r.Method == "GET" {
		paired := local || app.knownDevice(r)
		payload := map[string]any{"local": local, "paired": paired}
		if local {
			payload["urls"] = app.addresses()
			payload["pin"] = app.pin
		} else if key := app.deviceKey(r); key != "" && paired {
			payload["deviceCode"] = strings.ToUpper(key[:6])
			cookie, _ := r.Cookie(app.deviceCookieName(r))
			app.rememberBrowser(w, r, cookie.Value)
		}
		answer(w, payload)
		return
	}
	if r.Method == "POST" && r.URL.Path == "/api/pair" {
		app.pairDevice(w, r)
		return
	}
	if !local && !app.knownDevice(r) && subtle.ConstantTimeCompare([]byte(strings.ToUpper(r.Header.Get("X-Pin"))), []byte(app.pin)) != 1 {
		w.Header().Set("Content-Type", "application/json")
		reject(w, 401, errors.New("Inserisci il PIN mostrato sul PC host."))
		return
	}

	// Even commands without parameters must consume their small request body.
	// On Windows a close with unread TCP data can reset the response.
	if r.Method == "POST" {
		switch r.URL.Path {
		case "/api/studio/demo", "/api/link-file", "/api/pick-folder", "/api/shutdown":
			if _, err := io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096)); err != nil {
				reject(w, 400, errors.New("Richiesta non leggibile."))
				return
			}
		}
	}
	if r.Method == "POST" && r.URL.Path == "/api/link-file" {
		app.linkFile(w, r, local)
		return
	}
	if app.operatorAPI(w, r, local) || app.studioAPI(w, r, local) {
		return
	}
	if r.Method == "POST" && r.URL.Path == "/api/import" {
		app.importMedia(w, r)
		return
	}
	if r.Method == "POST" && r.URL.Path == "/api/pick-folder" {
		w.Header().Set("Content-Type", "application/json")
		if !local {
			reject(w, 403, errors.New("Il selettore Windows è disponibile sul PC host."))
			return
		}
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Minute))
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
		defer cancel()
		path, err := pickWindows(ctx, "folder")
		if err != nil {
			reject(w, 400, err)
			return
		}
		answer(w, map[string]string{"path": path})
		return
	}
	if r.Method == "GET" && r.URL.Path == "/api/files" {
		entries, err := app.snapshotCatalog().browse(r.URL.Query().Get("path"))
		if err != nil {
			reject(w, 400, err)
		} else {
			answer(w, entries)
		}
		return
	}
	if r.Method == "GET" && r.URL.Path == "/api/duration" {
		w.Header().Set("Content-Type", "application/json")
		file, err := app.snapshotCatalog().resolve(r.URL.Query().Get("path"))
		if err != nil || mediaKind(file) != "video" {
			reject(w, 400, errors.New("Seleziona un video."))
			return
		}
		ms, err := durationMS(file)
		if err != nil {
			reject(w, 400, err)
			return
		}
		answer(w, map[string]int{"seconds": (ms + 999) / 1000, "milliseconds": ms})
		return
	}
	app.Lock()
	defer app.Unlock()
	w.Header().Set("Content-Type", "application/json")
	decode := func(value any) error { return json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(value) }
	var err error
	switch r.Method + " " + r.URL.Path {
	case "GET /api/status":
		roots := make([]string, len(app.config.Roots))
		for i, root := range app.config.Roots {
			roots[i] = filepath.Base(root)
			if local {
				roots[i] = root
			}
		}
		answer(w, app.status(roots))
		return
	case "POST /api/storage":
		if !local {
			_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, 32768))
			reject(w, 403, errors.New("Le cartelle si autorizzano dal PC host."))
			return
		}
		if app.running() {
			err = errors.New("Ferma la proiezione prima di cambiare cartella.")
			break
		}
		var request struct{ Path string }
		if err = decode(&request); err != nil {
			break
		}
		err = app.addRoot(request.Path)

	case "POST /api/shutdown":
		app.shutdownRequest(w, local)
		return

	default:
		reject(w, 404, errors.New("Comando sconosciuto."))
		return
	}
	if err != nil {
		reject(w, 400, err)
		return
	}
	answer(w, map[string]bool{"ok": true})
}

func (app *App) addRoot(path string) error {
	path = strings.Trim(strings.TrimSpace(path), "\"")
	if !filepath.IsAbs(path) {
		return errors.New("Inserisci un percorso assoluto, per esempio D:\\Cinema o \\\\server\\film.")
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return fmt.Errorf("Cartella non accessibile: %w", err)
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.IsDir() {
		return errors.New("Il percorso deve indicare una cartella leggibile.")
	}
	for _, root := range app.config.Roots {
		if strings.EqualFold(root, resolved) {
			return nil
		}
	}
	next := app.config
	next.Roots = append(append([]string{}, next.Roots...), resolved)
	return app.save(next)
}

func mediaKind(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".mkv", ".mp4", ".mov", ".avi", ".m4v", ".webm", ".ts", ".mpeg", ".mpg":
		return "video"
	case ".png", ".jpg", ".jpeg", ".bmp", ".webp":
		return "image"
	}
	return ""
}

func (app *App) validate(p Project) error { return app.catalog().validate(p) }

func (catalog mediaCatalog) validate(p Project) error {
	if p.DraftStep != "" {
		return errors.New("Completa la bozza prima di avviare la proiezione.")
	}
	if p.BreakMode != "" && p.BreakMode != "programmed" && p.BreakMode != "manual" && p.BreakMode != "none" || p.MaxWait < 0 || p.MaxWait > 86400 || p.ResumeAtMS != nil && *p.ResumeAtMS < 0 {
		return errors.New("Controlla modalità, ripresa e attesa massima.")
	}
	if strings.TrimSpace(p.Name) == "" || len(p.Name) > 120 || p.Cut < 0 || p.Cut > 86400 || p.programmed() && p.cutMS() < 1 || p.cutMS() > 86400000 ||
		p.CutMillis < 0 || p.CutMillis >= 1000 || (p.BreakMode != "none" && p.Sequence == nil && (p.OpeningSeconds < 1 || p.OpeningSeconds > 86400 || p.LoopSeconds < 1 || p.LoopSeconds > 86400 ||
		p.ResumeSeconds < 0 || p.ResumeSeconds > 86400)) {
		return errors.New("Controlla il titolo, il punto di stacco e le durate.")
	}
	if len(p.LeadIn) > 128 {
		return errors.New("Scegli al massimo 128 contenuti prima del film.")
	}
	if err := catalog.validateItems(p.LeadIn, false); err != nil {
		return fmt.Errorf("Prima del film: %w", err)
	}
	if p.BreakMode == "none" {
		return catalog.checkAsset(p.Film, "video")
	}
	if p.Sequence != nil {
		return catalog.validateSequence(p)
	}
	for _, asset := range []struct{ key, kind, label string }{
		{p.Film, "video", "film"}, {p.Opening, "image", "cartello di apertura"},
		{p.Loop, "video", "video dell’intervallo"}, {p.Closing, "image", "cartello di ripresa"},
	} {
		if asset.label == "video dell’intervallo" && asset.key == "" {
			continue
		}
		file, err := catalog.resolve(asset.key)
		if err == nil && mediaKind(file) == asset.kind {
			if info, statErr := os.Stat(file); statErr == nil && info.Mode().IsRegular() {
				continue
			}
		}
		return fmt.Errorf("Scegli un file valido per %s.", asset.label)
	}
	return nil
}

func (app *App) running() bool {
	if app.finalizing || app.vlc != nil {
		return true
	}
	switch app.state.Phase {
	case "idle", "done", "error":
		return false
	}
	return true
}

func (app *App) closePlayer() {
	if app.vlc != nil {
		app.vlc.close()
		app.vlc = nil
	}
}

func (app *App) enter(phase, key string, start, seconds int) error {
	path, err := app.resolve(key)
	if err != nil {
		return err
	}
	app.vlc.film = phase == "first" || phase == "second"
	if err := app.vlc.play(path, start, phase == "loop"); err != nil {
		return err
	}
	app.since = time.Now()
	app.positionMS = start
	app.state = State{Phase: phase, Position: start / 1000, Remaining: seconds, Rehearsal: app.state.Rehearsal}
	app.deadline = time.Time{}
	if seconds > 0 {
		app.deadline = time.Now().Add(time.Duration(seconds) * time.Second)
	}
	return nil
}

func (app *App) control(action string) error {
	if app.stopping() {
		return errors.New("Chiusura della regia in corso.")
	}
	p := app.show()
	var err error
	switch action {
	case "show-screen":
		if app.vlc == nil || !app.running() {
			return errors.New("Avvia una proiezione prima di mostrarne la finestra.")
		}
		app.vlc.screen.bringForward()
		return nil
	case "pause", "play", "back10", "forward10":
		return app.filmTransport(action)
	case "break":
		if p.BreakMode == "none" || app.vlc == nil || app.state.Phase != "first" {
			return errors.New("L’intervallo si può anticipare durante la prima parte.")
		}
		status, e := app.vlc.status()
		if e != nil {
			return e
		}
		app.state.Position = status.Time
		app.early = p.programmed() && status.TimeMS < p.cutMS()
		err = app.beginBreak(status.TimeMS)
	case "undo":
		if !app.early || !app.inBreak() {
			return errors.New("Anticipo non più annullabile.")
		}
		app.early = false
		app.taken = false
		err = app.enter("first", p.Film, app.actualCut, 0)
	case "black", "courtesy":
		if app.vlc == nil {
			return errors.New("Schermo non disponibile.")
		}
		app.protect(action)
	case "next":
		if app.state.Phase == "lead" {
			err = app.leadIn(app.state.SegmentIndex + 1)
			break
		}
		if app.state.Phase != "segment" {
			return errors.New("Nessun elemento da avanzare.")
		}
		err = app.showSegment(app.state.SegmentIndex + 1)
	case "extend", "shorten":
		if (app.state.Phase != "loop" && app.state.Phase != "segment") || app.deadline.IsZero() {
			return errors.New("Il video dell’intervallo deve essere in riproduzione.")
		}
		if action == "shorten" {
			app.deadline = app.deadline.Add(-time.Minute)
		} else {
			app.deadline = app.deadline.Add(time.Minute)
		}
	case "closing":
		if app.state.Phase != "opening" && app.state.Phase != "loop" {
			return errors.New("Intervallo non in corso.")
		}
		err = app.advance("closing", p.Closing, p.ResumeSeconds)
	case "resume":
		if app.state.Phase != "closing" && app.state.Phase != "holding" {
			return errors.New("Mostra prima il cartello di ripresa.")
		}
		err = app.resumeFilm()
	case "stop":
		if !app.running() && app.pending != nil {
			return errors.New("Conferma l’abbandono del recupero dal telecomando.")
		}
		app.finish("idle")
	default:
		return errors.New("Comando sconosciuto.")
	}
	if err != nil {
		app.fail(err)
	}
	return err
}

func (app *App) advance(phase, key string, seconds int) error {
	resume := app.resumeMS / 1000
	err := app.enter(phase, key, 0, seconds)
	app.positionMS = app.resumeMS
	app.state.Position = resume
	return err
}

func (app *App) tick() error {
	status, err := app.vlc.status()
	if err != nil {
		return err
	}
	p := app.show()
	if !app.deadline.IsZero() {
		app.state.Remaining = max(0, int(time.Until(app.deadline).Seconds()+0.999))
	}
	switch app.state.Phase {
	case "first", "second":
		if app.state.Paused {
			return nil
		}
		if status.State == "playing" {
			app.state.Position = status.Time
			app.positionMS = status.TimeMS
			if app.full && app.state.Phase == "second" && status.TimeMS >= app.resumeMS+5000 {
				app.finish("done")
				return nil
			}
			if app.full && p.BreakMode == "none" && app.state.Phase == "first" && status.TimeMS >= 5000 {
				app.resumeMS = max(0, app.duration-5000)
				return app.resumeFilm()
			}
			if app.state.Phase == "first" && p.programmed() {
				if status.LengthMS > 0 && p.cutMS() >= status.LengthMS {
					return errors.New("Scegli un punto di stacco prima della fine del film.")
				}
				if status.TimeMS >= p.cutMS() {
					app.state.Position = p.Cut
					return app.beginBreak(p.cutMS())
				}
			}
		} else if status.State == "ended" {
			if app.state.Phase == "first" && p.programmed() {
				return errors.New("Il film è terminato prima dello stacco.")
			}
			app.finish("done")
		}
	case "lead", "segment", "holding":
		if app.state.Phase == "holding" && !app.deadline.IsZero() && app.state.Remaining == 0 {
			return app.resumeFilm()
		}
		var item Segment
		if app.state.Phase == "lead" {
			if app.state.Remaining == 0 {
				return app.leadIn(app.state.SegmentIndex + 1)
			}
			item = p.LeadIn[app.state.SegmentIndex]
		} else {
			if app.state.Phase == "segment" && app.state.Remaining == 0 {
				return app.showSegment(app.state.SegmentIndex + 1)
			}
			item = p.Sequence[app.state.SegmentIndex]
		}
		if app.state.Phase == "holding" && p.finalCountdown() {
			return nil
		}
		if item.Kind == "video" && status.State == "ended" {
			if app.state.Phase == "segment" && app.state.SegmentIndex == len(p.Sequence)-1 && p.finalCountdown() {
				return app.showSegment(len(p.Sequence))
			}
			file, err := app.resolve(item.File)
			if err != nil {
				return err
			}
			return app.vlc.play(file, 0, true)
		}
	case "opening":
		if app.state.Remaining == 0 {
			if p.Loop == "" {
				app.state.Phase = "loop"
				app.state.Remaining = p.LoopSeconds
				app.deadline = time.Now().Add(time.Duration(p.LoopSeconds) * time.Second)
				return nil
			}
			return app.advance("loop", p.Loop, p.LoopSeconds)
		}
	case "loop":
		if app.state.Remaining == 0 {
			return app.advance("closing", p.Closing, p.ResumeSeconds)
		}
		if status.State == "ended" {
			path, err := app.resolve(p.Loop)
			if err != nil {
				return err
			}
			return app.vlc.play(path, 0, true)
		}
	case "closing":
		if !app.deadline.IsZero() && app.state.Remaining == 0 {
			return app.resumeFilm()
		}
	}
	return nil
}

func (app *App) run() {
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for range ticker.C {
		app.Lock()
		if app.vlc != nil {
			select {
			case action := <-app.vlc.screen.keys:
				if app.mask == "" {
					if app.control(action) == nil {
						app.changed()
					}
				}
			default:
			}
			if !app.vlc.screen.alive() {
				app.fail(errors.New("La finestra di proiezione è stata chiusa."))
				app.changed()
			}
		}
		if app.vlc != nil && app.mask == "" && app.state.Phase != "error" {
			before := app.state
			if err := app.tick(); err != nil {
				app.fail(err)
			}
			if before.Phase != app.state.Phase || before.SegmentIndex != app.state.SegmentIndex {
				app.changed()
			} else if time.Since(app.lastWrite) >= 4500*time.Millisecond {
				app.checkpoint()
			}
		}
		app.Unlock()
	}
}
