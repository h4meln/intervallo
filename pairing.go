package main

import (
	"errors"
	qrcode "github.com/skip2/go-qrcode"
	"net/http"
	"slices"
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
