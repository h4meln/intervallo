package main

import (
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (app *App) importMedia(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	name, err := url.PathUnescape(r.Header.Get("X-Filename"))
	kind := mediaKind(name)
	if err != nil || !filepath.IsLocal(name) || name != filepath.Base(name) ||
		strings.ContainsAny(name, "/\\:") || strings.TrimSpace(name) != name || len(name) > 240 || kind == "" {
		reject(w, 400, errors.New("Scegli un file video o immagine supportato."))
		return
	}
	app.Lock()
	live := app.running()
	app.Unlock()
	if live && (r.ContentLength < 0 || r.ContentLength > 16<<20) {
		reject(w, 409, errors.New("In diretta puoi collegare un file o importare fino a 16 MB."))
		return
	}
	select {
	case app.importSlot <- struct{}{}:
		defer func() { <-app.importSlot }()
	default:
		reject(w, 409, errors.New("C’è già un’importazione in corso."))
		return
	}
	controller := http.NewResponseController(w)
	deadline := time.Now().Add(4 * time.Hour)
	_ = controller.SetReadDeadline(deadline)
	_ = controller.SetWriteDeadline(deadline)
	id := token(8)
	temporary := filepath.Join(app.importDir, "."+id)
	if err := os.MkdirAll(temporary, 0700); err != nil {
		reject(w, 500, errors.New("Impossibile creare la cartella Importati sul PC host."))
		return
	}
	defer func() {
		_ = os.Remove(filepath.Join(temporary, name))
		_ = os.Remove(temporary)
	}()
	file, err := os.OpenFile(filepath.Join(temporary, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		reject(w, 400, errors.New("Il nome del file non è compatibile con Windows."))
		return
	}
	const maxSize = 100 << 30
	written, err := io.Copy(file, http.MaxBytesReader(w, r.Body, maxSize))
	closeErr := file.Close()
	if err != nil || closeErr != nil || written == 0 {
		reject(w, 400, errors.New("Importazione incompleta. Controlla la rete, lo spazio sul PC host e la dimensione del file."))
		return
	}
	if err := os.Rename(temporary, filepath.Join(app.importDir, id)); err != nil {
		reject(w, 500, errors.New("Impossibile completare l’importazione sul PC host."))
		return
	}
	answer(w, Entry{name, "import/" + id + "/" + name, kind})
}
