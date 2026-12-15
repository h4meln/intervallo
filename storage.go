package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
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
			entries = append(entries, Entry{filepath.Base(root), fmt.Sprintf("%d/", i), "folder"})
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
		if kind == "" || file.Type()&os.ModeSymlink != 0 {
			continue
		}
		entries = append(entries, Entry{file.Name(), strings.TrimSuffix(key, "/") + "/" + file.Name(), kind})
	}
	return entries, nil
}
