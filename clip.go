package main

import (
	"fmt"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

var livePreviews = make(chan struct{}, 3)

// Keep scrubbing and thumbnail requests from monopolising the film disk.
type pacedPreview struct{ file *os.File }

func (p pacedPreview) Seek(offset int64, whence int) (int64, error) {
	return p.file.Seek(offset, whence)
}
func (p pacedPreview) Read(b []byte) (int, error) {
	n, err := p.file.Read(b[:min(len(b), 64<<10)])
	if n > 0 {
		time.Sleep(time.Second * time.Duration(n) / (6 << 20))
	}
	return n, err
}

// The same device cookie authorizes byte ranges and the rest of the remote controls.
func (app *App) serveClip(w http.ResponseWriter, r *http.Request, local bool) {
	if !local && !app.knownDevice(r) {
		http.Error(w, "Associa prima il dispositivo alla sala.", http.StatusUnauthorized)
		return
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
	app.Lock()
	live := app.running()
	app.Unlock()
	if live {
		select {
		case livePreviews <- struct{}{}:
			defer func() { <-livePreviews }()
		case <-r.Context().Done():
			return
		case <-time.After(time.Second):
			http.Error(w, "Troppe anteprime durante la proiezione.", 429)
			return
		}
		http.ServeContent(w, r, info.Name(), info.ModTime(), pacedPreview{file})
		return
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}
