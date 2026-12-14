package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestTwoOperatorsSavingSameRevision(t *testing.T) {
	app := testApp(t)
	if res := call(t, app, "POST", "/api/studio/demo", "{}", false, ""); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	original := app.config.Project
	base := revision(original)
	start := make(chan struct{})
	results := make(chan int, 2)
	for _, name := range []string{"Proiezione A", "Proiezione B"} {
		changed := original
		changed.Name = name
		data, _ := json.Marshal(map[string]any{"Project": changed, "Base": base})
		go func(body string) {
			<-start
			res := call(t, app, "POST", "/api/studio/save", body, true, app.pin)
			results <- res.Code
		}(string(data))
	}
	close(start)
	a, b := <-results, <-results
	if (a != http.StatusOK || b != http.StatusConflict) && (a != http.StatusConflict || b != http.StatusOK) {
		t.Fatalf("Two concurrent editors got %d and %d", a, b)
	}
	if len(app.config.projects()) != 1 {
		t.Fatal("unexpected duplicate")
	}
}

func TestRemoteCannotSelectProjectorOrReadPairingCode(t *testing.T) {
	app := testApp(t)
	app.localURLs = []string{"http://192.168.10.8:18765"}
	for _, path := range []string{"/api/studio/qr?address=http%3A%2F%2F192.168.10.8%3A18765", "/api/studio/display"} {
		method, body := "GET", ""
		if path == "/api/studio/display" {
			method, body = "POST", "{}"
		}
		if res := call(t, app, method, path, body, true, app.pin); res.Code != http.StatusForbidden {
			t.Fatal(path, res.Code)
		}
	}
}
