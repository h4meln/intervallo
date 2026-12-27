package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed VERSION
var versionFile string
var appVersion = strings.TrimSpace(versionFile)

const (
	releaseAPI  = "https://api.github.com/repos/h4meln/intervallo/releases/latest"
	releasesURL = "https://github.com/h4meln/intervallo/releases"
	vlcURL      = "https://www.videolan.org/vlc/download-windows.html"
)

type releaseInfo struct {
	Latest    string
	Download  string
	Page      string
	Available bool
	CheckedAt time.Time
	Problem   string
}

type updateChecker struct {
	mu      sync.Mutex
	client  *http.Client
	last    releaseInfo
	pending chan struct{}
}

func versionParts(tag string) ([]int, bool) {
	parts := strings.Split(strings.TrimPrefix(tag, "v"), ".")
	if len(parts) != 3 {
		return nil, false
	}
	values := make([]int, 3)
	for i, part := range parts {
		n, err := strconv.ParseUint(part, 10, 31)
		if err != nil || strconv.FormatUint(n, 10) != part {
			return nil, false
		}
		values[i] = int(n)
	}
	return values, true
}

func readRelease(r io.Reader, installed string) (releaseInfo, error) {
	var data struct {
		Tag               string `json:"tag_name"`
		Draft, Prerelease bool
		Assets            []struct {
			Name, State string
			Size        int64
		}
	}
	invalid := errors.New("La release di GitHub non è valida.")
	if err := json.NewDecoder(io.LimitReader(r, 1<<20)).Decode(&data); err != nil || data.Draft || data.Prerelease {
		return releaseInfo{}, invalid
	}
	remote, ok := versionParts(data.Tag)
	current, valid := versionParts(installed)
	if !ok || !valid {
		return releaseInfo{}, invalid
	}
	// Only use URLs derived from the validated numeric tag and our fixed repository.
	info := releaseInfo{Latest: strings.TrimPrefix(data.Tag, "v"), Available: slices.Compare(remote, current) > 0, Page: releasesURL + "/tag/" + data.Tag}
	if info.Available {
		for _, a := range data.Assets {
			if a.Name == "Intervallo.exe" && a.State == "uploaded" && a.Size > 0 {
				info.Download = releasesURL + "/download/" + data.Tag + "/Intervallo.exe"
				break
			}
		}
	}
	return info, nil
}

func (c *updateChecker) fetch() (releaseInfo, error) {
	client := c.client
	if client == nil {
		client = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	req, err := http.NewRequest(http.MethodGet, releaseAPI, nil)
	if err != nil {
		return releaseInfo{}, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "Intervallo/"+appVersion)
	resp, err := client.Do(req)
	if err != nil {
		return releaseInfo{}, errors.New("GitHub non raggiungibile. Controlla la connessione e riprova.")
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
		return readRelease(resp.Body, appVersion)
	case http.StatusForbidden, http.StatusTooManyRequests:
		return releaseInfo{}, errors.New("GitHub ha limitato le richieste. Riprova più tardi.")
	default:
		return releaseInfo{}, errors.New("Impossibile leggere la release di GitHub. Riprova più tardi.")
	}
}

// Share one request between tabs. The network operation never holds the room
// mutex and can complete if the operator switches pages.
func (c *updateChecker) check(ctx context.Context, manual bool) releaseInfo {
	c.mu.Lock()
	ttl := 12 * time.Hour
	if c.last.Problem != "" {
		ttl = 15 * time.Minute
	}
	if !manual && time.Since(c.last.CheckedAt) < ttl {
		result := c.last
		c.mu.Unlock()
		return result
	}
	if c.pending == nil {
		c.pending = make(chan struct{})
		go func() {
			info, err := c.fetch()
			if err != nil {
				info.Problem = err.Error()
			}
			info.CheckedAt = time.Now()
			c.mu.Lock()
			c.last = info
			close(c.pending)
			c.pending = nil
			c.mu.Unlock()
		}()
	}
	done := c.pending
	c.mu.Unlock()
	select {
	case <-done:
		c.mu.Lock()
		defer c.mu.Unlock()
		return c.last
	case <-ctx.Done():
		return releaseInfo{Problem: "Verifica interrotta."}
	}
}

func (app *App) updatesAPI(w http.ResponseWriter, r *http.Request, local bool) {
	var in struct{ Manual bool }
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in)
	if !local {
		reject(w, http.StatusForbidden, errors.New("Controlla gli aggiornamenti dal PC di proiezione."))
		return
	}
	if err != nil {
		reject(w, http.StatusBadRequest, errors.New("Richiesta non valida."))
		return
	}
	info := app.updates.check(r.Context(), in.Manual)
	app.Lock()
	quiet := app.running() || app.starting || app.pending != nil
	app.Unlock()
	answer(w, map[string]any{"release": info, "quiet": quiet})
}

// The WebView hands external links to the default Windows browser. Messages
// select known destinations and cannot supply an arbitrary shell argument.
func (c *updateChecker) externalLink(message string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch message {
	case "download-vlc":
		return vlcURL
	case "intervallo-release":
		return c.last.Page
	case "intervallo-download":
		return c.last.Download
	}
	return ""
}
