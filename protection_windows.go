package main

import (
	"strings"
	"sync"
	"syscall"
	"unsafe"
)

// SS_BLACKRECT is a system colour. Keep both protection states independent
// of the Windows theme, wallpaper, VLC decoder and any file on the network.
var protectionClass = sync.OnceValue(func() uintptr {
	instance, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	brush, _, _ := loadingGDI.NewProc("GetStockObject").Call(4) // BLACK_BRUSH
	wc := windowClass{procedure: syscall.NewCallback(protectionProc), instance: instance, background: brush, name: wide("Intervallo.Protection")}
	atom, _, _ := user32.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&wc)))
	return atom
})

func protectionWindow(parent, w, h uintptr) uintptr {
	atom := protectionClass()
	if atom == 0 {
		return 0
	}
	instance, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	hwnd, _, _ := user32.NewProc("CreateWindowExW").Call(0, atom, 0, 0x44000000, 0, 0, w, h, parent, 0, instance, 0)
	return hwnd
}
func protectionProc(hwnd, msg, wp, lp uintptr) uintptr {
	switch msg {
	case 0x14:
		return 1 // WM_ERASEBKGND
	case 0xf:
		var ps [12]uintptr
		dc, _, _ := user32.NewProc("BeginPaint").Call(hwnd, uintptr(unsafe.Pointer(&ps[0])))
		paintProtection(hwnd, dc)
		user32.NewProc("EndPaint").Call(hwnd, uintptr(unsafe.Pointer(&ps[0])))
		return 0
	case 0x318: // WM_PRINTCLIENT
		paintProtection(hwnd, wp)
		return 0
	}
	result, _, _ := user32.NewProc("DefWindowProcW").Call(hwnd, msg, wp, lp)
	return result
}
func paintProtection(hwnd, dc uintptr) {
	var client displayRect
	user32.NewProc("GetClientRect").Call(hwnd, uintptr(unsafe.Pointer(&client)))
	var text [401]uint16
	user32.NewProc("GetWindowTextW").Call(hwnd, uintptr(unsafe.Pointer(&text[0])), uintptr(len(text)))
	message := strings.TrimSpace(syscall.UTF16ToString(text[:]))
	w, h := client.Right, client.Bottom
	if message == "" || w < 40 || h < 40 {
		loadingGDI.NewProc("PatBlt").Call(dc, 0, 0, uintptr(w), uintptr(h), 0x42) // BLACKNESS
		return
	}
	mem, _, _ := loadingGDI.NewProc("CreateCompatibleDC").Call(dc)
	bmp, _, _ := loadingGDI.NewProc("CreateCompatibleBitmap").Call(dc, uintptr(w), uintptr(h))
	if mem == 0 || bmp == 0 {
		paintLoadingRect(dc, client, 0)
	} else {
		old, _, _ := loadingGDI.NewProc("SelectObject").Call(mem, bmp)
		drawCourtesy(mem, client, message)
		loadingGDI.NewProc("BitBlt").Call(dc, 0, 0, uintptr(w), uintptr(h), mem, 0, 0, 0xcc0020)
		loadingGDI.NewProc("SelectObject").Call(mem, old)
	}
	if bmp != 0 {
		loadingGDI.NewProc("DeleteObject").Call(bmp)
	}
	if mem != 0 {
		loadingGDI.NewProc("DeleteDC").Call(mem)
	}
}

func drawCourtesy(dc uintptr, area displayRect, message string) {
	w, h := area.Right, area.Bottom
	unit := min(h, w*9/16)
	paintLoadingRect(dc, area, 0)
	loadingGDI.NewProc("SetBkMode").Call(dc, 1)
	loadingGDI.NewProc("SetTextColor").Call(dc, 0xffffff)
	words := strings.Fields(message)
	// Allow wrapping a long address or other uninterrupted string.
	for i, word := range words {
		runes := []rune(word)
		var parts []string
		for len(runes) > 24 {
			parts = append(parts, string(runes[:24]))
			runes = runes[24:]
		}
		words[i] = strings.Join(append(parts, string(runes)), " ")
	}
	label := wide(strings.Join(words, " "))
	const flags = 0x10 | 0x1 | 0x800 // wrap, centre, literal &
	size := max(int32(12), unit*78/1000)
	padding := w / 9
	for {
		font, _, _ := loadingGDI.NewProc("CreateFontW").Call(uintptr(-size), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 4, 0, uintptr(unsafe.Pointer(wide("Georgia"))))
		prev, _, _ := loadingGDI.NewProc("SelectObject").Call(dc, font)
		rect := displayRect{Right: w - padding*2}
		user32.NewProc("DrawTextW").Call(dc, uintptr(unsafe.Pointer(label)), ^uintptr(0), uintptr(unsafe.Pointer(&rect)), flags|0x400)
		height := rect.Bottom
		fits := height < h*55/100 && rect.Right <= w-padding*2 || size <= 8
		if fits {
			top := (h - height) / 2
			rect = displayRect{Left: padding, Right: w - padding, Top: top, Bottom: h}
			user32.NewProc("DrawTextW").Call(dc, uintptr(unsafe.Pointer(label)), ^uintptr(0), uintptr(unsafe.Pointer(&rect)), flags)
		}
		loadingGDI.NewProc("SelectObject").Call(dc, prev)
		loadingGDI.NewProc("DeleteObject").Call(font)
		if fits {
			break
		}
		size = max(8, size*91/100)
	}
}
