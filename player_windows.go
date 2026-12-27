package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32       = syscall.NewLazyDLL("user32.dll")
	kernel32     = syscall.NewLazyDLL("kernel32.dll")
	engineLock   sync.Mutex
	sharedEngine *Engine
)

func loadEngine() (*Engine, error) {
	engineLock.Lock()
	defer engineLock.Unlock()
	if sharedEngine != nil {
		return sharedEngine, nil
	}
	engine, err := openEngine()
	if err == nil {
		sharedEngine = engine
	}
	return engine, err
}

type Engine struct {
	version    string
	instance   uintptr
	dll        *syscall.DLL
	procedures sync.Map
}

func (e *Engine) call(name string, args ...uintptr) uintptr {
	proc, found := e.procedures.Load(name)
	if !found {
		proc = e.dll.MustFindProc("libvlc_" + name)
		e.procedures.Store(name, proc)
	}
	value, _, _ := proc.(*syscall.Proc).Call(args...)
	return value
}
func bytesPtr(value string) *byte {
	ptr, _ := syscall.BytePtrFromString(value)
	return ptr
}
func openEngine() (*Engine, error) {
	var candidates []string
	if binary, err := exec.LookPath("vlc.exe"); err == nil {
		candidates = append(candidates, filepath.Dir(binary))
	}
	for _, variable := range []string{"ProgramW6432", "ProgramFiles", "LOCALAPPDATA"} {
		if base := os.Getenv(variable); base != "" {
			candidates = append(candidates, filepath.Join(base, "VideoLAN", "VLC"))
		}
	}
	for _, dir := range candidates {
		pluginDir := filepath.Join(dir, "plugins")
		if info, err := os.Stat(pluginDir); err != nil || !info.IsDir() {
			continue
		}
		name, _ := syscall.UTF16PtrFromString(filepath.Join(dir, "libvlc.dll"))
		handle, _, _ := kernel32.NewProc("LoadLibraryExW").Call(uintptr(unsafe.Pointer(name)), 0, 0x1100)
		if handle == 0 {
			continue
		}
		dll := &syscall.DLL{Name: "libvlc.dll", Handle: syscall.Handle(handle)}
		getVersion, err := dll.FindProc("libvlc_get_version")
		if err != nil {
			_ = dll.Release()
			continue
		}
		version, _, _ := getVersion.Call()
		var versionPrefix [96]byte
		if version != 0 {
			kernel32.NewProc("lstrcpynA").Call(uintptr(unsafe.Pointer(&versionPrefix[0])), version, uintptr(len(versionPrefix)))
		}
		if versionPrefix[0] != '3' || versionPrefix[1] != '.' {
			_ = dll.Release()
			continue
		}
		e := &Engine{dll: dll, version: strings.TrimRight(string(versionPrefix[:]), "\x00")}
		_ = os.Setenv("VLC_PLUGIN_PATH", pluginDir)
		args := []*byte{bytesPtr("--quiet"), bytesPtr("--no-video-title-show"), bytesPtr("--no-osd"), bytesPtr("--no-input-fast-seek"), bytesPtr("--image-duration=-1"), bytesPtr("--no-mouse-events"), bytesPtr("--no-keyboard-events")}
		e.instance = e.call("new", uintptr(len(args)), uintptr(unsafe.Pointer(&args[0])))
		runtime.KeepAlive(args)
		if e.instance != 0 {
			return e, nil
		}
		_ = dll.Release()
	}
	return nil, errors.New("Installa VLC 3 a 64 bit sul PC di proiezione.")
}

func (e *Engine) media(path string) uintptr {
	name := bytesPtr(path)
	media := e.call("media_new_path", e.instance, uintptr(unsafe.Pointer(name)))
	runtime.KeepAlive(name)
	return media
}

func (e *Engine) option(media uintptr, value string) {
	option := bytesPtr(value)
	e.call("media_add_option", media, uintptr(unsafe.Pointer(option)))
	runtime.KeepAlive(option)
}

func durationMS(path string) (int, error) {
	ms, _, _, err := mediaInfo(path, false)
	return ms, err
}

func scanTracks(path string) ([]Track, []Track) {
	_, audio, subtitles, _ := mediaInfo(path, true)
	return audio, subtitles
}

// Read the duration and requested tracks from one LibVLC parse. Track
// selection also works for a stream without a known duration.
func mediaInfo(path string, withTracks bool) (int, []Track, []Track, error) {
	e, err := loadEngine()
	if err != nil {
		return 0, nil, nil, err
	}
	media := e.media(path)
	if media == 0 {
		return 0, nil, nil, errors.New("LibVLC non riesce a leggere il file.")
	}
	defer e.call("media_release", media)
	if int32(e.call("media_parse_with_options", media, 1, 4000)) != 0 {
		return 0, nil, nil, errors.New("Durata non disponibile.")
	}
	defer e.call("media_parse_stop", media)
	until := time.Now().Add(4500 * time.Millisecond)
	for time.Now().Before(until) {
		switch e.call("media_get_parsed_status", media) {
		case 4:
			var audio, subtitles []Track
			if withTracks {
				audio, subtitles = e.languages(media)
			}
			ms := int64(e.call("media_get_duration", media))
			if ms > 0 {
				return int(ms), audio, subtitles, nil
			}
			return 0, audio, subtitles, errors.New("Durata non disponibile.")
		case 1, 2, 3:
			return 0, nil, nil, errors.New("Durata non disponibile.")
		}
		time.Sleep(15 * time.Millisecond)
	}
	return 0, nil, nil, errors.New("Durata non disponibile.")
}

type Screen struct {
	overlay     uintptr
	keys        chan string
	shown       bool
	onSecondary bool
	window      uintptr
	surfaces    [2]uintptr
	thread      uintptr
	done        chan struct{}
}

func openScreen(display Display, rehearsal bool) (*Screen, error) {
	s := &Screen{keys: make(chan string, 4), done: make(chan struct{}), onSecondary: !display.Primary}
	ready := make(chan error, 1)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(s.done)
		s.thread, _, _ = kernel32.NewProc("GetCurrentThreadId").Call()
		class, _ := syscall.UTF16PtrFromString("STATIC")
		title, _ := syscall.UTF16PtrFromString("Intervallo — Proiezione")
		width, height := uintptr(display.Width), uintptr(display.Height)
		left, top := display.bounds.Left, display.bounds.Top
		style := uintptr(0x80000000)
		if rehearsal && display.Primary {
			style = 0x00CA0000
			width = uintptr(min(display.Width*2/3, 960))
			height = width*9/16 + 40
			left += display.Width - int32(width) - 16
			top += 30
			title, _ = syscall.UTF16PtrFromString("Intervallo · Prova dello stacco")
		}
		create := user32.NewProc("CreateWindowExW")
		const clipChildren = 0x02000000
		const clipSiblings = 0x04000000
		const black = 4
		s.window, _, _ = create.Call(0, uintptr(unsafe.Pointer(class)), uintptr(unsafe.Pointer(title)), style|clipChildren|black, uintptr(left), uintptr(top), width, height, 0, 0, 0, 0)
		if s.window == 0 {
			ready <- errors.New("Impossibile aprire la finestra di proiezione.")
			return
		}
		defer user32.NewProc("DestroyWindow").Call(s.window)
		var client displayRect
		user32.NewProc("GetClientRect").Call(s.window, uintptr(unsafe.Pointer(&client)))
		width, height = uintptr(client.Right), uintptr(client.Bottom)
		for i := range s.surfaces {
			hwnd, _, _ := create.Call(0, uintptr(unsafe.Pointer(class)), 0, 0x50000000|clipChildren|clipSiblings|black, 0, 0, width, height, s.window, 0, 0, 0)
			if hwnd == 0 {
				ready <- errors.New("Impossibile creare la superficie video.")
				return
			}
			s.surfaces[i] = hwnd
		}
		s.overlay = protectionWindow(s.window, width, height)
		if s.overlay == 0 {
			ready <- errors.New("Protezione schermo non disponibile.")
			return
		}
		ready <- nil
		var msg [64]byte
		var pin runtime.Pinner
		pin.Pin(&msg[0])
		defer pin.Unpin()
		arg := uintptr(unsafe.Pointer(&msg[0]))
		for {
			value, _, _ := user32.NewProc("GetMessageW").Call(arg, 0, 0, 0)
			if int32(value) <= 0 {
				break
			}
			if *(*uint32)(unsafe.Pointer(&msg[8])) == 0x100 {
				key := *(*uint32)(unsafe.Pointer(&msg[16]))
				cmd := map[uint32]string{0x77: "pause", 0x78: "play", 0x79: "black"}[key]
				if cmd != "" {
					if msg[27]&64 == 0 {
						select {
						case s.keys <- cmd:
						default:
						}
					}
					continue
				}
			}
			user32.NewProc("TranslateMessage").Call(arg)
			user32.NewProc("DispatchMessageW").Call(arg)
		}
		runtime.KeepAlive(&msg)
	}()
	if err := <-ready; err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Screen) reveal(index int) {
	user32.NewProc("SetWindowPos").Call(s.surfaces[index], 0, 0, 0, 0, 0, 0x0013)
	user32.NewProc("ShowWindow").Call(s.overlay, 0)
	if !s.shown {
		s.shown = true
		s.bringForward()
	}
}

// Raise on the first frame or by an explicit operator command. Subsequent
// media changes swap child surfaces without moving the operator's windows.
func (s *Screen) bringForward() {
	if minimized, _, _ := user32.NewProc("IsIconic").Call(s.window); minimized != 0 {
		user32.NewProc("ShowWindow").Call(s.window, 9)
	}
	user32.NewProc("SetWindowPos").Call(s.window, ^uintptr(0), 0, 0, 0, 0, 0x53)
	if !s.onSecondary {
		user32.NewProc("SetForegroundWindow").Call(s.window)
		user32.NewProc("SetWindowPos").Call(s.window, ^uintptr(1), 0, 0, 0, 0, 0x13)
	}
}

func (s *Screen) close() {
	user32.NewProc("PostThreadMessageW").Call(s.thread, 0x0012, 0, 0)
	<-s.done
}

type Player struct {
	film           bool
	project        Project
	sound          SoundSettings
	warning        string
	engine         *Engine
	screen         *Screen
	players        [2]uintptr
	active         int
	standby        string // film cued on the hidden player behind the last lead-in still
	frameRequested bool
}
type Playback struct {
	TimeMS, LengthMS int
	State            string
	Time             int
}

func launchPlayer(displayID string, rehearsal bool, roomIcon string) (*Player, error) {
	engine, err := loadEngine()
	if err != nil {
		return nil, err
	}
	display, err := chooseDisplay(displayID)
	if err != nil {
		return nil, err
	}
	screen, err := openScreen(display, rehearsal)
	if err != nil {
		return nil, err
	}
	big, small := loadRoomIcons(roomIcon)
	setWindowIcons(screen.window, big, small)
	p := &Player{engine: engine, screen: screen, active: -1}
	for i, hwnd := range screen.surfaces {
		player := engine.call("media_player_new", engine.instance)
		if player == 0 {
			p.close()
			return nil, errors.New("LibVLC non ha creato il player.")
		}
		p.players[i] = player
		engine.call("media_player_set_hwnd", player, hwnd)
		engine.call("video_set_mouse_input", player, 0)
		engine.call("video_set_key_input", player, 0)
	}
	return p, nil
}

func (p *Player) load(player uintptr, path string, start int, repeat, film, paused bool) error {
	e := p.engine
	media := e.media(path)
	if media == 0 {
		return errors.New("LibVLC non riesce ad aprire il file.")
	}
	defer e.call("media_release", media)
	if film && p.project.AudioTrack != nil {
		e.option(media, fmt.Sprintf(":audio-track-id=%d", *p.project.AudioTrack))
	}
	if film && p.project.Subtitle != nil {
		e.option(media, fmt.Sprintf(":sub-track-id=%d", *p.project.Subtitle))
	}
	if start > 0 {
		e.option(media, fmt.Sprintf(":start-time=%.3f", float64(start)/1000))
	}
	if repeat {
		e.option(media, ":input-repeat=65535")
	}
	if paused {
		e.option(media, ":start-paused")
	}
	e.call("media_player_set_media", player, media)
	p.route(player)
	e.call("audio_set_mute", player, 1)
	if int32(e.call("media_player_play", player)) != 0 {
		return errors.New("LibVLC non riesce ad avviare il file.")
	}
	return nil
}

func (p *Player) cueFilm(path string) {
	if p.active < 0 || p.standby != "" {
		return
	}
	player := p.players[1-p.active]
	if p.load(player, path, 0, false, true, true) == nil {
		p.standby = path
		p.frameRequested = false
	}
}

// VLC can pause before creating the video output. Ask for the first frame
// once, on a normal player tick. Never wait here or change the front surface.
func (p *Player) primeFrame() {
	if p.standby == "" {
		return
	}
	e := p.engine
	player := p.players[1-p.active]
	switch e.call("media_player_get_state", player) {
	case 4:
		if !p.frameRequested {
			e.call("audio_set_mute", player, 1)
			if e.call("media_player_has_vout", player) == 0 {
				e.call("media_player_next_frame", player)
			}
			p.frameRequested = true
		}
	case 3:
		// If a decoder ignores start-paused, never let it advance off screen.
		e.call("audio_set_mute", player, 1)
		e.call("media_player_set_pause", player, 1)
	}
}

func (p *Player) play(path string, start int, repeat bool) error {
	e := p.engine
	next := 0
	if p.active >= 0 {
		next = 1 - p.active
		old := p.players[p.active]
		e.call("audio_set_mute", old, 1)
		e.call("media_player_set_pause", old, 1)
	}
	player := p.players[next]
	if p.standby != "" {
		match := p.film && p.standby == path && start == 0 && !repeat
		p.standby = ""
		if match && p.frameRequested && e.call("media_player_get_state", player) == 4 &&
			e.call("media_player_has_vout", player) > 0 && e.call("media_player_is_seekable", player) != 0 &&
			int64(e.call("media_player_get_time", player)) <= 100 {
			if err := p.tracks(player); err != nil {
				return err
			}
			old := p.players[p.active]
			// Reset VLC's clock as well as the frame. Otherwise time spent
			// on the welcome slate can skip the beginning of the movie.
			e.call("media_player_set_time", player, 0)
			p.screen.reveal(next)
			p.active = next
			p.applySound()
			e.call("media_player_set_pause", player, 0)
			e.call("media_player_stop", old)
			return nil
		}
		e.call("media_player_stop", player)
	}
	if err := p.load(player, path, start, repeat, p.film, false); err != nil {
		return err
	}

	until := time.Now().Add(7 * time.Second)
	var visibleSince time.Time
	for time.Now().Before(until) {
		state := e.call("media_player_get_state", player)
		if state == 7 || state == 6 || state == 5 {
			break
		}
		if state == 3 {
			e.call("audio_set_mute", player, 1)
			position := int64(e.call("media_player_get_time", player))
			length := int64(e.call("media_player_get_length", player))
			if start > 0 && length > 0 && int64(start) >= length {
				return errors.New("Il punto di ripresa supera la durata del film.")
			}
			if e.call("media_player_has_vout", player) > 0 {
				if visibleSince.IsZero() {
					visibleSince = time.Now()
				}
				if time.Since(visibleSince) >= 120*time.Millisecond && (start == 0 || position >= int64(start)) {
					if err := p.tracks(player); err != nil {
						return err
					}
					p.screen.reveal(next)
					if p.active >= 0 {
						e.call("media_player_stop", p.players[p.active])
					}
					p.active = next
					p.applySound()
					return nil
				}
			}
		}
		time.Sleep(35 * time.Millisecond)
	}
	return fmt.Errorf("LibVLC non ha mostrato %s.", filepath.Base(path))
}

func (p *Player) status() (Playback, error) {
	if visible, _, _ := user32.NewProc("IsWindow").Call(p.screen.window); visible == 0 {
		return Playback{}, errors.New("La finestra di proiezione è stata chiusa.")
	}
	player := p.players[p.active]
	e := p.engine
	state := e.call("media_player_get_state", player)
	if state == 7 {
		return Playback{}, errors.New("LibVLC ha segnalato un errore di riproduzione.")
	}
	ms := int(max(0, int64(e.call("media_player_get_time", player))))
	length := int(max(0, int64(e.call("media_player_get_length", player))))
	status := Playback{Time: ms / 1000, TimeMS: ms, LengthMS: length}
	switch state {
	case 3:
		status.State = "playing"
	case 4:
		status.State = "paused"
	case 5, 6:
		status.State = "ended"
	}
	return status, nil
}

func (app *App) filmTransport(command string) error {
	if app.vlc == nil || (app.state.Phase != "first" && app.state.Phase != "second") {
		return errors.New("Questi comandi sono disponibili durante il film.")
	}
	p := app.vlc
	play, err := p.status()
	if err != nil {
		return err
	}
	if play.State != "playing" && play.State != "paused" {
		return errors.New("Attendi che il film sia pronto.")
	}
	player := p.players[p.active]
	if command == "pause" || command == "play" {
		pause := command == "pause"
		if pause && p.engine.call("media_player_can_pause", player) == 0 {
			return errors.New("Questo file non supporta la pausa.")
		}
		var flag uintptr
		if pause {
			flag = 1
		}
		p.engine.call("media_player_set_pause", player, flag)
		app.state.Paused = pause
		app.positionMS = play.TimeMS
		app.state.Position = play.Time
		return nil
	}
	if p.engine.call("media_player_is_seekable", player) == 0 || play.LengthMS <= 0 {
		return errors.New("Questo file non consente lo spostamento.")
	}
	end := play.LengthMS - 1
	if app.state.Phase == "first" && app.show().programmed() {
		end = min(end, app.show().cutMS()-1)
	}
	delta := 10000
	if command == "back10" {
		delta = -delta
	}
	target := max(0, min(end, play.TimeMS+delta))
	p.engine.call("media_player_set_time", player, uintptr(target))
	app.positionMS = target
	app.state.Position = target / 1000
	return nil
}

func (p *Player) close() {
	for _, player := range p.players {
		if player == 0 {
			continue
		}
		p.engine.call("media_player_stop", player)
		p.engine.call("media_player_release", player)
	}
	p.screen.close()
}
