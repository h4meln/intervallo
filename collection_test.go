package main

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func changeFolder(t *testing.T, app *App, action, path string, remote bool, want int) Entry {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"Action": action, "Path": path})
	res := call(t, app, "POST", "/api/storage", string(body), remote, app.pin)
	if res.Code != want {
		t.Fatalf("storage %q got %d: %s", path, res.Code, res.Body.String())
	}
	var reply struct{ Folder Entry }
	if want == 200 {
		if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
			t.Fatal(err)
		}
	}
	return reply.Folder
}

type folderListing struct {
	Folders   []LibraryFolder
	Items     []Asset
	Root      string
	Templates []Template
}

func collection(t *testing.T, app *App, view, key string, remote bool) folderListing {
	t.Helper()
	r := call(t, app, "GET", "/api/assets?view="+view+"&path="+url.QueryEscape(key), "", remote, app.pin)
	var result folderListing
	if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &result) != nil {
		t.Fatal(r.Body.String())
	}
	return result
}

func TestDetachPreservesFolderIDsAndFiles(t *testing.T) {
	app := testApp(t)
	a, b, c := t.TempDir(), t.TempDir(), t.TempDir()
	for _, dir := range []string{a, b, c} {
		if err := os.WriteFile(filepath.Join(dir, "film.mp4"), []byte("original"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	app.config.Roots = []string{a, b}
	app.config.Project = Project{ID: "first", Name: "Sabato", Film: "0/film.mp4"}
	app.config.Library = []Project{{ID: "next", Name: "Domenica", Film: "1/film.mp4"}}
	app.config.Templates = []Template{{Name: "Cartelli", LeadIn: []Segment{{File: "0/film.mp4", Kind: "video"}}}}
	if folder := changeFolder(t, app, "", b, false, 200); folder.Path != "1/" {
		t.Fatal(folder)
	}
	for _, key := range []string{"", "import/", "0", "0/abc", "-1/", "00/", "5/"} {
		changeFolder(t, app, "detach", key, false, 400)
	}
	changeFolder(t, app, "detach", "0/", true, 403)
	changeFolder(t, app, "", c, true, 403)
	app.state.Phase = "first"
	changeFolder(t, app, "detach", "0/", false, 409)
	app.state.Phase = "idle"
	app.starting = true
	changeFolder(t, app, "detach", "0/", false, 409)
	app.starting = false
	for _, f := range collection(t, app, "files", "", false).Folders {
		if f.Path == "0/" && (!f.CanDetach || !slices.Contains(f.Used, "Sabato") || !slices.Contains(f.Used, "Modello · Cartelli")) {
			t.Fatal(f)
		}
	}
	for _, f := range collection(t, app, "files", "", true).Folders {
		if f.CanDetach || f.Location != "" {
			t.Fatal("remote storage admin", f)
		}
	}
	original := app.snapshotCatalog()
	changeFolder(t, app, "detach", "0/", false, 200)
	changeFolder(t, app, "detach", "0/", false, 400)
	if _, err := original.resolve("0/film.mp4"); err != nil {
		t.Fatal("detaching mutated existing snapshot")
	}
	if _, err := app.resolve("0/film.mp4"); err == nil {
		t.Fatal("removed root still active")
	}
	if _, err := app.resolve("0/main.go"); err == nil {
		t.Fatal("empty root granted access to working directory")
	}
	if _, err := app.catalog().browse("0/"); err == nil {
		t.Fatal("detached root still browsable")
	}
	if r := call(t, app, "GET", "/api/files", "", true, app.pin); strings.Contains(r.Body.String(), `"0/"`) || !strings.Contains(r.Body.String(), `"1/"`) {
		t.Fatal(r.Body.String())
	}
	if f := changeFolder(t, app, "", c, false, 200); f.Path != "2/" {
		t.Fatal("reused folder ID", f)
	}
	cfg, err := readConfig(app.configPath)
	if err != nil {
		t.Fatal(err)
	}
	app.config = cfg
	if file, err := app.resolve("1/film.mp4"); err != nil || file != filepath.Join(b, "film.mp4") {
		t.Fatal(file, err)
	}
	missing := collection(t, app, "missing", "", false)
	if len(missing.Items) != 1 || missing.Items[0].File != "0/film.mp4" {
		t.Fatal(missing)
	}
	if f := changeFolder(t, app, "", a, false, 200); f.Path != "0/" {
		t.Fatal("lost old folder ID", f)
	}
	restored, err := app.resolve(app.config.Project.Film)
	if err != nil || restored != filepath.Join(a, "film.mp4") {
		t.Fatal(restored, err)
	}
	if data, err := os.ReadFile(restored); err != nil || string(data) != "original" {
		t.Fatal("source file altered")
	}
	if len(collection(t, app, "missing", "", false).Items) != 0 {
		t.Fatal("still missing")
	}
}

func TestCollectionSeparatesFoldersFromStock(t *testing.T) {
	app := testApp(t)
	dir := t.TempDir()
	for _, key := range []string{"Sala/film.MP4", "cover.jpg", "notes.txt"} {
		path := filepath.Join(dir, key)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("media"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	f := changeFolder(t, app, "", dir, false, 200)
	if f.Path != "0/" || f.Name != filepath.Base(dir) || f.Kind != "folder" {
		t.Fatal(f)
	}
	linked, err := app.registerLink(filepath.Join(dir, "cover.jpg"), "media")
	if err != nil || linked.Kind != "image" {
		t.Fatal(linked, err)
	}
	if _, err := app.registerLink(filepath.Join(dir, "notes.txt"), "media"); err == nil {
		t.Fatal("accepted unsupported file")
	}
	video, err := app.registerLink(filepath.Join(dir, "Sala", "film.MP4"), "media")
	if err != nil || video.Kind != "video" {
		t.Fatal(video, err)
	}
	key := "import/abc/Cartello.png"
	app.config.Included = []string{key, "0/cover.jpg", "0/Sala/film.MP4"}
	app.config.Designs = map[string]CardDesign{key: {Title: "Personalizzato"}}
	app.config.Library = []Project{{Name: "Sabato", Film: "0/Sala/film.MP4"}}
	app.config.Templates = []Template{{Name: "Serata"}}
	root := collection(t, app, "files", "", false)
	if len(root.Folders) != 1 || len(root.Items) != 2 || len(root.Templates) != 0 {
		t.Fatal(root)
	}
	for _, item := range root.Items {
		if !strings.HasPrefix(item.File, "linked/") {
			t.Fatal(item)
		}
	}
	files := collection(t, app, "files", "0/", true)
	if len(files.Folders) != 1 || files.Folders[0].Path != "0/Sala" || files.Folders[0].CanDetach || len(files.Items) != 1 || files.Items[0].File != "0/cover.jpg" {
		t.Fatal(files)
	}
	nested := collection(t, app, "files", "0/Sala", true)
	if len(nested.Items) != 1 || !slices.Contains(nested.Items[0].Used, "Sabato") || nested.Items[0].Kind != "video" {
		t.Fatal(nested)
	}
	stock := collection(t, app, "stock", "", true)
	if len(stock.Templates) != 1 || len(stock.Folders) != 0 || !slices.ContainsFunc(stock.Items, func(a Asset) bool { return a.Design != nil && a.Design.Title == "Personalizzato" }) {
		t.Fatal(stock)
	}
	for _, item := range stock.Items {
		if item.Design == nil && !strings.HasPrefix(item.File, "studio/") {
			t.Fatal(item)
		}
	}
	for _, path := range []string{"0/../", "0/Sala/../../", "1/", "0/cover.jpg", "0", "linked/", "import/abc", "0/Sala\\.."} {
		if r := call(t, app, "GET", "/api/assets?view=files&path="+url.QueryEscape(path), "", true, app.pin); r.Code == 200 {
			t.Fatal("unexpected listing", path)
		}
	}
	if err := os.Rename(filepath.Join(dir, "Sala", "film.MP4"), filepath.Join(dir, "Sala", "nuovo.mp4")); err != nil {
		t.Fatal(err)
	}
	after := collection(t, app, "files", "0/Sala", true)
	if len(after.Items) != 2 || !slices.ContainsFunc(after.Items, func(a Asset) bool { return a.File == "0/Sala/film.MP4" && !a.Available }) {
		t.Fatal(after)
	}
}
