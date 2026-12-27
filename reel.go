package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// One bounded JPEG sheet per workstation. Its key includes the resolved file,
// size and modification time, never just the display name or storage index.
const (
	reelWidth  = 192
	reelHeight = 108
	reelCount  = 12
	reelLimit  = 160 << 10
)

type reelJob struct {
	key    string
	cancel context.CancelFunc
}

func reelKey(path string, stamp FileStamp) string {
	if path == "" || stamp.Size <= 0 {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s\x00%d/%d", path, stamp.Size, stamp.Modified))))
}
func (app *App) reelPath() string { return filepath.Join(filepath.Dir(app.configPath), "cabina.bin") }
func validReel(data []byte) bool {
	if len(data) == 0 || len(data) > reelLimit {
		return false
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	return err == nil && cfg.Width == reelWidth*reelCount && cfg.Height == reelHeight
}
func (app *App) cachedReel(key string) []byte {
	if key == "" {
		return nil
	}
	if key == app.demoReelKey {
		b, _ := studioFiles.ReadFile("media/sala-pellicola.jpg")
		return b
	}
	path := app.reelPath()
	if st, err := os.Stat(path); err != nil || st.Size() > int64(len(key)+reelLimit) {
		return nil
	}
	b, err := os.ReadFile(path)
	if err != nil || !bytes.HasPrefix(b, []byte(key)) || !validReel(b[len(key):]) {
		return nil
	}
	return b[len(key):]
}

// Called at startup or with the configuration lock held. Older projects
// and the demo may not have passed through the film editor in this version.
func (app *App) warmSelectedFilm() {
	key := app.config.Project.Film
	if key == "" || app.port == 0 || app.pending != nil {
		return
	}
	catalog := app.catalog()
	go func() {
		file, err := catalog.resolve(key)
		if err != nil {
			return
		}
		app.prepareFilmReel(file, 0, key)
	}()
}

// Opportunistic preparation only. A real check has priority between frames
// and launching the show cancels the job, even if a decoder is still seeking.
func (app *App) prepareFilmReel(file string, length int, selected string) {
	if networkFile(file) {
		return
	}
	info := stamp(file)
	key := reelKey(file, info)
	if key == "" || app.cachedReel(key) != nil {
		return
	}
	app.Lock()
	defer app.Unlock()
	if app.running() || app.starting || app.stopping() {
		return
	}
	if selected != "" && app.config.Project.Film != selected {
		return // Another selection superseded a slow file lookup.
	}
	if app.reelJob != nil {
		if app.reelJob.key == key {
			return
		}
		app.reelJob.cancel()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	job := &reelJob{key, cancel}
	app.reelJob = job
	go func() {
		defer func() {
			cancel()
			app.Lock()
			if app.reelJob == job {
				app.reelJob = nil
			}
			app.Unlock()
		}()
		if length == 0 {
			var err error
			length, err = durationMS(file)
			if err != nil || length <= 0 {
				return
			}
		}
		sheet := image.NewRGBA(image.Rect(0, 0, reelWidth*reelCount, reelHeight))
		for i := 0; i < reelCount; i++ {
			select {
			case <-ctx.Done():
				return
			case <-app.quit:
				return
			case <-time.After(60 * time.Millisecond):
			}
			select {
			case <-ctx.Done():
				return
			case <-app.quit:
				return
			case probeSlot <- struct{}{}:
			}
			point := length * (2*i + 1) / (2 * reelCount)
			err := decodeProbe(ctx, file, point, true, sheet, i)
			<-probeSlot
			if err != nil {
				return
			}
		}
		var b bytes.Buffer
		b.WriteString(key)
		if jpeg.Encode(&b, sheet, &jpeg.Options{Quality: 76}) != nil || b.Len() > reelLimit+len(key) || stamp(file) != info {
			return
		}
		if ctx.Err() == nil {
			_ = writeAtomic(app.reelPath(), b.Bytes())
		}
	}()
}

// This endpoint takes a room and session, never an arbitrary media path.
// The coordinator only serves images received from the matching paired PC.
func (app *App) serveReel(w http.ResponseWriter, r *http.Request, local bool) {
	id := r.URL.Query().Get("room")
	session := r.URL.Query().Get("session")
	var data []byte
	app.Lock()
	self := id == app.config.RoomID
	if self && app.active != nil && session != "" && app.active.SessionID == session {
		data = app.liveReel
	}
	app.Unlock()
	if !self && app.hub != nil && (local || r.TLS != nil) {
		h := app.hub
		h.Lock()
		v := h.views[id]
		if _, ok := h.cfg.Peers[id]; ok && session != "" && v.Data.SessionID == session && time.Now().UnixMilli()-v.Last < 3500 {
			data = h.reels[id]
		}
		h.Unlock()
	}
	if len(data) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	_, _ = w.Write(data)
}
