package main

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

// IShellLinkW and IPersistFile. The shortcut belongs to this user and
// references a resource in the released executable without rewriting it.
func shortcutGUID(id uint32) syscall.GUID {
	return syscall.GUID{Data1: id, Data4: [8]byte{0xc0, 0, 0, 0, 0, 0, 0, 0x46}}
}

func updateRoomShortcut(index int) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	dir := filepath.Join(base, "Microsoft", "Windows", "Start Menu", "Programs", "Intervallo")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	name := filepath.Join(dir, "Intervallo.lnk")
	class, iid, persistIID := shortcutGUID(0x21401), shortcutGUID(0x214f9), shortcutGUID(0x10b)
	var link, persist *shellObject
	hr, _, _ := ole32.NewProc("CoCreateInstance").Call(uintptr(unsafe.Pointer(&class)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&link)))
	if int32(hr) < 0 {
		return fmt.Errorf("IShellLinkW: %08x", uint32(hr))
	}
	defer link.call(releaseCOM)
	path := wide(exe)
	if int32(link.call(20, uintptr(unsafe.Pointer(path)))) < 0 || int32(link.call(17, uintptr(unsafe.Pointer(path)), uintptr(index))) < 0 {
		return fmt.Errorf("Windows non ha impostato la destinazione del collegamento")
	}
	if int32(link.call(0, uintptr(unsafe.Pointer(&persistIID)), uintptr(unsafe.Pointer(&persist)))) < 0 {
		return fmt.Errorf("IPersistFile non disponibile")
	}
	defer persist.call(releaseCOM)
	tmp, err := os.CreateTemp(dir, "regia-*.lnk")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err = tmp.Close(); err != nil {
		return err
	}
	if hr := persist.call(6, uintptr(unsafe.Pointer(wide(tmp.Name()))), 1); int32(hr) < 0 {
		return fmt.Errorf("salvataggio collegamento: %08x", hr)
	}
	if err = os.Rename(tmp.Name(), name); err != nil {
		return err
	}
	// Retire the shortcut created by releases up to 0.8 after installing its replacement.
	oldDir := filepath.Join(filepath.Dir(dir), "Intervallo Studio")
	_ = os.Remove(filepath.Join(oldDir, "Intervallo Studio.lnk"))
	_ = os.Remove(oldDir) // Only succeeds when empty.
	shell32.NewProc("SHChangeNotify").Call(0x2000, 5, uintptr(unsafe.Pointer(wide(name))), 0)
	return nil
}
