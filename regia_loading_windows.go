package main

import (
	"math"
	"syscall"
	"time"
	"unsafe"
)

const loadingTimer = 2

var loadingGDI = syscall.NewLazyDLL("gdi32.dll")

// The native splash is visible before a browser controller exists. The timer
// invalidates only the progress track, leaving the room artwork stationary.
type regiaLoading struct {
	visible, animate                 bool
	started                          time.Time
	icon, titleFont                  uintptr
	room                             string
	paper, ink, muted, track, accent uintptr // Win32 COLORREF (BGR).
}

func (w *regiaWindow) beginLoading() {
	w.host.app.Lock()
	a := w.host.app.config.Appearance
	w.host.app.Unlock()
	l := &w.loading
	l.visible, l.started, l.room = true, time.Now(), a.Room
	l.paper, l.ink, l.muted, l.track, l.accent = 0xedf3f6, 0x292d25, 0x5d6658, 0xcdd9d5, 0x2e3f96
	if a.Accent == "petrolio" {
		l.accent = 0x595e18
	} else if a.Accent == "indaco" {
		l.accent = 0x834b4e
	}
	if a.Theme == "notte" {
		l.paper, l.ink, l.muted, l.track = 0x191b14, 0xe7f1f2, 0xbcc5bb, 0x444b3f
		switch a.Accent {
		case "petrolio":
			l.accent = 0xbad8a4
		case "indaco":
			l.accent = 0xf5c4ba
		default:
			l.accent = 0x9ab4f3
		}
	}
	id := uintptr(max(0, roomIconIndex(a.RoomIcon)) + 1)
	l.icon, _, _ = user32.NewProc("LoadImageW").Call(w.host.instance, id, 1, 128, 128, 0x8000)
	var animations int32 = 1
	user32.NewProc("SystemParametersInfoW").Call(0x1042, 0, uintptr(unsafe.Pointer(&animations)), 0)
	l.animate = animations != 0
	if l.animate {
		user32.NewProc("SetTimer").Call(w.hwnd, loadingTimer, 40, 0)
	}
	user32.NewProc("InvalidateRect").Call(w.hwnd, 0, 0)
	user32.NewProc("UpdateWindow").Call(w.hwnd)
}

func (w *regiaWindow) endLoading() {
	if !w.loading.visible {
		return
	}
	w.loading.visible = false
	user32.NewProc("KillTimer").Call(w.hwnd, loadingTimer)
	user32.NewProc("InvalidateRect").Call(w.hwnd, 0, 1)
}

func loadingBounds(hwnd uintptr) (client, track displayRect) {
	user32.NewProc("GetClientRect").Call(hwnd, uintptr(unsafe.Pointer(&client)))
	center, y := client.Right/2, client.Bottom/2
	half := min(int32(118), max(int32(5), center-20))
	track = displayRect{Left: center - half, Right: center + half, Top: y + 90, Bottom: y + 96}
	return
}

func (w *regiaWindow) loadingTick() {
	if !w.loading.visible {
		return
	}
	_, track := loadingBounds(w.hwnd)
	user32.NewProc("InvalidateRect").Call(w.hwnd, uintptr(unsafe.Pointer(&track)), 0)
}

func paintLoadingRect(dc uintptr, rect displayRect, color uintptr) {
	brush, _, _ := loadingGDI.NewProc("GetStockObject").Call(18) // DC_BRUSH
	loadingGDI.NewProc("SetDCBrushColor").Call(dc, color)
	user32.NewProc("FillRect").Call(dc, uintptr(unsafe.Pointer(&rect)), brush)
}

func loadingLabel(dc, font, color uintptr, rect displayRect, label string) {
	old, _, _ := loadingGDI.NewProc("SelectObject").Call(dc, font)
	loadingGDI.NewProc("SetTextColor").Call(dc, color)
	user32.NewProc("DrawTextW").Call(dc, uintptr(unsafe.Pointer(wide(label))), ^uintptr(0), uintptr(unsafe.Pointer(&rect)), 0x8825) // centered, single line, ellipsis, literal ampersands
	loadingGDI.NewProc("SelectObject").Call(dc, old)
}

func (w *regiaWindow) paintLoading() {
	// PAINTSTRUCT includes the device context, erase flag, update rectangle,
	// two BOOLs and the reserved buffer. Windows x64 aligns the context.
	var paint struct {
		dc              uintptr
		erase           int32
		rect            displayRect
		restore, update int32
		reserved        [32]byte
	}
	dc, _, _ := user32.NewProc("BeginPaint").Call(w.hwnd, uintptr(unsafe.Pointer(&paint)))
	defer user32.NewProc("EndPaint").Call(w.hwnd, uintptr(unsafe.Pointer(&paint)))
	l := &w.loading
	client, track := loadingBounds(w.hwnd)
	cx, cy := client.Right/2, client.Bottom/2
	// On each animation tick only the small dirty track needs painting.
	if paint.rect.Top < track.Top || paint.rect.Bottom > track.Bottom || paint.rect.Left < track.Left || paint.rect.Right > track.Right {
		paintLoadingRect(dc, client, l.paper)
		user32.NewProc("DrawIconEx").Call(dc, uintptr(cx-56), uintptr(cy-115), l.icon, 112, 112, 0, 0, 3)
		loadingGDI.NewProc("SetBkMode").Call(dc, 1)
		textBounds := displayRect{Left: 12, Top: cy + 5, Right: client.Right - 12, Bottom: cy + 45}
		loadingLabel(dc, l.titleFont, l.ink, textBounds, "Apertura della regia")
		textBounds.Top, textBounds.Bottom = cy+46, cy+74
		loadingLabel(dc, w.font, l.muted, textBounds, l.room)
	}
	paintLoadingRect(dc, track, l.track)
	length := (track.Right - track.Left) / 3
	fraction := 0.5
	if l.animate {
		fraction = (1 - math.Cos(2*math.Pi*time.Since(l.started).Seconds()/1.6)) / 2
	}
	left := track.Left + int32(float64(track.Right-track.Left-length)*fraction)
	bar := displayRect{Left: left, Top: track.Top, Right: left + length, Bottom: track.Bottom}
	paintLoadingRect(dc, bar, l.accent)
}
