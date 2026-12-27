package main

import (
	"errors"
	"runtime"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var folderInit = syscall.NewCallback(func(hwnd, msg, arg, data uintptr) uintptr {
	if msg == 1 {
		user32.NewProc("SetWindowTextW").Call(hwnd, data)
		user32.NewProc("SetWindowPos").Call(hwnd, ^uintptr(0), 0, 0, 0, 0, 3)
	}
	return 0
})

func classicDialog(owner uintptr, kind, title string) (string, error) {
	var buf [32768]uint16
	if kind == "folder" {
		shell := syscall.NewLazyDLL("shell32.dll")
		var display [512]uint16
		info := struct {
			Owner, Root uintptr
			Name, Title *uint16
			Flags       uint32
			Callback    uintptr
			Param       *uint16
			Image       int32
		}{Owner: owner, Name: &display[0], Title: wide("Scegli una cartella da rendere disponibile alla sala."), Flags: 0x51, Callback: folderInit, Param: wide(title)}
		id, _, _ := shell.NewProc("SHBrowseForFolderW").Call(uintptr(unsafe.Pointer(&info)))
		runtime.KeepAlive(info)
		if id == 0 {
			return "", nil
		}
		defer ole32.NewProc("CoTaskMemFree").Call(id)
		ok, _, _ := shell.NewProc("SHGetPathFromIDListW").Call(id, uintptr(unsafe.Pointer(&buf[0])))
		if ok == 0 {
			return "", errors.New("Cartella non disponibile.")
		}
	} else {
		var ofn struct {
			Size                             uint32
			Owner, Instance                  uintptr
			Filter, CustomFilter             *uint16
			MaxCustom, Index                 uint32
			File                             *uint16
			MaxFile                          uint32
			FileTitle                        *uint16
			MaxTitle                         uint32
			InitialDir, Title                *uint16
			Flags                            uint32
			Offset, Extension                uint16
			DefaultExt                       *uint16
			Custom, Hook, Template, Reserved uintptr
			Reserved2, FlagsEx               uint32
		}
		pattern := "Video\x00*.mp4;*.mkv;*.mov;*.avi;*.m4v;*.webm;*.ts;*.mpeg;*.mpg\x00\x00"
		if kind == "media" {
			pattern = "Immagini e video\x00*.jpg;*.jpeg;*.png;*.bmp;*.webp;*.mp4;*.mkv;*.mov;*.avi;*.m4v;*.webm;*.ts;*.mpeg;*.mpg\x00\x00"
		} else if kind == "image" {
			pattern = "Immagini\x00*.jpg;*.jpeg;*.png;*.bmp;*.webp\x00\x00"
		}
		filter := utf16.Encode([]rune(pattern))
		ofn.Size = uint32(unsafe.Sizeof(ofn))
		ofn.Owner = owner
		ofn.Title = wide(title)
		ofn.Filter = &filter[0]
		ofn.Index = 1
		ofn.File = &buf[0]
		ofn.MaxFile = uint32(len(buf))
		ofn.Flags = 0x80000 | 0x1000 | 0x800 | 8 | 4 | 0x2000000
		dll := syscall.NewLazyDLL("comdlg32.dll")
		ok, _, _ := dll.NewProc("GetOpenFileNameW").Call(uintptr(unsafe.Pointer(&ofn)))
		runtime.KeepAlive(ofn)
		if ok == 0 {
			err, _, _ := dll.NewProc("CommDlgExtendedError").Call()
			if err != 0 {
				return "", errors.New("Impossibile aprire il selettore di Windows.")
			}
			return "", nil
		}
	}
	return syscall.UTF16ToString(buf[:]), nil
}
