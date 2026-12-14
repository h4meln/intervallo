package main

import (
	"errors"
	"fmt"
	"slices"
	"sync"
	"syscall"
	"unsafe"
)

type displayRect struct{ Left, Top, Right, Bottom int32 }
type monitorInfo struct {
	Size         uint32
	Bounds, Work displayRect
	Flags        uint32
	Device       [32]uint16
}
type Display struct {
	ID, Name      string
	Primary       bool
	Width, Height int32
	bounds        displayRect
}

var monitorCallback = syscall.NewCallback(func(handle, dc, rect, param uintptr) uintptr {
	var info monitorInfo
	info.Size = uint32(unsafe.Sizeof(info))
	ok, _, _ := user32.NewProc("GetMonitorInfoW").Call(handle, uintptr(unsafe.Pointer(&info)))
	if ok != 0 {
		// Enumeration is synchronous; one collector is active while the mutex is held.
		currentDisplays = append(currentDisplays, Display{ID: syscall.UTF16ToString(info.Device[:]), Primary: info.Flags&1 != 0, Width: info.Bounds.Right - info.Bounds.Left, Height: info.Bounds.Bottom - info.Bounds.Top, bounds: info.Bounds})
	}
	return 1
})
var displayLock sync.Mutex
var currentDisplays []Display

func displays() []Display {
	displayLock.Lock()
	defer displayLock.Unlock()
	currentDisplays = nil
	user32.NewProc("EnumDisplayMonitors").Call(0, 0, monitorCallback, 0)
	list := slices.Clone(currentDisplays)
	for i := range list {
		list[i].Name = fmt.Sprintf("Schermo %d", i+1)
		if list[i].Primary {
			list[i].Name += " · principale"
		}
	}
	return list
}
func chooseDisplay(id string) (Display, error) {
	for _, d := range displays() {
		if id == d.ID || (id == "" && d.Primary) {
			return d, nil
		}
	}
	return Display{}, errors.New("Schermo scollegato. Apri Postazione e scegli un’uscita disponibile.")
}
