package main

import (
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"unsafe"
)

type SoundSettings struct {
	Device      string
	Volume      int
	Mute        bool
	Courtesy    string
	UseCourtesy bool
}
type Track struct {
	ID   int
	Name string
}
type AudioDevice struct{ ID, Name string }

func (s *Screen) alive() bool { ok, _, _ := user32.NewProc("IsWindow").Call(s.window); return ok != 0 }
func (p *Player) cover(card bool) {
	s := p.screen
	user32.NewProc("SetWindowPos").Call(s.overlay, 0, 0, 0, 0, 0, 0x53)
	if card {
		user32.NewProc("SetWindowPos").Call(s.card, 0, 0, 0, 0, 0, 0x53)
	} else {
		user32.NewProc("ShowWindow").Call(s.card, 0)
	}
	if !s.shown {
		s.shown = true
		s.bringForward()
	}
	for _, v := range p.players {
		p.engine.call("audio_set_mute", v, 1)
		p.engine.call("media_player_set_pause", v, 1)
	}
}
func (p *Player) setup(show Project, sound SoundSettings) {
	p.project = show
	p.sound = sound
	user32.NewProc("SetWindowTextW").Call(p.screen.card, uintptr(unsafe.Pointer(syscall.StringToUTF16Ptr(sound.Courtesy))))
	for _, v := range p.players {
		p.route(v)
	}
}
func flag(b bool) uintptr {
	if b {
		return 1
	}
	return 0
}
func (p *Player) route(v uintptr) {
	if p.sound.Device != "" {
		d := bytesPtr(p.sound.Device)
		p.engine.call("audio_output_device_set", v, 0, uintptr(unsafe.Pointer(d)))
		runtime.KeepAlive(d)
	}
	p.engine.call("audio_set_volume", v, uintptr(p.sound.Volume))
}
func (p *Player) applySound() {
	p.warning = ""
	for i, v := range p.players {
		mute := p.sound.Mute || i != p.active
		e := p.engine
		e.call("audio_set_mute", v, flag(mute))
		if int32(e.call("audio_set_volume", v, uintptr(p.sound.Volume))) < 0 && i == p.active {
			p.warning = "Volume non regolabile su questa uscita."
		}
		if i != p.active {
			continue
		}
		if volume := int(int32(e.call("audio_get_volume", v))); volume >= 0 && absDiff(volume, p.sound.Volume) > 1 {
			p.warning = fmt.Sprintf("Volume effettivo %d%%", volume)
		}
		if m := int32(e.call("audio_get_mute", v)); m >= 0 && (m == 1) != mute {
			p.warning = "Il dispositivo non ha confermato il muto."
		}
	}
}
func absDiff(a, b int) int { return max(a-b, b-a) }
func (p *Player) tracks(v uintptr) error {
	if !p.film {
		return nil
	}
	e := p.engine
	if t := p.project.AudioTrack; t != nil {
		if int32(e.call("audio_set_track", v, uintptr(*t))) != 0 {
			return errors.New("Traccia audio non disponibile. Rivedi Film e stacco.")
		}
	}
	id := -1
	if p.project.Subtitle != nil {
		id = *p.project.Subtitle
	}
	if int32(e.call("video_set_spu", v, uintptr(id))) != 0 && id >= 0 {
		return errors.New("Sottotitoli non disponibili. Rivedi Film e stacco.")
	}
	return nil
}

var moveBytes = kernel32.NewProc("RtlMoveMemory")

func vlcString(ptr uintptr) string {
	if ptr == 0 {
		return ""
	}
	var data [1024]byte
	n, _, _ := kernel32.NewProc("lstrcpynA").Call(uintptr(unsafe.Pointer(&data[0])), ptr, 1024)
	if n == 0 {
		return ""
	}
	for i, b := range data {
		if b == 0 {
			return string(data[:i])
		}
	}
	return ""
}
func audioDevices() []AudioDevice {
	e, err := loadEngine()
	if err != nil {
		return nil
	}
	v := e.call("media_player_new", e.instance)
	if v == 0 {
		return nil
	}
	defer e.call("media_player_release", v)
	head := e.call("audio_output_device_enum", v)
	if head == 0 {
		return nil
	}
	defer e.call("audio_output_device_list_release", head)
	var list []AudioDevice
	for h := head; h != 0 && len(list) < 256; {
		var d struct{ Next, ID, Name uintptr }
		moveBytes.Call(uintptr(unsafe.Pointer(&d)), h, unsafe.Sizeof(d))
		list = append(list, AudioDevice{vlcString(d.ID), vlcString(d.Name)})
		h = d.Next
	}
	return list
}

// libvlc_media_track_t, ABI LibVLC 3 x64. Copy metadata before releasing the list.
func (e *Engine) languages(m uintptr) (audio, subs []Track) {
	var list uintptr
	count := e.call("media_tracks_get", m, uintptr(unsafe.Pointer(&list)))
	if list == 0 {
		return
	}
	defer e.call("media_tracks_release", list, count)
	for i := uintptr(0); i < count; i++ {
		var ptr uintptr
		moveBytes.Call(uintptr(unsafe.Pointer(&ptr)), list+i*8, 8)
		if ptr == 0 {
			continue
		}
		var t struct {
			Codec, FourCC            uint32
			ID, Kind, Profile, Level int32
			Data                     uintptr
			Bitrate                  uint32
			Lang, Description        uintptr
		}
		moveBytes.Call(uintptr(unsafe.Pointer(&t)), ptr, unsafe.Sizeof(t))
		name := vlcString(t.Lang)
		if desc := vlcString(t.Description); desc != "" {
			if name != "" {
				name += " · "
			}
			name += desc
		}
		if name == "" {
			name = "Lingua non indicata"
		}
		track := Track{int(t.ID), fmt.Sprintf("%s · #%d", name, t.ID)}
		if t.Kind == 0 {
			audio = append(audio, track)
		} else if t.Kind == 2 {
			subs = append(subs, track)
		}
	}
	return
}
