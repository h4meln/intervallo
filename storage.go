package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

type mediaCatalog struct {
	linked          map[string]string
	roots           []string
	base, importDir string
}

func (app *App) catalog() mediaCatalog {
	return mediaCatalog{app.config.Linked, app.config.Roots, filepath.Dir(app.configPath), app.importDir}
}
func (app *App) snapshotCatalog() mediaCatalog      { app.Lock(); defer app.Unlock(); return app.catalog() }
func (app *App) resolve(key string) (string, error) { return app.catalog().resolve(key) }
func (catalog mediaCatalog) resolve(key string) (string, error) {
	if path, ok := catalog.linked[key]; ok {
		current, err := filepath.EvalSymlinks(path)
		if err != nil || !strings.EqualFold(current, path) {
			return "", errors.New("File collegato spostato o non disponibile.")
		}
		return current, nil
	}
	var seconds int
	if strings.HasPrefix(key, "studio/Conto alla rovescia ") {
		if _, err := fmt.Sscanf(key, "studio/Conto alla rovescia %d s.mp4", &seconds); err == nil && seconds >= 1 && seconds <= 60 && key == countdownName(seconds) {
			return countdownFile(filepath.Join(catalog.base, "Studio-v1"), seconds)
		}
	}
	if file, ok := defaultFiles[key]; ok {
		return filepath.Join(catalog.base, "Studio-v1", file), nil
	}
	roots := append([]string{catalog.importDir}, catalog.roots...)
	for i, root := range roots {
		if root == "" {
			continue
		}
		prefix := "import/"
		if i > 0 {
			prefix = fmt.Sprintf("%d/", i-1)
		}
		if !strings.HasPrefix(key, prefix) {
			continue
		}
		relative := filepath.FromSlash(strings.TrimPrefix(key, prefix))
		if relative != "" && !filepath.IsLocal(relative) {
			break
		}
		file, err := filepath.EvalSymlinks(filepath.Join(root, relative))
		if err != nil {
			break
		}
		rel, err := filepath.Rel(root, file)
		if err == nil && filepath.IsLocal(rel) {
			return file, nil
		}
		break
	}
	return "", errors.New("Elemento non disponibile nelle cartelle autorizzate.")
}

type Entry struct{ Name, Path, Kind string }

func (catalog mediaCatalog) browse(key string) ([]Entry, error) {
	entries := []Entry{}
	if key == "import/" {
		dirs, _ := os.ReadDir(catalog.importDir)
		for _, dir := range dirs {
			if !dir.IsDir() || strings.HasPrefix(dir.Name(), ".") {
				continue
			}
			files, _ := os.ReadDir(filepath.Join(catalog.importDir, dir.Name()))
			for _, file := range files {
				if kind := mediaKind(file.Name()); file.Type().IsRegular() && kind != "" {
					entries = append(entries, Entry{file.Name(), "import/" + dir.Name() + "/" + file.Name(), kind})
				}
			}
		}
		return entries, nil
	}
	if key == "" {
		entries = append(entries, Entry{"Importati", "import/", "folder"})
		for i, root := range catalog.roots {
			if root != "" {
				entries = append(entries, folderEntry(i, root))
			}
		}
		return entries, nil
	}
	dir, err := catalog.resolve(key)
	if err != nil {
		return nil, err
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return nil, errors.New("Impossibile leggere questa cartella.")
	}
	for _, file := range files {
		kind := mediaKind(file.Name())
		if file.IsDir() {
			kind = "folder"
		}
		if kind == "" || file.Type()&os.ModeSymlink != 0 || !file.IsDir() && !file.Type().IsRegular() {
			continue
		}
		entries = append(entries, Entry{file.Name(), strings.TrimSuffix(key, "/") + "/" + file.Name(), kind})
	}
	return entries, nil
}

func rootName(path string) string {
	name := filepath.Base(path)
	if name == "." || name == "\\" {
		parts := strings.Split(strings.TrimRight(path, "\\"), "\\")
		return parts[len(parts)-1]
	}
	return name
}

func folderEntry(index int, path string) Entry {
	return Entry{rootName(path), strconv.Itoa(index) + "/", "folder"}
}

// Projects, recovery points and browser drafts refer to "index/relative/path".
// Never compact Roots or give an old index to a different directory.
func rootFingerprint(path string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.ToLower(path))))
}

func (app *App) detachRoot(key string) error {
	index, err := strconv.Atoi(strings.TrimSuffix(key, "/"))
	next := app.config
	if err != nil || index < 0 || index >= len(next.Roots) || key != strconv.Itoa(index)+"/" || next.Roots[index] == "" {
		return errors.New("Cartella non più collegata. Aggiorna la libreria.")
	}
	next.Roots = slices.Clone(next.Roots)
	next.DetachedRoots = maps.Clone(next.DetachedRoots)
	if next.DetachedRoots == nil {
		next.DetachedRoots = make(map[string]int)
	}
	next.DetachedRoots[rootFingerprint(next.Roots[index])] = index
	next.Roots[index] = ""
	return app.save(next)
}

func (app *App) attachRoot(resolved string) (Entry, error) {
	next := app.config
	for i, root := range next.Roots {
		if strings.EqualFold(root, resolved) {
			return folderEntry(i, root), nil
		}
	}
	next.Roots = slices.Clone(next.Roots)
	hash := rootFingerprint(resolved)
	index, restore := next.DetachedRoots[hash]
	if restore && index >= 0 && index < len(next.Roots) && next.Roots[index] == "" {
		next.DetachedRoots = maps.Clone(next.DetachedRoots)
		delete(next.DetachedRoots, hash)
		next.Roots[index] = resolved
	} else {
		index = len(next.Roots)
		next.Roots = append(next.Roots, resolved)
	}
	return folderEntry(index, resolved), app.save(next)
}

func (app *App) storageAPI(w http.ResponseWriter, r *http.Request, local bool) {
	var in struct{ Action, Path string }
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&in)
	if !local {
		reject(w, 403, errors.New("Gestisci le cartelle dal PC di proiezione."))
		return
	}
	if err != nil || in.Action != "" && in.Action != "detach" {
		reject(w, 400, errors.New("Richiesta non valida."))
		return
	}
	// Connecting a NAS can be slow. Never wait for it under the playback lock.
	var resolved string
	if in.Action != "detach" {
		path := strings.Trim(strings.TrimSpace(in.Path), "\"")
		if !filepath.IsAbs(path) {
			reject(w, 400, errors.New("Inserisci un percorso assoluto, per esempio D:\\Cinema o \\\\server\\film."))
			return
		}
		resolved, err = filepath.EvalSymlinks(path)
		if err != nil {
			reject(w, 400, errors.New("Cartella non raggiungibile. Controlla il percorso e i permessi di Windows."))
			return
		}
		info, err := os.Stat(resolved)
		if err != nil || !info.IsDir() {
			reject(w, 400, errors.New("Il percorso deve indicare una cartella leggibile."))
			return
		}
	}
	app.Lock()
	defer app.Unlock()
	if app.running() || app.starting {
		reject(w, 409, errors.New("Ferma la proiezione prima di modificare le cartelle della sala."))
		return
	}
	var folder Entry
	if in.Action == "detach" {
		err = app.detachRoot(in.Path)
	} else {
		folder, err = app.attachRoot(resolved)
	}
	if err != nil {
		reject(w, 400, err)
		return
	}
	answer(w, map[string]any{"ok": true, "folder": folder})
}
