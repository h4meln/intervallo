package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	qrcode "github.com/skip2/go-qrcode"
)

func (app *App) pairingCode(w http.ResponseWriter, r *http.Request, local bool) {
	if !local {
		reject(w, 403, errors.New("Il codice di associazione è visibile sul PC di proiezione."))
		return
	}
	address := r.URL.Query().Get("address")
	if !slices.Contains(app.localURLs, address) {
		reject(w, 400, errors.New("Scegli un indirizzo della sala."))
		return
	}
	data, err := qrcode.Encode(address+"/diretta", qrcode.Medium, 256)
	if err != nil {
		reject(w, 500, errors.New("Impossibile creare il codice QR."))
		return
	}
	w.Header().Set("Content-Type", "image/png")
	_, _ = w.Write(data)
}
func (app *App) deviceCookieName() string {
	id := sha256.Sum256([]byte(app.configPath))
	return fmt.Sprintf("intervallo-device-%x", id[:8])
}

func (app *App) deviceKey(r *http.Request) string {
	c, err := r.Cookie(app.deviceCookieName())
	if err != nil || len(c.Value) != 64 {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(c.Value)))
}
func (app *App) knownDevice(r *http.Request) bool {
	key := app.deviceKey(r)
	if key == "" {
		return false
	}
	app.Lock()
	defer app.Unlock()
	return app.config.Devices[key] > time.Now().Unix()
}

func (app *App) pairDevice(w http.ResponseWriter, r *http.Request) {
	var input struct{ Name string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&input); err != nil || len([]rune(input.Name)) > 60 {
		reject(w, 400, errors.New("Richiesta non valida."))
		return
	}
	if subtle.ConstantTimeCompare([]byte(strings.ToUpper(r.Header.Get("X-Pin"))), []byte(app.pin)) != 1 {
		reject(w, 401, errors.New("PIN non corretto. Controlla il codice sul PC di proiezione."))
		return
	}
	if app.knownDevice(r) {
		answer(w, map[string]bool{"ok": true})
		return
	}
	value := token(32)
	now := time.Now()
	expires := now.AddDate(1, 0, 0)
	app.Lock()
	defer app.Unlock()
	next := app.config
	next.Devices = maps.Clone(next.Devices)
	if next.Devices == nil {
		next.Devices = make(map[string]int64)
	}
	maps.DeleteFunc(next.Devices, func(_ string, expiry int64) bool { return expiry <= now.Unix() })
	if len(next.Devices) >= 256 {
		reject(w, 409, errors.New("Rimuovi le vecchie associazioni da Postazione."))
		return
	}
	key := fmt.Sprintf("%x", sha256.Sum256([]byte(value)))
	next.Devices[key] = expires.Unix()
	next.DeviceNames = maps.Clone(next.DeviceNames)
	if next.DeviceNames == nil {
		next.DeviceNames = map[string]string{}
	}
	maps.DeleteFunc(next.DeviceNames, func(k, _ string) bool { _, ok := next.Devices[k]; return !ok })
	next.DeviceNames[key] = strings.TrimSpace(input.Name)
	if err := app.save(next); err != nil {
		reject(w, 500, errors.New("Impossibile salvare il dispositivo."))
		return
	}
	http.SetCookie(w, &http.Cookie{Name: app.deviceCookieName(), Value: value, Path: "/api/", HttpOnly: true, SameSite: http.SameSiteStrictMode, Expires: expires, MaxAge: int(expires.Sub(now).Seconds())})
	answer(w, map[string]bool{"ok": true})
}
