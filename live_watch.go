package main

import (
	"context"
	"net/http"
	"strconv"
	"time"
)

// Wake every interested remote on a transition. The timeout keeps the clock,
// connectivity indication and secondary room alerts updating between events.
// Never keep the player or coordinator lock while waiting for an update.
const livePoll = 800 * time.Millisecond

type stateSignal chan struct{}

func (s *stateSignal) subscribe() <-chan struct{} {
	if *s == nil {
		*s = make(chan struct{})
	}
	return *s
}

func (s *stateSignal) notify() {
	if *s != nil {
		close(*s)
		*s = nil
	}
}

func (app *App) advanceVersion() {
	app.version++
	app.liveSignal.notify()
}

func waitForUpdate(ctx context.Context, signal <-chan struct{}) {
	if signal == nil {
		return
	}
	timer := time.NewTimer(livePoll)
	defer timer.Stop()
	select {
	case <-signal:
	case <-timer.C:
	case <-ctx.Done():
	}
}

func (app *App) watchLive(r *http.Request, multi bool) {
	version, err := strconv.ParseUint(r.Header.Get("X-Intervallo-Version"), 10, 64)
	if err != nil || version == 0 {
		return
	}
	id := r.Header.Get("X-Intervallo-Room")
	var signal <-chan struct{}
	app.Lock()
	local := !multi || id == app.config.RoomID
	if local && version == app.version {
		signal = app.liveSignal.subscribe()
	}
	app.Unlock()
	if !local && app.hub != nil {
		h := app.hub
		h.Lock()
		v, ok := h.views[id]
		if ok && v.Data.Version == version && time.Now().UnixMilli()-v.Last < 3500 {
			if h.liveSignals == nil {
				h.liveSignals = make(map[string]stateSignal)
			}
			s := h.liveSignals[id]
			signal = s.subscribe()
			h.liveSignals[id] = s
		}
		h.Unlock()
	}
	waitForUpdate(r.Context(), signal)
}

func (h *Coordinator) signalObservers(id string) {
	s := h.liveSignals[id]
	s.notify()
	delete(h.liveSignals, id)
}
