package main

import (
	"log"
	"syscall"
	"unsafe"
)

const (
	roomIconMessage = 0x8009
	trayMessage     = 0x8006
	cmdOpen         = 101
	cmdStation      = 102
	cmdDetails      = 103
	cmdQuit         = 104
)

var shell32 = syscall.NewLazyDLL("shell32.dll")

// NOTIFYICONDATAW for the x64 Windows build.
type notifyIconData struct {
	Size                uint32
	Window              uintptr
	ID, Flags, Callback uint32
	Icon                uintptr
	Tip                 [128]uint16
	State, StateMask    uint32
	Info                [256]uint16
	Timeout             uint32
	InfoTitle           [64]uint16
	InfoFlags           uint32
	GUID                [16]byte
	BalloonIcon         uintptr
}

func (host *hostWindow) tray(operation uintptr) bool {
	data := notifyIconData{Window: host.window, ID: 1, Flags: 7, Callback: trayMessage, Icon: host.smallIcon}
	data.Size = uint32(unsafe.Sizeof(data))
	tip, _ := syscall.UTF16FromString("Intervallo Studio · Regia attiva")
	copy(data.Tip[:], tip)
	ok, _, _ := shell32.NewProc("Shell_NotifyIconW").Call(operation, uintptr(unsafe.Pointer(&data)))
	return ok != 0
}

func loadRoomIcons(key string) (big, small uintptr) {
	instance, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	id := uintptr(max(0, roomIconIndex(key)) + 1)
	load := func(metric uintptr) uintptr {
		size, _, _ := user32.NewProc("GetSystemMetrics").Call(metric)
		handle, _, _ := user32.NewProc("LoadImageW").Call(instance, id, 1, size, size, 0x8000) // LR_SHARED
		return handle
	}
	return load(11), load(49)
}

func (host *hostWindow) refreshRoomIcon() {
	host.app.Lock()
	key := host.app.config.Appearance.RoomIcon
	host.app.Unlock()
	host.icon, host.smallIcon = loadRoomIcons(key)
	setWindowIcons(host.window, host.icon, host.smallIcon)
	setWindowIcons(host.console.hwnd, host.icon, host.smallIcon)
	if host.inTray {
		host.tray(1)
	}
	if err := updateRoomShortcut(max(0, roomIconIndex(key))); err != nil {
		log.Printf("Collegamento nel menu Start: %v", err)
	}
}

func setWindowIcons(hwnd, big, small uintptr) {
	if hwnd != 0 {
		user32.NewProc("SendMessageW").Call(hwnd, 0x80, 0, small)
		user32.NewProc("SendMessageW").Call(hwnd, 0x80, 1, big)
	}
}

func (host *hostWindow) trayMenu() {
	menu, _, _ := user32.NewProc("CreatePopupMenu").Call()
	if menu == 0 {
		return
	}
	defer user32.NewProc("DestroyMenu").Call(menu)
	appendItem := func(id uintptr, label string) {
		user32.NewProc("AppendMenuW").Call(menu, 0, id, uintptr(unsafe.Pointer(wide(label))))
	}
	appendItem(cmdOpen, "Apri regia")
	appendItem(cmdStation, "Postazione e rete")
	appendItem(cmdDetails, "Dettagli della regia")
	user32.NewProc("AppendMenuW").Call(menu, 0x800, 0, 0)
	appendItem(cmdQuit, "Esci da Intervallo…")
	var pos struct{ X, Y int32 }
	user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&pos)))
	user32.NewProc("SetForegroundWindow").Call(host.window)
	command, _, _ := user32.NewProc("TrackPopupMenu").Call(menu, 0x102, uintptr(pos.X), uintptr(pos.Y), 0, host.window, 0)
	user32.NewProc("PostMessageW").Call(host.window, 0, 0, 0)
	if command != 0 {
		host.command(command)
	}
}

func (host *hostWindow) command(id uintptr) {
	switch id {
	case cmdOpen:
		host.console.open("")
	case cmdStation:
		host.console.open("/postazione")
	case cmdDetails:
		user32.NewProc("ShowWindow").Call(host.window, 9)
		user32.NewProc("SetForegroundWindow").Call(host.window)
	case cmdQuit:
		text := "Chiudere la regia? I dispositivi collegati verranno disconnessi."
		host.app.Lock()
		if host.app.running() {
			text = "La proiezione è in corso. Fermarla e chiudere la regia per tutti i dispositivi?"
		}
		host.app.Unlock()
		result, _, _ := user32.NewProc("MessageBoxW").Call(host.window, uintptr(unsafe.Pointer(wide(text))), uintptr(unsafe.Pointer(wide("Esci da Intervallo Studio"))), 0x50124)
		if result == 6 {
			user32.NewProc("DestroyWindow").Call(host.window)
		}
	}
}
