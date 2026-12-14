package main

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"

	"github.com/wailsapp/go-webview2/webviewloader"
)

// The tray host owns the server. This independently closable window and its
// WebView2 controller live on the tray's STA message thread.
type regiaWindow struct {
	host                               *hostWindow
	class                              *uint16
	registered, comReady               bool
	hwnd, font, status, retry, browser uintptr
	loading                            regiaLoading
	target                             string
	attempt                            *regiaSession
}

const (
	regiaRetry   = 201
	regiaBrowser = 202
	regiaTimer   = 1
)

func (w *regiaWindow) open(path string) {
	if os.Getenv("INTERVALLO_NO_AUTOLAUNCH") != "" {
		return
	}
	if w.hwnd != 0 {
		minimized, _, _ := user32.NewProc("IsIconic").Call(w.hwnd)
		if minimized != 0 {
			user32.NewProc("ShowWindow").Call(w.hwnd, 9)
		}
		user32.NewProc("SetForegroundWindow").Call(w.hwnd)
		if path != "" {
			w.target = w.host.address + path
			if a := w.attempt; a != nil && a.view != nil && !a.failed {
				a.navigate()
			}
		}
		return
	}
	w.target = w.host.address + path
	if !w.registered {
		cursor, _, _ := user32.NewProc("LoadCursorW").Call(0, 32512)
		class := windowClass{procedure: syscall.NewCallback(w.proc), instance: w.host.instance, icon: w.host.icon, cursor: cursor, background: 6, name: w.class}
		atom, _, _ := user32.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class)))
		if atom == 0 {
			openBrowser(w.target)
			return
		}
		w.registered = true
	}
	var area struct{ left, top, right, bottom int32 }
	user32.NewProc("SystemParametersInfoW").Call(0x30, 0, uintptr(unsafe.Pointer(&area)), 0)
	width, height := int32(1180), int32(820)
	if area.right > area.left && area.bottom > area.top {
		width = min(width, area.right-area.left)
		height = min(height, area.bottom-area.top)
	}
	hwnd, _, _ := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(w.class)), uintptr(unsafe.Pointer(wide("Intervallo Studio"))), 0x02CF0000, 0x80000000, 0x80000000, uintptr(width), uintptr(height), 0, 0, w.host.instance, 0)
	if hwnd == 0 {
		openBrowser(w.target)
		return
	}
	w.hwnd = hwnd
	setWindowIcons(hwnd, w.host.icon, w.host.smallIcon)
	w.status = w.host.control(hwnd, "STATIC", "", 24, 24, 470, 86, 0, w.font)
	w.retry = w.host.control(hwnd, "BUTTON", "Riprova", 24, 116, 100, 34, regiaRetry, w.font)
	w.browser = w.host.control(hwnd, "BUTTON", "Apri nel browser", 136, 116, 158, 34, regiaBrowser, w.font)
	for _, control := range []uintptr{w.status, w.retry, w.browser} {
		user32.NewProc("ShowWindow").Call(control, 0)
	}
	user32.NewProc("ShowWindow").Call(hwnd, 5)
	user32.NewProc("SetForegroundWindow").Call(hwnd)
	w.start()
}

func (w *regiaWindow) unregister() {
	if w.registered {
		user32.NewProc("UnregisterClassW").Call(uintptr(unsafe.Pointer(w.class)), w.host.instance)
	}
}

func setRegiaText(hwnd uintptr, text string) {
	user32.NewProc("SetWindowTextW").Call(hwnd, uintptr(unsafe.Pointer(wide(text))))
}

func (w *regiaWindow) start() {
	w.stopSession()
	a := &regiaSession{window: w}
	w.attempt = a
	setRegiaText(w.hwnd, "Intervallo Studio · Apertura regia")
	user32.NewProc("ShowWindow").Call(w.retry, 0)
	user32.NewProc("ShowWindow").Call(w.browser, 0)
	user32.NewProc("ShowWindow").Call(w.status, 0)
	w.beginLoading()
	w.armTimer()
	profile := filepath.Join(filepath.Dir(w.host.app.configPath), "RegiaWeb")
	if err := os.MkdirAll(profile, 0700); err != nil {
		a.fail("Impossibile aprire la cartella della finestra di regia.")
		return
	}
	if !w.comReady {
		a.fail("Windows non ha inizializzato la finestra di regia.")
		return
	}
	if err := webviewloader.CreateCoreWebView2EnvironmentWithOptions(a, webviewloader.WithUserDataFolder(profile), webviewloader.WithLanguage("it-IT")); err != nil {
		a.fail("Impossibile avviare Microsoft Edge WebView2.")
	}
}

func (w *regiaWindow) armTimer() {
	user32.NewProc("SetTimer").Call(w.hwnd, regiaTimer, 20000, 0)
}
func (w *regiaWindow) stopSession() {
	w.endLoading()
	user32.NewProc("KillTimer").Call(w.hwnd, regiaTimer)
	a := w.attempt
	w.attempt = nil // Pending callbacks from a closed window must be ignored.
	if a == nil {
		return
	}
	if a.controller != nil {
		a.controller.call(controllerClose)
	}
	if a.view != nil {
		a.view.call(releaseCOM)
	}
	if a.controller != nil {
		a.controller.call(releaseCOM)
	}
}

func (w *regiaWindow) proc(hwnd uintptr, msg uint32, wp, lp uintptr) uintptr {
	a := w.attempt
	switch msg {
	case 0xf: // WM_PAINT
		if w.loading.visible {
			w.paintLoading()
			return 0
		}
	case 0x14: // WM_ERASEBKGND
		if w.loading.visible {
			return 1
		}
	case 5: // WM_SIZE
		if w.loading.visible {
			user32.NewProc("InvalidateRect").Call(hwnd, 0, 0)
		}
		if a != nil {
			a.resize()
		}
	case 7: // WM_SETFOCUS
		if a != nil && !a.failed && a.controller != nil {
			a.controller.call(controllerMoveFocus, 0)
		}
	case 0x113: // WM_TIMER
		if wp == loadingTimer {
			w.loadingTick()
			return 0
		}
		if wp == regiaTimer && a != nil {
			a.fail("La regia non ha completato il caricamento.")
		}
		return 0
	case 0x111:
		switch wp & 0xffff {
		case regiaRetry:
			w.start()
			return 0
		case regiaBrowser:
			openBrowser(w.target)
			return 0
		}
	case 2: // WM_DESTROY: the tray host continues serving other devices.
		w.stopSession()
		w.hwnd = 0
		return 0
	}
	result, _, _ := user32.NewProc("DefWindowProcW").Call(hwnd, uintptr(msg), wp, lp)
	return result
}

// Slots in the version-one WebView2 COM interfaces (including IUnknown).
const (
	envCreateController    = 3
	controllerVisible      = 4
	controllerBounds       = 6
	controllerMoveFocus    = 12
	controllerClose        = 24
	controllerGetView      = 25
	viewNavigate           = 5
	viewNavigationStarting = 7
	viewProcessFailed      = 25
	viewWebMessage         = 34
)

type regiaSession struct {
	window           *regiaWindow
	controller, view *shellObject
	failed           bool
}

func (a *regiaSession) active() bool { return a.window.attempt == a && !a.failed }
func (a *regiaSession) fail(reason string) {
	if !a.active() {
		return
	}
	a.failed = true
	w := a.window
	w.endLoading()
	user32.NewProc("KillTimer").Call(w.hwnd, regiaTimer)
	if a.controller != nil {
		a.controller.call(controllerVisible, 0)
	}
	setRegiaText(w.hwnd, "Intervallo Studio · Riapri regia")
	setRegiaText(w.status, fmt.Sprintf("%s\r\nPuoi riprovare o aprire %s nel browser.", reason, w.host.address))
	for _, control := range []uintptr{w.status, w.retry, w.browser} {
		user32.NewProc("ShowWindow").Call(control, 5)
	}
}
func (a *regiaSession) resize() {
	if a.controller == nil {
		return
	}
	var bounds [4]int32
	user32.NewProc("GetClientRect").Call(a.window.hwnd, uintptr(unsafe.Pointer(&bounds)))
	a.controller.call(controllerBounds, uintptr(unsafe.Pointer(&bounds)))
}
func (a *regiaSession) navigate() {
	a.window.armTimer()
	if int32(a.view.call(viewNavigate, uintptr(unsafe.Pointer(wide(a.window.target))))) < 0 {
		a.fail("Impossibile aprire la pagina di regia.")
	}
}

func (a *regiaSession) localPath(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Scheme+"://"+u.Host != a.window.host.address {
		return ""
	}
	return u.Path
}

func (a *regiaSession) ready(title string) {
	w := a.window
	w.endLoading()
	user32.NewProc("KillTimer").Call(w.hwnd, regiaTimer)
	user32.NewProc("ShowWindow").Call(w.status, 0)
	setRegiaText(w.hwnd, "Intervallo Studio · "+title)
	a.resize()
	a.controller.call(controllerVisible, 1)
	foreground, _, _ := user32.NewProc("GetForegroundWindow").Call()
	if foreground == w.hwnd {
		a.controller.call(controllerMoveFocus, 0)
	}
}
