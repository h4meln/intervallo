package main

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"sync"

	"github.com/disintegration/imaging"
	_ "golang.org/x/image/webp"
)

// Display renditions are independent of the files used for projection.
type coverKey struct {
	path           string
	size, modified int64
}
type coverImage struct {
	data []byte
	mime string
}
type coverCache struct {
	sync.Mutex
	entries map[coverKey]coverImage
	order   []coverKey
	bytes   int
	buildMu sync.Mutex
}

func (c *coverCache) lookup(key coverKey) (coverImage, bool) {
	c.Lock()
	defer c.Unlock()
	entry, ok := c.entries[key]
	return entry, ok
}
func (c *coverCache) preview(key coverKey) (coverImage, bool) {
	if result, ok := c.lookup(key); ok {
		return result, true
	}
	c.buildMu.Lock()
	defer c.buildMu.Unlock()
	if result, ok := c.lookup(key); ok {
		return result, true
	}
	f, err := os.Open(key.path)
	if err != nil {
		return coverImage{}, false
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 36000000 {
		return coverImage{}, false
	}
	if _, err = f.Seek(0, 0); err != nil {
		return coverImage{}, false
	}
	src, err := imaging.Decode(f, imaging.AutoOrientation(true))
	if err != nil {
		return coverImage{}, false
	}
	thumb := imaging.Fit(src, 1280, 800, imaging.Box)
	var buf bytes.Buffer
	mime := "image/jpeg"
	if thumb.Opaque() {
		err = jpeg.Encode(&buf, thumb, &jpeg.Options{Quality: 78})
	} else {
		mime = "image/png"
		err = png.Encode(&buf, thumb)
	}
	if err != nil {
		return coverImage{}, false
	}
	result := coverImage{buf.Bytes(), mime}
	c.Lock()
	defer c.Unlock()
	if c.entries == nil {
		c.entries = make(map[coverKey]coverImage)
	}
	for len(c.order) > 0 && (c.bytes+len(result.data) > 12<<20 || len(c.order) >= 32) {
		oldest := c.order[0]
		c.order = c.order[1:]
		c.bytes -= len(c.entries[oldest].data)
		delete(c.entries, oldest)
	}
	c.entries[key] = result
	c.bytes += len(result.data)
	c.order = append(c.order, key)
	return result, true
}
func (app *App) serveCover(w http.ResponseWriter, r *http.Request, path string) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		http.Redirect(w, r, "/static/sala.webp", http.StatusTemporaryRedirect)
		return
	}
	// Revalidate against the original. A replaced image must appear even if its key is unchanged.
	tag := fmt.Sprintf("\"cover1-%x-%x\"", info.Size(), info.ModTime().UnixNano())
	w.Header().Set("ETag", tag)
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if info.Size() > 80<<10 {
		if result, ok := app.covers.preview(coverKey{path, info.Size(), info.ModTime().UnixNano()}); ok && int64(len(result.data)) < info.Size() {
			w.Header().Set("Content-Type", result.mime)
			http.ServeContent(w, r, "cover", info.ModTime(), bytes.NewReader(result.data))
			return
		}
	}
	http.ServeFile(w, r, path)
}
