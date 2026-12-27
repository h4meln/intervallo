package main

import (
	"encoding/json"
	"os"
	"runtime"
	"strings"
	"testing"
	"unsafe"
)

func TestCourtesyOptional(t *testing.T) {
	a := testApp(t)
	a.config.Project.Name = "Sala"
	if err := a.initializeRoom(); err != nil {
		t.Fatal(err)
	}
	defer close(a.writes)
	defer close(a.audit)
	if a.config.Output != (SoundSettings{Volume: 80}) {
		t.Fatal(a.config.Output)
	}
	save := func(msg string, enabled bool, status int) {
		t.Helper()
		data, _ := json.Marshal(map[string]any{"Action": "save", "Output": SoundSettings{Volume: 35, Courtesy: msg, UseCourtesy: enabled}})
		if r := call(t, a, "POST", "/api/sound", string(data), false, ""); r.Code != status {
			t.Fatalf("save %q: %d %s", msg, r.Code, r.Body.String())
		}
	}
	check := func(want string, enabled bool) {
		t.Helper()
		c, err := readConfig(a.configPath)
		if err != nil {
			t.Fatal(err)
		}
		if c.Output != (SoundSettings{Volume: 35, Courtesy: want, UseCourtesy: enabled}) || c.Output != a.config.Output {
			t.Fatalf("unexpected settings after reload: %+v", c.Output)
		}
	}
	legacy := "La proiezione riprenderà tra poco"
	for _, text := range []string{legacy, "Grazie per la pazienza"} {
		prev := a.config
		prev.Output = SoundSettings{Volume: 35, Courtesy: text}
		raw, _ := json.Marshal(prev)
		if err := os.WriteFile(a.configPath, raw, 0600); err != nil {
			t.Fatal(err)
		}
		if err := a.restoreConfig(); err != nil {
			t.Fatal(err)
		}
		if text == legacy {
			check("", false)
		} else {
			check(text, false)
		}
	}
	save(legacy, false, 200)
	check(legacy, false)
	save("  Grazie  ", true, 200)
	check("Grazie", true)
	save("", false, 200)
	check("", false)
	save(" \t ", true, 200)
	check("", false)
	save(strings.Repeat("a", 161), true, 400)
	save("a\x00b", true, 400)
	check("", false)
}

// Exercise the native protection window on a private bitmap without covering
// the operator's screen or sending any frames to a projector.
func TestCourtesyPixels(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	const w, h = 1280, 720
	parent, _, _ := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(wide("STATIC"))), 0, 0x80000000, 0, 0, w, h, 0, 0, 0, 0)
	if parent == 0 {
		t.Fatal("hidden parent")
	}
	defer user32.NewProc("DestroyWindow").Call(parent)
	overlay := protectionWindow(parent, w, h)
	if overlay == 0 {
		t.Fatal("protection window")
	}
	dc, _, _ := loadingGDI.NewProc("CreateCompatibleDC").Call(0)
	if dc == 0 {
		t.Fatal("memory DC")
	}
	defer loadingGDI.NewProc("DeleteDC").Call(dc)
	header := [10]uint32{40, w, h, 1 | 32<<16}
	var pixels *[w * h]uint32
	bitmap, _, _ := loadingGDI.NewProc("CreateDIBSection").Call(dc, uintptr(unsafe.Pointer(&header)), 0, uintptr(unsafe.Pointer(&pixels)), 0, 0)
	if bitmap == 0 || pixels == nil {
		t.Fatal("bitmap")
	}
	defer loadingGDI.NewProc("DeleteObject").Call(bitmap)
	old, _, _ := loadingGDI.NewProc("SelectObject").Call(dc, bitmap)
	defer loadingGDI.NewProc("SelectObject").Call(dc, old)
	for _, msg := range []string{"", "Grazie per la pazienza", "  ", ""} {
		user32.NewProc("SetWindowTextW").Call(overlay, uintptr(unsafe.Pointer(wide(msg))))
		loadingGDI.NewProc("PatBlt").Call(dc, 0, 0, w, h, 0xff0062) // WHITENESS
		user32.NewProc("SendMessageW").Call(overlay, 0x318, dc, 0)  // WM_PRINTCLIENT
		loadingGDI.NewProc("GdiFlush").Call()
		count, white := 0, 0
		for i, pixel := range pixels {
			rgb := pixel & 0xffffff
			if rgb == 0 {
				continue
			}
			count++
			if rgb == 0xffffff {
				white++
			}
			x, y := i%w, i/w
			if y < h/2-38 || y > h/2+38 || x < w/9 || x >= w-w/9 {
				t.Fatalf("unexpected decoration or background at %d,%d: #%06x", x, y, rgb)
			}
		}
		if strings.TrimSpace(msg) == "" && count != 0 || strings.TrimSpace(msg) != "" && white == 0 {
			t.Fatalf("message %q: %d nonblack, %d white", msg, count, white)
		}
		t.Logf("%q: %d black pixels of %d", msg, w*h-count, w*h)
	}
}
