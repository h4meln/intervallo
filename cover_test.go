package main

import (
	"bytes"
	"image"
	"image/jpeg"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestCoverRenditionRevalidation(t *testing.T) {
	src, err := os.ReadFile("web/static/sala.jpg")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "sala.jpg")
	if err = os.WriteFile(path, src, 0600); err != nil {
		t.Fatal(err)
	}
	app := App{}
	fetch := func(tag string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/cover", nil)
		r.Header.Set("If-None-Match", tag)
		w := httptest.NewRecorder()
		app.serveCover(w, r, path)
		return w
	}
	first := fetch("")
	tag := first.Header().Get("ETag")
	if first.Code != 200 || tag == "" || first.Body.Len() >= len(src) {
		t.Fatalf("cover: status %d, bytes %d", first.Code, first.Body.Len())
	}
	cfg, err := jpeg.DecodeConfig(first.Body)
	if err != nil || cfg.Width > 1280 || cfg.Height > 800 {
		t.Fatalf("cover bounds: %v, %v", cfg, err)
	}
	if fetch(tag).Code != 304 {
		t.Fatal("cached cover not revalidated")
	}
	im := image.NewGray(image.Rect(0, 0, 20, 20))
	var replacement bytes.Buffer
	if err = jpeg.Encode(&replacement, im, nil); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, replacement.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	updated := fetch(tag)
	if updated.Code != 200 || updated.Header().Get("ETag") == tag || !bytes.Equal(updated.Body.Bytes(), replacement.Bytes()) {
		t.Fatal("cover not refreshed")
	}
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if gone := fetch(tag); gone.Code != 307 || gone.Header().Get("Location") != "/static/sala.webp" {
		t.Fatal("missing cover fallback")
	}
}
