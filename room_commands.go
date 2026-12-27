package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"time"
)

// A room with command access can keep one lightweight request open. It carries
// only a wake-up signal. The regular authenticated pulse still delivers the
// command, checks freshness and permissions, and acknowledges the outcome.
func (h *Coordinator) signalRoom(id string) {
	if ch := h.listeners[id]; ch != nil {
		close(ch)
		delete(h.listeners, id)
	}
}

func (h *Coordinator) waitRoom(w http.ResponseWriter, r *http.Request) {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(host)
	id := r.Header.Get("X-Room-ID")
	if r.Method != "POST" || r.TLS == nil || (!ip.IsPrivate() && !ip.IsLoopback()) || r.Header.Get("Origin") != "" || !hexID(id, 32) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	authorized := func() bool {
		peer := h.cfg.Peers[id]
		return peer.Role == "control" && equal(peer.Key, r.Header.Get("Authorization"))
	}
	h.Lock()
	if !authorized() {
		h.Unlock()
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if h.listeners == nil {
		h.listeners = make(map[string]chan struct{})
	}
	if d := h.requests[id]; d == nil || d.sent {
		if h.listeners[id] != nil {
			h.Unlock()
			w.WriteHeader(http.StatusConflict)
			return
		}
		ch := make(chan struct{})
		h.listeners[id] = ch
		h.Unlock()
		select {
		case <-r.Context().Done():
		case <-time.After(15 * time.Second):
		case <-ch:
		}
		h.Lock()
		if h.listeners[id] == ch {
			delete(h.listeners, id)
		}
	}
	ok := authorized()
	d := h.requests[id]
	ready := ok && d != nil && !d.sent && d.command.Expires > time.Now().UnixMilli()
	h.Unlock()
	if !ok {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	answer(w, ready)
}

func (app *App) startCommandListener(link Link) context.CancelFunc {
	ctx, cancel := context.WithCancel(context.Background())
	go app.listenCommands(ctx, link)
	return cancel
}

// Fall back to the periodic pulse if the coordinator predates this endpoint
// or the network drops a long request. Never resend a command on this path.
func (app *App) listenCommands(ctx context.Context, link Link) {
	client := roomClient(link)
	client.Timeout = 19 * time.Second
	defer client.CloseIdleConnections()
	app.Lock()
	id := app.config.RoomID
	app.Unlock()
	for ctx.Err() == nil {
		req, err := http.NewRequestWithContext(ctx, "POST", "https://"+link.Address+"/room-wait", nil)
		if err != nil {
			return
		}
		req.Header.Set("Authorization", link.Secret)
		req.Header.Set("X-Room-ID", id)
		r, err := client.Do(req)
		delay := 2 * time.Second
		if err == nil {
			var ready bool
			err = json.NewDecoder(io.LimitReader(r.Body, 128)).Decode(&ready)
			r.Body.Close()
			if r.StatusCode == http.StatusOK && err == nil {
				if !ready {
					continue
				}
				app.hub.notify()
				delay = 60 * time.Millisecond
			} else if r.StatusCode == http.StatusNotFound || r.StatusCode == http.StatusBadRequest || r.StatusCode == http.StatusForbidden {
				delay = time.Minute
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}
