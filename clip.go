package main

import (
	"crypto/subtle"
	"fmt"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// The media element cannot attach the operator's PIN header to byte-range requests.
// Its separate, host-only session cookie authorizes preview playback on this route.
func (app *App) serveClip(w http.ResponseWriter, r *http.Request, local bool) {
	if !local && !app.knownDevice(r) {
		cookie, err := r.Cookie("studio-preview")
		app.Lock()
		expected := app.previewToken
		app.Unlock()
		if err != nil || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(expected)) != 1 {
			http.Error(w, "Associa prima il dispositivo alla sala.", http.StatusUnauthorized)
			return
		}
	}
	path, err := app.snapshotCatalog().resolve(r.URL.Query().Get("path"))
	if err != nil || mediaKind(path) != "video" {
		http.NotFound(w, r)
		return
	}
	file, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	// Private browsers may revalidate byte ranges when the operator scrubs or reopens the same film.
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Set("Vary", "Cookie")
	w.Header().Set("ETag", fmt.Sprintf("\"%x-%x\"", info.Size(), info.ModTime().UnixNano()))
	w.Header().Set("Content-Type", mime.TypeByExtension(filepath.Ext(path)))
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(4 * time.Hour))
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}
