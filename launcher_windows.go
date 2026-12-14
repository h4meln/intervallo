package main

import (
	"crypto/sha256"
	"fmt"
	"net"
	"net/http"
	"os"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

const (
	reopenMessage            = 0x8005
	consoleCapabilityMessage = 0x8008
	consoleCapability        = 3
)

func wide(value string) *uint16 { p, _ := syscall.UTF16PtrFromString(value); return p }
func openBrowser(address string) {
	if os.Getenv("INTERVALLO_NO_AUTOLAUNCH") != "" {
		return
	}
	result, _, _ := shell32.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(wide("open"))), uintptr(unsafe.Pointer(wide(address))), 0, 0, 1)
	if result <= 32 {
		showFailure(fmt.Errorf("Apri la regia nel browser all’indirizzo %s", address))
	}
}

type windowClass struct {
	style                              uint32
	procedure                          uintptr
	classExtra, windowExtra            int32
	instance, icon, cursor, background uintptr
	menu, name                         *uint16
}
type hostWindow struct {
	app                             *App
	address                         string
	instance, window                uintptr
	icon, smallIcon, taskbarCreated uintptr
	inTray                          bool
	console                         regiaWindow
	fonts                           []uintptr
	className                       *uint16
}

func lockInstance(dir string) (syscall.Handle, string, error) {
	class := fmt.Sprintf("IntervalloStudio-%x", sha256.Sum256([]byte(dir)))
	name := wide("Local\\" + class)
	handle, _, callErr := kernel32.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(name)))
	if handle == 0 {
		return 0, class, callErr
	}
	if callErr == syscall.Errno(183) {
		_ = syscall.CloseHandle(syscall.Handle(handle))
		windowName := wide(class)
		for range 40 {
			hwnd, _, _ := user32.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(windowName)), 0)
			if hwnd != 0 {
				var capability uintptr
				ok, _, _ := user32.NewProc("SendMessageTimeoutW").Call(hwnd, consoleCapabilityMessage, 0, 0, 0x2, 1500, uintptr(unsafe.Pointer(&capability)))
				if ok == 0 {
					return 0, class, fmt.Errorf("La regia già aperta su questo PC è occupata. Attendi qualche secondo e riapri Intervallo.")
				}
				if capability != consoleCapability {
					return 0, class, fmt.Errorf("È ancora aperta la versione precedente di Intervallo. A proiezione ferma, fai clic destro sull’icona di Intervallo vicino all’orologio e scegli «Esci da Intervallo…». Poi riapri questo eseguibile.")
				}
				var pid uint32
				user32.NewProc("GetWindowThreadProcessId").Call(hwnd, uintptr(unsafe.Pointer(&pid)))
				user32.NewProc("AllowSetForegroundWindow").Call(uintptr(pid))
				user32.NewProc("PostMessageW").Call(hwnd, reopenMessage, 0, 0)
				break
			}
			time.Sleep(50 * time.Millisecond)
		}
		return 0, class, nil
	}
	return syscall.Handle(handle), class, nil
}

func showFailure(err error) {
	if os.Getenv("INTERVALLO_NO_BROWSER") != "" {
		fmt.Fprintln(os.Stderr, err)
		return
	}
	user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(wide(err.Error()))), uintptr(unsafe.Pointer(wide("Intervallo Studio"))), 0x10)
}
func (host *hostWindow) proc(hwnd uintptr, msg uint32, wparam, lparam uintptr) uintptr {
	if host.taskbarCreated != 0 && uintptr(msg) == host.taskbarCreated {
		host.inTray = host.tray(0)
		if !host.inTray {
			user32.NewProc("ShowWindow").Call(hwnd, 5)
		}
		return 0
	}
	switch msg {
	case roomIconMessage:
		host.refreshRoomIcon()
		return 0
	case consoleCapabilityMessage:
		return consoleCapability
	case 0x8007: // Confirmed shutdown from the local web interface.
		user32.NewProc("DestroyWindow").Call(hwnd)
		return 0
	case trayMessage:
		switch uint32(lparam) {
		case 0x202:
			host.command(cmdOpen)
		case 0x205, 0x7b:
			host.trayMenu()
		}
		return 0
	case reopenMessage:
		host.command(cmdOpen)
		return 0
	case 0x111: // WM_COMMAND
		host.command(wparam & 0xffff)
		return 0
	case 0x10: // WM_CLOSE
		if !host.inTray {
			host.inTray = host.tray(0)
		}
		if host.inTray {
			user32.NewProc("ShowWindow").Call(hwnd, 0)
		} else {
			user32.NewProc("ShowWindow").Call(hwnd, 6)
		}
		return 0
	case 2:
		if host.console.hwnd != 0 {
			user32.NewProc("DestroyWindow").Call(host.console.hwnd)
		}
		host.tray(2)
		user32.NewProc("PostQuitMessage").Call(0)
		return 0
	}
	result, _, _ := user32.NewProc("DefWindowProcW").Call(hwnd, uintptr(msg), wparam, lparam)
	return result
}
func (host *hostWindow) add(kind, text string, x, y, width, height, id int, font uintptr) {
	host.control(host.window, kind, text, x, y, width, height, id, font)
}
func (host *hostWindow) control(parent uintptr, kind, text string, x, y, width, height, id int, font uintptr) uintptr {
	const childVisible = 0x50000000
	style := uintptr(childVisible)
	if kind == "BUTTON" {
		style |= 0x10000
	}
	h, _, _ := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(wide(kind))), uintptr(unsafe.Pointer(wide(text))), style, uintptr(x), uintptr(y), uintptr(width), uintptr(height), parent, uintptr(id), host.instance, 0)
	user32.NewProc("SendMessageW").Call(h, 0x30, font, 1)
	return h
}
func (host *hostWindow) font(height, weight int) uintptr {
	f, _, _ := syscall.NewLazyDLL("gdi32.dll").NewProc("CreateFontW").Call(uintptr(-height), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(wide("Segoe UI"))))
	host.fonts = append(host.fonts, f)
	return f
}
func (host *hostWindow) run(class string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	hr, _, _ := ole32.NewProc("CoInitializeEx").Call(0, 2)
	if int32(hr) >= 0 {
		defer ole32.NewProc("CoUninitialize").Call()
	}
	host.instance, _, _ = kernel32.NewProc("GetModuleHandleW").Call(0)
	host.className = wide(class)
	icon, _, _ := user32.NewProc("LoadIconW").Call(host.instance, 1)
	host.icon = icon
	host.taskbarCreated, _, _ = user32.NewProc("RegisterWindowMessageW").Call(uintptr(unsafe.Pointer(wide("TaskbarCreated"))))
	cursor, _, _ := user32.NewProc("LoadCursorW").Call(0, 32512)
	wc := windowClass{procedure: syscall.NewCallback(host.proc), instance: host.instance, icon: icon, cursor: cursor, background: 16, name: host.className}
	atom, _, err := user32.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&wc)))
	if atom == 0 {
		return err
	}
	defer user32.NewProc("UnregisterClassW").Call(uintptr(unsafe.Pointer(host.className)), host.instance)
	host.window, _, err = user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(host.className)), uintptr(unsafe.Pointer(wide("Intervallo Studio · PC di proiezione"))), 0x00CA0000, 0x80000000, 0x80000000, 510, 330, 0, 0, host.instance, 0)
	if host.window == 0 {
		return err
	}
	body := host.font(16, 400)
	title := host.font(28, 600)
	emphasis := host.font(18, 600)
	defer func() {
		for _, font := range host.fonts {
			syscall.NewLazyDLL("gdi32.dll").NewProc("DeleteObject").Call(font)
		}
	}()
	host.add("STATIC", "La regia è aperta", 23, 17, 445, 38, 0, title)
	host.add("STATIC", "Puoi chiudere questo pannello. La regia resterà attiva.", 24, 65, 448, 27, 0, body)
	host.add("STATIC", "Questo PC   "+host.address, 24, 105, 452, 25, 0, body)
	remote := "Rete locale non disponibile"
	if len(host.app.localURLs) > 0 {
		remote = "Secondo PC   " + host.app.localURLs[0]
	}
	host.add("STATIC", remote, 24, 132, 452, 25, 0, body)
	host.add("STATIC", "PIN   "+host.app.pin, 24, 165, 455, 30, 0, emphasis)
	host.add("BUTTON", "Apri regia", 24, 221, 150, 37, 101, body)
	host.add("BUTTON", "Postazione e rete", 186, 221, 165, 37, 102, body)
	host.add("BUTTON", "Esci…", 365, 221, 90, 37, cmdQuit, body)
	host.app.Lock()
	host.app.onRoomIconChange = func() { user32.NewProc("PostMessageW").Call(host.window, roomIconMessage, 0, 0) }
	host.app.Unlock()
	defer func() { host.app.Lock(); host.app.onRoomIconChange = nil; host.app.Unlock() }()
	host.refreshRoomIcon()
	host.inTray = host.tray(0)
	if !host.inTray {
		user32.NewProc("ShowWindow").Call(host.window, 6)
	}
	done := make(chan struct{})
	defer close(done)
	go func(hwnd uintptr) {
		select {
		case <-done:
			return
		case <-host.app.quit:
			user32.NewProc("PostMessageW").Call(hwnd, 0x8007, 0, 0)
		}
	}(host.window)
	host.console = regiaWindow{host: host, class: wide(class + "-Regia"), font: body, loading: regiaLoading{titleFont: title}, comReady: int32(hr) >= 0}
	defer host.console.unregister()
	host.command(cmdOpen)
	var msg [64]byte
	var pin runtime.Pinner
	pin.Pin(&msg[0])
	defer pin.Unpin()
	ptr := uintptr(unsafe.Pointer(&msg[0]))
	for {
		value, _, _ := user32.NewProc("GetMessageW").Call(ptr, 0, 0, 0)
		if int32(value) <= 0 {
			break
		}
		handled, _, _ := user32.NewProc("IsDialogMessageW").Call(host.window, ptr)
		if handled == 0 {
			user32.NewProc("TranslateMessage").Call(ptr)
			user32.NewProc("DispatchMessageW").Call(ptr)
		}
	}
	runtime.KeepAlive(&msg)
	return nil
}
func runStudio(app *App, server *http.Server, listener net.Listener, address, class string) error {
	if os.Getenv("INTERVALLO_NO_BROWSER") != "" {
		result := make(chan error, 1)
		go func() { result <- server.Serve(listener) }()
		select {
		case err := <-result:
			return err
		case <-app.quit:
			stopServer(server)
			return <-result
		}
	}
	go func() {
		if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
			showFailure(err)
		}
	}()
	host := hostWindow{app: app, address: address}
	err := host.run(class)
	stopServer(server)
	app.Lock()
	app.closePlayer()
	app.Unlock()
	return err
}
