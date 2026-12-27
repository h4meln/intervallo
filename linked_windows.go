package main

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Only the native dialog supplies a path. Clients receive a stable reference to the selected file.
func (app *App) registerLink(path, kind string) (Entry, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if kind == "media" {
		kind = mediaKind(resolved)
	}
	if err != nil || !filepath.IsAbs(resolved) || kind == "" || mediaKind(resolved) != kind {
		return Entry{}, errors.New("Il file selezionato non è disponibile.")
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.Mode().IsRegular() {
		return Entry{}, errors.New("Seleziona un file leggibile.")
	}
	app.Lock()
	defer app.Unlock()
	next := app.config
	for key, existing := range next.Linked {
		if strings.EqualFold(existing, resolved) {
			return Entry{filepath.Base(resolved), key, kind}, nil
		}
	}
	key := "linked/" + token(12) + "/" + filepath.Base(resolved)
	next.Linked = maps.Clone(next.Linked)
	if next.Linked == nil {
		next.Linked = make(map[string]string)
	}
	next.Linked[key] = resolved
	if err = app.save(next); err != nil {
		return Entry{}, err
	}
	return Entry{filepath.Base(resolved), key, kind}, nil
}
func (app *App) linkFile(w http.ResponseWriter, r *http.Request, local bool) {
	if !local {
		reject(w, 403, errors.New("Collega il file dal PC host."))
		return
	}
	kind := r.URL.Query().Get("kind")
	if kind != "image" && kind != "video" && kind != "media" {
		reject(w, 400, errors.New("Tipo di file non valido."))
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(10 * time.Minute))
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()
	file, err := pickWindows(ctx, kind)
	if err != nil {
		reject(w, 400, err)
		return
	}
	if file == "" {
		answer(w, nil)
		return
	}
	entry, err := app.registerLink(file, kind)
	if err != nil {
		reject(w, 400, err)
		return
	}
	answer(w, entry)
}
