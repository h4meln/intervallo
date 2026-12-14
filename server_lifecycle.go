package main

import (
	"context"
	"errors"
	"net/http"
	"time"
)

// Called with the application lock held, just like a start or stop command.
func (app *App) shutdownRequest(w http.ResponseWriter, local bool) {
	if !local {
		reject(w, http.StatusForbidden, errors.New("La regia si chiude dal PC di proiezione."))
		return
	}
	if app.running() {
		reject(w, http.StatusConflict, errors.New("Ferma la proiezione dal telecomando prima di chiudere la regia."))
		return
	}
	if !app.stopping() {
		close(app.quit)
	}
	answer(w, map[string]bool{"ok": true})
}
func (app *App) stopping() bool {
	select {
	case <-app.quit:
		return true
	default:
		return false
	}
}
func stopServer(server *http.Server) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		_ = server.Close()
	}
}
