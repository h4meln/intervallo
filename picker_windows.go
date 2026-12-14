package main

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var (
	pickerSlot        = make(chan struct{}, 1)
	ole32             = syscall.NewLazyDLL("ole32.dll")
	fileOpenClass     = syscall.GUID{Data1: 0xdc1c5a9c, Data2: 0xe88a, Data3: 0x4dde, Data4: [8]byte{0xa5, 0xa1, 0x60, 0xf8, 0x2a, 0x20, 0xae, 0xf7}}
	fileOpenInterface = syscall.GUID{Data1: 0xd57c7288, Data2: 0xd4ad, Data3: 0x4768, Data4: [8]byte{0xbe, 0x02, 0x9d, 0x96, 0x95, 0x32, 0xd9, 0x60}}
)

// Slots follow IFileDialog (including IUnknown and IModalWindow) and IShellItem.
const (
	releaseCOM     = 2
	showDialog     = 3
	setFileTypes   = 4
	setOptions     = 9
	getOptions     = 10
	setDialogTitle = 17
	getResult      = 20
	getDisplayName = 5
)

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
	var dialog *shellObject
	hr, _, _ = ole32.NewProc("CoCreateInstance").Call(uintptr(unsafe.Pointer(&fileOpenClass)), 0, 1, uintptr(unsafe.Pointer(&fileOpenInterface)), uintptr(unsafe.Pointer(&dialog)))
	if int32(hr) < 0 {
		return "", errors.New("Impossibile aprire Esplora file.")
	}
	defer dialog.call(releaseCOM)
	var flags uint32
	dialog.call(getOptions, uintptr(unsafe.Pointer(&flags)))
	flags |= 0x40 | 0x800 | 0x8 // filesystem, existing path, preserve working directory
	title := "Collega il file originale a Intervallo"
	if kind == "folder" {
		flags |= 0x20
		title = "Scegli una cartella della sala"
	} else {
		flags |= 0x1000
		name, pattern := "Video", "*.mp4;*.mkv;*.mov;*.avi;*.m4v;*.webm;*.ts;*.mpeg;*.mpg"
		if kind == "image" {
			name, pattern = "Immagini", "*.png;*.jpg;*.jpeg;*.bmp;*.webp"
		}
		filter := struct{ Name, Pattern *uint16 }{wide(name), wide(pattern)}
		if int32(dialog.call(setFileTypes, 1, uintptr(unsafe.Pointer(&filter)))) < 0 {
			return "", errors.New("Filtro file non disponibile.")
		}
		runtime.KeepAlive(filter)
	}
	if int32(dialog.call(setOptions, uintptr(flags))) < 0 {
		return "", errors.New("Impossibile configurare la scelta file.")
	}
	dialog.call(setDialogTitle, uintptr(unsafe.Pointer(wide(title))))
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
	result := dialog.call(showDialog, owner)
	close(done)
	<-stopped
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if result == 0x800704c7 {
		return "", nil
	}
	if int32(result) < 0 {
		return "", fmt.Errorf("La finestra di Windows non si è aperta (%08x).", result)
	}
	var item *shellObject
	if int32(dialog.call(getResult, uintptr(unsafe.Pointer(&item)))) < 0 {
		return "", errors.New("Nessun elemento selezionato.")
	}
	defer item.call(releaseCOM)
	var path *uint16
	if int32(item.call(getDisplayName, 0x80058000, uintptr(unsafe.Pointer(&path)))) < 0 || path == nil {
		return "", errors.New("Scegli un elemento del file system.")
	}
	defer ole32.NewProc("CoTaskMemFree").Call(uintptr(unsafe.Pointer(path)))
	length, _, _ := kernel32.NewProc("lstrlenW").Call(uintptr(unsafe.Pointer(path)))
	return syscall.UTF16ToString(unsafe.Slice(path, int(length))), nil
}
