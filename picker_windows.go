package main

import (
	"context"
	"errors"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var (
	pickerSlot = make(chan struct{}, 1)
	ole32      = syscall.NewLazyDLL("ole32.dll")
)

const releaseCOM = 2

type shellObject struct{ table *[64]uintptr }

//go:uintptrescapes
func (o *shellObject) call(slot int, args ...uintptr) uint32 {
	result, _, _ := syscall.SyscallN(o.table[slot], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return uint32(result)
}
func pickWindows(ctx context.Context, kind string) (string, error) {
	select {
	case pickerSlot <- struct{}{}:
		defer func() { <-pickerSlot }()
	default:
		return "", errors.New("È già aperta una finestra di scelta sul PC di proiezione.")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	hr, _, _ := ole32.NewProc("CoInitializeEx").Call(0, 2)
	if int32(hr) < 0 {
		return "", errors.New("Windows non ha inizializzato la scelta file.")
	}
	defer ole32.NewProc("CoUninitialize").Call()
	title := "Collega il file originale a Intervallo"
	if kind == "folder" {
		title = "Scegli una cartella della sala"
	}
	// A transient topmost owner keeps the dialog on the operator's monitor. It is
	// independent from the hidden tray window and never disables an unrelated app.
	var pos struct{ X, Y int32 }
	user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&pos)))
	owner, _, _ := user32.NewProc("CreateWindowExW").Call(0x88, uintptr(unsafe.Pointer(wide("STATIC"))), 0, 0x80000000, uintptr(pos.X), uintptr(pos.Y), 1, 1, 0, 0, 0, 0)
	if owner == 0 {
		return "", errors.New("Impossibile aprire la finestra di selezione.")
	}
	defer user32.NewProc("DestroyWindow").Call(owner)
	user32.NewProc("ShowWindow").Call(owner, 5)
	user32.NewProc("SetForegroundWindow").Call(owner)
	done, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		select {
		case <-done:
			return
		case <-ctx.Done():
		}
		ticker := time.NewTicker(80 * time.Millisecond)
		defer ticker.Stop()
		for {
			popup, _, _ := user32.NewProc("GetLastActivePopup").Call(owner)
			if popup != 0 && popup != owner {
				user32.NewProc("PostMessageW").Call(popup, 0x10, 0, 0)
			}
			select {
			case <-done:
				return
			case <-ticker.C:
			}
		}
	}()
	selected, err := classicDialog(owner, kind, title)
	close(done)
	<-stopped
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	return selected, err
}
