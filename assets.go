package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

type Template struct {
	ID, Name                  string
	Sequence, LeadIn, LeadOut []Segment
	AutoResume, RepeatFinal   bool
	MaxWait                   int
	BreakMode                 string
}
type Asset struct {
	File, Kind, Origin string
	Design             *CardDesign
	Seconds            int
	Available, Active  bool
	Used               []string
}

func uses(p Project, key string) bool {
	return key != "" && (p.Cover == key || slices.ContainsFunc(p.sources(), func(f Source) bool { return f.Key == key }))
}

type LibraryFolder struct {
	Entry
	Location  string `json:",omitempty"`
	Used      []string
	CanDetach bool
}

func (app *App) listAssets(view, folder string, local bool) (map[string]any, error) {
	app.Lock()
	cfg, catalog, live, active := app.config, app.catalog(), app.running(), app.show()
	app.Unlock()
	if view == "templates" {
		return map[string]any{"templates": cfg.Templates}, nil
	}
	folders := []LibraryFolder{}
	owners := map[string][]string{}
	listed := map[string]bool{}
	assets := map[string]*Asset{}
	add := func(key, owner string, d *CardDesign, n int) {
		if view == "files" && folder == "" && owner != "" {
			id, _, ok := strings.Cut(key, "/")
			if ok && !slices.Contains(owners[id+"/"], owner) {
				owners[id+"/"] = append(owners[id+"/"], owner)
			}
		}
		if key == "" || cfg.Hidden[key] {
			return
		}
		a := assets[key]
		if a == nil {
			o := "Collegato"
			if strings.HasPrefix(key, "import/") {
				o = "Importato"
			} else if strings.HasPrefix(key, "studio/") {
				o = "Repertorio"
			}
			a = &Asset{File: key, Kind: mediaKind(key), Origin: o, Active: live && uses(active, key)}
			assets[key] = a
		}
		if owner != "" && !slices.Contains(a.Used, owner) {
			a.Used = append(a.Used, owner)
		}
		if d != nil {
			a.Design = d
		}
		if n > 0 {
			a.Seconds = n
		}
	}
	for _, k := range cfg.Included {
		if d, ok := cfg.Designs[k]; ok {
			add(k, "", &d, 0)
		} else {
			add(k, "", nil, 0)
		}
	}
	for k := range cfg.Linked {
		add(k, "", nil, 0)
	}
	for k := range defaultFiles {
		// In the stock gallery show the master countdown only if saved or used.
		if view == "stock" && k == countdownName(60) {
			continue
		}
		add(k, "", nil, 0)
	}
	var imports []Entry
	if view == "" || view == "files" && (folder == "import/" || folder == "") {
		imports, _ = catalog.browse("import/")
	}
	for _, e := range imports {
		add(e.Path, "", nil, 0)
	}
	design := func(d CardDesign) *CardDesign {
		if d == (CardDesign{}) {
			return nil
		}
		return &d
	}
	for _, p := range cfg.projects() {
		add(p.Film, p.Name, nil, 0)
		add(p.Cover, p.Name, nil, 0)
		if p.Sequence == nil {
			add(p.Opening, p.Name, design(p.Cards["Opening"]), p.OpeningSeconds)
			add(p.Loop, p.Name, nil, 0)
			add(p.Closing, p.Name, design(p.Cards["Closing"]), p.ResumeSeconds)
		}
		for _, s := range slices.Concat(p.LeadIn, p.Sequence, p.LeadOut) {
			add(s.File, p.Name, s.Design, s.NaturalSeconds)
		}
	}
	for _, t := range cfg.Templates {
		for _, s := range slices.Concat(t.LeadIn, t.Sequence, t.LeadOut) {
			add(s.File, "Modello · "+t.Name, s.Design, s.NaturalSeconds)
		}
	}
	// Enumerate only the open directory. In particular, rendering the top
	// level must not wait for an offline NAS or stat every file on it.
	prefix := ""
	var rootTitle string
	if view == "files" {
		if folder == "" {
			for i, root := range cfg.Roots {
				if root == "" {
					continue
				}
				entry := folderEntry(i, root)
				f := LibraryFolder{Entry: entry, Used: owners[entry.Path], CanDetach: local}
				if local {
					f.Location = root
				}
				folders = append(folders, f)
			}
		} else if folder == "import/" {
			rootTitle = "Importati"
		} else {
			id, sub, ok := strings.Cut(folder, "/")
			i, err := strconv.Atoi(id)
			if !ok || err != nil || i < 0 || i >= len(cfg.Roots) || cfg.Roots[i] == "" || strconv.Itoa(i) != id ||
				strings.Contains(sub, "\\") || sub != "" && filepath.ToSlash(filepath.Clean(sub)) != sub {
				return nil, errors.New("Cartella non disponibile. Torna alla libreria.")
			}
			rootTitle = rootName(cfg.Roots[i])
			entries, err := catalog.browse(folder)
			if err != nil {
				return nil, err
			}
			prefix = strings.TrimSuffix(folder, "/") + "/"
			for _, entry := range entries {
				if entry.Kind == "folder" {
					folders = append(folders, LibraryFolder{Entry: entry})
				} else {
					add(entry.Path, "", nil, 0)
					listed[entry.Path] = true
				}
			}
		}
	}
	list := []*Asset{}
	hasImports := false
	for _, a := range assets {
		stock := strings.HasPrefix(a.File, "studio/") || a.Design != nil
		switch view {
		case "stock":
			if !stock {
				continue
			}
		case "files":
			if stock {
				continue
			}
			if strings.HasPrefix(a.File, "import/") {
				hasImports = true
			}
			switch folder {
			case "":
				if !strings.HasPrefix(a.File, "linked/") {
					continue
				}
			case "import/":
				if !strings.HasPrefix(a.File, "import/") {
					continue
				}
			default:
				rel, ok := strings.CutPrefix(a.File, prefix)
				if !ok || strings.Contains(rel, "/") {
					continue
				}
			}
		case "missing":
			if stock {
				continue
			}
		}
		if listed[a.File] {
			a.Available = true
		} else {
			path, e := catalog.resolve(a.File)
			a.Available = e == nil && stamp(path).Size > 0
		}
		if view == "missing" && a.Available {
			continue
		}
		list = append(list, a)
	}
	slices.SortFunc(list, func(a, b *Asset) int { return strings.Compare(filepath.Base(a.File), filepath.Base(b.File)) })
	if folder == "" && hasImports {
		folders = append(folders, LibraryFolder{Entry: Entry{"Importati", "import/", "folder"}})
	}
	slices.SortFunc(folders, func(a, b LibraryFolder) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	out := map[string]any{"items": list, "folders": folders, "root": rootTitle}
	if view == "" || view == "stock" {
		out["templates"] = cfg.Templates
	}
	return out, nil
}
func relink(p *Project, old, key string) {
	for _, v := range []*string{&p.Film, &p.Cover, &p.Opening, &p.Loop, &p.Closing} {
		if *v == old {
			*v = key
		}
	}
	for _, list := range [][]Segment{p.LeadIn, p.Sequence, p.LeadOut} {
		for i := range list {
			if list[i].File == old {
				list[i].File = key
			}
		}
	}
}
func (app *App) assetsAPI(w http.ResponseWriter, r *http.Request, local bool) {
	path := r.URL.Path
	if r.Method == "GET" && path == "/api/assets" {
		q := r.URL.Query()
		data, err := app.listAssets(q.Get("view"), q.Get("path"), local)
		if err != nil {
			reject(w, 400, err)
			return
		}
		answer(w, data)
		return
	}
	if r.Method == "GET" && path == "/api/sound" {
		app.Lock()
		out := app.config.Output
		app.Unlock()
		answer(w, map[string]any{"output": out, "devices": audioDevices()})
		return
	}
	if r.Method == "GET" && path == "/api/assets/tracks" {
		file, err := app.snapshotCatalog().resolve(r.URL.Query().Get("path"))
		if err != nil || mediaKind(file) != "video" {
			reject(w, 400, errors.New("Video non disponibile."))
			return
		}
		length, a, s, err := mediaInfo(file, true)
		if err == nil {
			app.prepareFilmReel(file, length, "")
		}
		answer(w, map[string]any{"audio": a, "subs": s})
		return
	}
	var in struct {
		File, Key, Action, ID string
		Design                *CardDesign
		Template              Template
		Output                SoundSettings
	}
	if r.Method != "POST" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in) != nil {
		reject(w, 400, errors.New("Richiesta non valida."))
		return
	}
	if path == "/api/sound" {
		if !local {
			reject(w, 403, errors.New("Configura l’audio dal PC di sala."))
			return
		}
		o := in.Output
		if o.Volume < 0 || o.Volume > 100 || len([]rune(o.Courtesy)) > 160 || strings.ContainsRune(o.Courtesy, 0) || o.Device != "" && !slices.ContainsFunc(audioDevices(), func(d AudioDevice) bool { return o.Device == d.ID }) {
			reject(w, 400, errors.New("Controlla uscita, volume e messaggio."))
			return
		}
		o.Courtesy = strings.TrimSpace(o.Courtesy)
		if o.Courtesy == "" {
			o.UseCourtesy = false
		}
		app.Lock()
		defer app.Unlock()
		if app.running() {
			reject(w, 409, errors.New("Attendi la fine della proiezione."))
			return
		}
		if in.Action == "test" {
			if err := app.soundTest(o); err != nil {
				reject(w, 400, err)
				return
			}
		} else {
			next := app.config
			next.Output = o
			next.CourtesySet = true
			if err := app.save(next); err != nil {
				reject(w, 500, err)
				return
			}
		}
		answer(w, true)
		return
	}
	if in.Action == "copy" {
		app.Lock()
		busy := app.running()
		app.Unlock()
		if busy {
			reject(w, 409, errors.New("Copia disponibile a sala ferma."))
			return
		}
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(4 * time.Hour))
		entry, err := app.localCopy(r.Context(), in.File)
		if err != nil {
			reject(w, 400, err)
			return
		}
		answer(w, entry)
		return
	}
	app.Lock()
	defer app.Unlock()
	var cfg Config
	raw, _ := json.Marshal(app.config)
	_ = json.Unmarshal(raw, &cfg)
	if in.Action != "include" && app.running() && uses(app.show(), in.File) {
		reject(w, 409, errors.New("Contenuto in uso in sala."))
		return
	}
	switch in.Action {
	case "include":
		if mediaKind(in.File) == "" || app.catalog().checkAsset(in.File, mediaKind(in.File)) != nil {
			reject(w, 400, errors.New("File non disponibile."))
			return
		}
		if !slices.Contains(cfg.Included, in.File) {
			cfg.Included = append(cfg.Included, in.File)
		}
		if d := in.Design; d != nil && mediaKind(in.File) == "image" && strings.HasPrefix(in.File, "import/") {
			if len(d.Title) > 256 || len(d.Subtitle) > 400 || len(d.Style)+len(d.Font)+len(d.Position)+len(d.Scale) > 128 {
				reject(w, 400, errors.New("Cartello non valido."))
				return
			}
			if cfg.Designs == nil {
				cfg.Designs = map[string]CardDesign{}
			}
			cfg.Designs[in.File] = *d
		}
		delete(cfg.Hidden, in.File)
	case "template":
		t := in.Template
		t.ID = token(12)
		t.Name = strings.TrimSpace(t.Name)
		if len(t.Name) == 0 || len(t.Name) > 120 || len(t.Sequence) > 128 || len(t.LeadIn) > 128 || len(t.LeadOut) > 128 || len(cfg.Templates) >= 256 {
			reject(w, 400, errors.New("Controlla nome e lunghezza del modello."))
			return
		}
		cfg.Templates = append(cfg.Templates, t)
	case "remove":
		cfg.Templates = slices.DeleteFunc(cfg.Templates, func(t Template) bool { return in.ID == t.ID })
	case "hide":
		cfg.Hidden = maps.Clone(cfg.Hidden)
		if cfg.Hidden == nil {
			cfg.Hidden = map[string]bool{}
		}
		cfg.Hidden[in.File] = true
	case "link":
		if in.File == "" || app.catalog().checkAsset(in.Key, mediaKind(in.File)) != nil {
			reject(w, 400, errors.New("Scegli un file dello stesso tipo."))
			return
		}
		relink(&cfg.Project, in.File, in.Key)
		for i := range cfg.Library {
			relink(&cfg.Library[i], in.File, in.Key)
		}
		for i, k := range cfg.Included {
			if k == in.File {
				cfg.Included[i] = in.Key
			}
		}
		for _, t := range cfg.Templates {
			relink(&Project{Sequence: t.Sequence, LeadIn: t.LeadIn, LeadOut: t.LeadOut}, in.File, in.Key)
		}
		if in.File != in.Key {
			if cfg.Hidden == nil {
				cfg.Hidden = map[string]bool{}
			}
			cfg.Hidden[in.File] = true
		}
		delete(cfg.Hidden, in.Key)
	default:
		reject(w, 400, errors.New("Azione non disponibile."))
		return
	}
	if err := app.save(cfg); err != nil {
		reject(w, 500, err)
		return
	}
	answer(w, true)
}
func (app *App) localCopy(ctx context.Context, key string) (Entry, error) {
	var empty Entry
	select {
	case app.importSlot <- struct{}{}:
		defer func() { <-app.importSlot }()
	default:
		return empty, errors.New("Importazione in corso.")
	}
	src, err := app.snapshotCatalog().resolve(key)
	if err != nil || mediaKind(src) == "" || !networkFile(src) {
		return empty, errors.New("Scegli una risorsa di rete.")
	}
	before := stamp(src)
	if err = os.MkdirAll(app.importDir, 0700); err != nil {
		return empty, err
	}
	var free uint64
	ok, _, _ := kernel32.NewProc("GetDiskFreeSpaceExW").Call(uintptr(unsafe.Pointer(syscall.StringToUTF16Ptr(app.importDir))), uintptr(unsafe.Pointer(&free)), 0, 0)
	if ok == 0 || free < uint64(before.Size)+(64<<20) {
		return empty, errors.New("Spazio libero insufficiente.")
	}
	f, err := os.Open(src)
	if err != nil {
		return empty, err
	}
	defer f.Close()
	tmp, err := os.MkdirTemp(app.importDir, ".copy-")
	if err != nil {
		return empty, err
	}
	name := filepath.Base(src)
	path := filepath.Join(tmp, name)
	defer func() { _ = os.Remove(path); _ = os.Remove(tmp) }()
	out, err := os.Create(path)
	if err != nil {
		return empty, err
	}
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(out, sum), f)
	closeErr := out.Close()
	if err != nil || closeErr != nil || n != before.Size || stamp(src) != before || ctx.Err() != nil {
		return empty, errors.New("Copia incompleta.")
	}
	check, err := os.Open(path)
	if err != nil {
		return empty, err
	}
	verify := sha256.New()
	_, err = io.Copy(verify, check)
	_ = check.Close()
	if err != nil || !slices.Equal(sum.Sum(nil), verify.Sum(nil)) {
		return empty, errors.New("Verifica della copia non riuscita.")
	}
	id := token(8)
	if err = os.Rename(tmp, filepath.Join(app.importDir, id)); err != nil {
		return empty, err
	}
	return Entry{name, "import/" + id + "/" + name, mediaKind(name)}, nil
}
func (app *App) soundTest(o SoundSettings) error {
	e, err := loadEngine()
	if err != nil {
		return err
	}
	path := filepath.Join(filepath.Dir(app.configPath), "prova-audio.wav")
	if err := writeTone(path); err != nil {
		return err
	}
	m := e.media(path)
	if m == 0 {
		return fmt.Errorf("Prova audio non disponibile.")
	}
	defer e.call("media_release", m)
	v := e.call("media_player_new_from_media", m)
	if v == 0 {
		return errors.New("Audio non disponibile.")
	}
	defer e.call("media_player_release", v)
	p := Player{engine: e, sound: o}
	p.route(v)
	if int32(e.call("media_player_play", v)) != 0 {
		return errors.New("Uscita audio non raggiungibile.")
	}
	defer e.call("media_player_stop", v)
	time.Sleep(950 * time.Millisecond)
	if e.call("media_player_get_state", v) == 7 {
		return errors.New("Riproduzione audio fallita.")
	}
	return nil
}
func writeTone(path string) error {
	var b bytes.Buffer
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, uint32(36+32000))
	b.WriteString("WAVEfmt ")
	for _, n := range []uint32{16, 0x10001, 20000, 40000, 0x100002} {
		binary.Write(&b, binary.LittleEndian, n)
	}
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, uint32(32000))
	for i := 0; i < 16000; i++ {
		binary.Write(&b, binary.LittleEndian, int16(3200*math.Sin(float64(i)*2*math.Pi*440/20000)*math.Sin(float64(i)*math.Pi/16000)))
	}
	return writeAtomic(path, b.Bytes())
}
