package main

import (
	"context"
	"errors"
	"fmt"
	_ "golang.org/x/image/bmp"
	"image"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

type Result struct {
	Label, File, Severity, Reason, Remedy string
	Network                               bool
	Millis                                int
}
type Report struct {
	Length           int `json:"length"`
	Millis           int
	Audio, Subtitles []Track
	Items            []Result
	Display          Display
	Error            string `json:"error,omitempty"`
	Film             FileStamp
	filmPath         string
}

func (r *Report) add(i Result) {
	r.Items = append(r.Items, i)
	if i.Severity == "error" && r.Error == "" {
		r.Error = i.Label + " · " + i.Reason + " " + i.Remedy
	}
}

type Source struct{ Label, Key, Kind string }

func (p Project) sources() []Source {
	files := []Source{{"Film", p.Film, "video"}}
	for i, s := range p.LeadIn {
		if s.once() {
			files = append(files, Source{"Attesa", "studio/Ripresa.jpg", "image"})
		}
		files = append(files, Source{fmt.Sprintf("Prima del film %d", i+1), s.File, s.Kind})
	}
	if p.BreakMode != "none" {
		if p.Sequence != nil {
			for i, s := range p.Sequence {
				files = append(files, Source{fmt.Sprintf("Intervallo %d", i+1), s.File, s.Kind})
				if i < len(p.Sequence)-1 && s.once() {
					files = append(files, Source{"Attesa", "studio/Ripresa.jpg", "image"})
				}
			}
			if p.finalCountdown() {
				files = append(files, Source{"Attesa", "studio/Ripresa.jpg", "image"})
			}
		} else {
			files = append(files, Source{"Apertura", p.Opening, "image"}, Source{"Ripresa", p.Closing, "image"})
			if p.Loop != "" {
				files = append(files, Source{"Video", p.Loop, "video"})
			}
		}
	}
	if p.outroOnly {
		files = nil
	}
	for i, s := range p.LeadOut {
		files = append(files, Source{fmt.Sprintf("Dopo il film %d", i+1), s.File, s.Kind})
		if s.once() {
			files = append(files, Source{"Attesa", "studio/Ripresa.jpg", "image"})
		}
	}
	return files
}
func networkFile(path string) bool {
	vol := filepath.VolumeName(path)
	if strings.HasPrefix(vol, "\\\\") {
		return true
	}
	t, _, _ := kernel32.NewProc("GetDriveTypeW").Call(uintptr(unsafe.Pointer(syscall.StringToUTF16Ptr(vol + "\\"))))
	return t == 4
}
func decodeImage(file string) error {
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 64000000 {
		return errors.New("Immagine illeggibile o superiore a 64 megapixel.")
	}
	_, _ = f.Seek(0, 0)
	if _, _, err = image.Decode(f); err != nil {
		return errors.New("Immagine incompleta.")
	}
	return nil
}

var probeSlot = make(chan struct{}, 1)
var frameCount atomic.Uint64
var frame [reelWidth*reelHeight*4 + 32]byte
var lockFrame = syscall.NewCallback(func(opaque, planes uintptr) uintptr {
	addr := (uintptr(unsafe.Pointer(&frame[0])) + 31) &^ 31
	moveBytes.Call(planes, uintptr(unsafe.Pointer(&addr)), 8)
	return 0
})
var displayFrame = syscall.NewCallback(func(opaque, id uintptr) uintptr { frameCount.Add(1); return 0 })

// A private, silent video surface. Never attach a probe to the audience window.
func sample(ctx context.Context, file string, ms int, seekable bool) error {
	return decodeProbe(ctx, file, ms, seekable, nil, 0)
}

// All callers hold probeSlot. Copy the native RV32 frame only after the
// decoder has stopped, before a different probe can reuse the buffer.
func decodeProbe(ctx context.Context, file string, ms int, seekable bool, sheet *image.RGBA, index int) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	e, err := loadEngine()
	if err != nil {
		return err
	}
	m := e.media(file)
	if m == 0 {
		return errors.New("File illeggibile.")
	}
	defer e.call("media_release", m)
	e.option(m, ":no-audio")
	e.option(m, ":no-spu")
	e.option(m, ":avcodec-hw=none")
	e.option(m, ":no-sub-autodetect-file")
	if ms > 0 {
		e.option(m, fmt.Sprintf(":start-time=%.3f", float64(ms)/1000))
	}
	v := e.call("media_player_new_from_media", m)
	if v == 0 {
		return errors.New("Decodificatore non disponibile.")
	}
	defer e.call("media_player_release", v)
	e.call("video_set_callbacks", v, lockFrame, 0, displayFrame, 0)
	format := [5]byte{'R', 'V', '3', '2', 0}
	width, height := uintptr(64), uintptr(64)
	if sheet != nil {
		width, height = reelWidth, reelHeight
	}
	e.call("video_set_format", v, uintptr(unsafe.Pointer(&format)), width, height, width*4)
	n := frameCount.Load()
	if int32(e.call("media_player_play", v)) != 0 {
		return errors.New("Avvio della verifica non riuscito.")
	}
	defer func() {
		e.call("media_player_stop", v)
		if sheet == nil || frameCount.Load() == n {
			return
		}
		offset := (32 - uintptr(unsafe.Pointer(&frame[0]))%32) % 32
		src := frame[offset:]
		for y := 0; y < reelHeight; y++ {
			dst := sheet.Pix[sheet.PixOffset(index*reelWidth, y):]
			for x := 0; x < reelWidth*4; x += 4 {
				dst[x], dst[x+1], dst[x+2], dst[x+3] = src[x+2], src[x+1], src[x], 255
			}
			src = src[reelWidth*4:]
		}
	}()
	until := time.Now().Add(4 * time.Second)
	for time.Now().Before(until) && ctx.Err() == nil {
		state := e.call("media_player_get_state", v)
		if frameCount.Load() > n && (!seekable || e.call("media_player_is_seekable", v) != 0) {
			return nil
		}
		if state >= 5 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	return fmt.Errorf("Nessun fotogramma utilizzabile a %.3f s.", float64(ms)/1000)
}
func hasTrack(list []Track, id *int) bool {
	return id == nil || slices.ContainsFunc(list, func(t Track) bool { return t.ID == *id })
}

// Only the inspection copy is shortened. The player keeps the complete snapshot
// so that indices, the saved revision and the displayed running order stay stable.
func recoveryPlan(p Project, s *PlaybackSession, cmd Command) (Project, int) {
	if s == nil || cmd.Command == "restart" {
		return p, 0
	}
	if cmd.Command == "point" && cmd.TargetMS != nil {
		p.LeadIn = nil
		ms := *cmd.TargetMS
		if s.Taken || s.State.Phase == "second" || p.programmed() && ms >= p.cutMS() && cmd.Cross != "break" {
			p.BreakMode = "none"
		} else if p.programmed() && ms >= p.cutMS() {
			// A forced interval resumes at the newly requested point.
			p.BreakMode = "manual"
		}
		return p, ms
	}
	i := s.State.SegmentIndex
	if s.State.Phase == "lead" {
		p.LeadIn = p.LeadIn[i:]
		if s.State.Still {
			p.LeadIn = append([]Segment{{Kind: "image", File: "studio/Ripresa.jpg", Seconds: 1}}, p.LeadIn[1:]...)
		}
		return p, 0
	}
	p.LeadIn = nil
	switch s.State.Phase {
	case "outro":
		p.BreakMode = "none"
		p.outroOnly = true
		p.LeadOut = p.LeadOut[i:]
		if s.State.Still {
			p.LeadOut = append([]Segment{{Kind: "image", File: "studio/Ripresa.jpg", Seconds: 1}}, p.LeadOut[1:]...)
		}
		return p, 0
	case "first":
		return p, s.PositionMS
	case "second":
		p.BreakMode = "none"
		return p, s.PositionMS
	}
	// The break has already started. Inspect the actual return point, not
	// the original cut or a now superseded, planned return point.
	p.BreakMode = "manual"
	switch s.State.Phase {
	case "segment", "holding":
		if s.State.Still || s.State.Phase == "holding" && p.finalCountdown() {
			p.Sequence = append([]Segment{{Kind: "image", File: "studio/Ripresa.jpg", Seconds: 1}}, p.Sequence[i+1:]...)
		} else {
			p.Sequence = p.Sequence[i:]
		}
	case "closing", "loop":
		// In the original format an empty loop repeats the opening still.
		p.Sequence = []Segment{{Kind: "image", File: p.Closing, Seconds: max(1, p.ResumeSeconds)}}
		if s.State.Phase == "loop" {
			current := Segment{Kind: "video", File: p.Loop, Seconds: p.LoopSeconds}
			if p.Loop == "" {
				current.Kind, current.File = "image", p.Opening
			}
			p.Sequence = append([]Segment{current}, p.Sequence...)
		}
	}
	return p, s.ResumeMS
}

const inspectionTimeout = 35 * time.Second

func (c mediaCatalog) inspect(ctx context.Context, p Project, screen string, out SoundSettings, live bool) Report {
	return c.inspectAt(ctx, p, screen, out, live, 0)
}

func (c mediaCatalog) inspectAt(ctx context.Context, p Project, screen string, out SoundSettings, live bool, startMS int) (r Report) {
	timeout := inspectionTimeout
	if live {
		timeout = 15 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	// Windows can block a filesystem call while a NAS is offline. The single
	// probe slot stays occupied until that call returns, even on cancellation.
	done := make(chan Report, 1)
	select {
	case probeSlot <- struct{}{}:
		go func() {
			defer func() { <-probeSlot }()
			done <- c.inspectFiles(ctx, p, screen, out, live, startMS)
		}()
	case <-ctx.Done():
		r.Error = "Verifica occupata. Riprova."
		return
	}
	select {
	case report := <-done:
		return report
	case <-ctx.Done():
		return Report{Error: "Verifica scaduta. Controlla la rete e riprova."}
	}
}
func (c mediaCatalog) inspectFiles(ctx context.Context, p Project, screen string, out SoundSettings, live bool, startMS int) (r Report) {
	d, err := chooseDisplay(screen)
	if err != nil {
		r.add(Result{Label: "Schermo", Severity: "error", Reason: err.Error(), Remedy: "Apri Postazione."})
	} else {
		r.Display = d
		r.add(Result{Label: d.Name, Severity: "ok", Reason: fmt.Sprintf("%d × %d", d.Width, d.Height)})
	}
	outputName := "Predefinita di Windows"
	if out.Device != "" {
		devices := audioDevices()
		n := slices.IndexFunc(devices, func(d AudioDevice) bool { return d.ID == out.Device })
		if n < 0 {
			r.add(Result{Label: "Audio", Severity: "error", Reason: "Uscita audio scollegata.", Remedy: "Scegli un’altra uscita in Postazione."})
			outputName = ""
		} else {
			outputName = devices[n].Name
		}
	}
	if outputName != "" {
		r.add(Result{Label: "Uscita audio", Severity: "ok", Reason: fmt.Sprintf("%s · %d%%", outputName, out.Volume)})
	}
	cache := map[string]Result{}
	for idx, f := range p.sources() {
		if ctx.Err() != nil {
			r.Error = "Tempo di verifica scaduto. Controlla la rete e riprova."
			return
		}
		if prev, ok := cache[f.Key]; ok && idx != 0 {
			prev.Label = f.Label
			r.add(prev)
			continue
		}
		i := Result{Label: f.Label, File: f.Key, Severity: "ok", Reason: "Pronto"}
		path, e := c.resolve(f.Key)
		if e == nil && (stamp(path).Size == 0 || mediaKind(path) != f.Kind) {
			e = errors.New("Formato o file non valido.")
		}
		if e == nil {
			i.Network = networkFile(path)
			if i.Network {
				i.Severity = "warning"
				i.Reason = "Dipende dalla rete."
				i.Remedy = "Copia in sala."
			}
			if f.Kind == "image" {
				e = decodeImage(path)
			} else {
				film := idx == 0 && !p.outroOnly
				if film {
					i.Millis, r.Audio, r.Subtitles, e = mediaInfo(path, true)
				} else {
					i.Millis, e = durationMS(path)
				}
				points := []int{0}
				if film && e == nil {
					points[0] = startMS
					r.Film = stamp(path)
					r.filmPath = path
					r.Millis = i.Millis
					r.Length = (i.Millis + 999) / 1000
					if len(r.Audio) > 0 && !i.Network {
						tracks := fmt.Sprintf("%d tracce audio", len(r.Audio))
						if len(r.Audio) == 1 {
							tracks = "1 traccia audio"
						}
						subtitles := fmt.Sprintf("%d tracce di sottotitoli", len(r.Subtitles))
						switch len(r.Subtitles) {
						case 0:
							subtitles = "Nessun sottotitolo"
						case 1:
							subtitles = "1 traccia di sottotitoli"
						}
						i.Reason = tracks + " · " + subtitles
					}
					if len(r.Audio) == 0 {
						i.Severity = "warning"
						i.Reason = "Nessuna traccia audio rilevata."
					}
					if !hasTrack(r.Audio, p.AudioTrack) || !hasTrack(r.Subtitles, p.Subtitle) {
						e = errors.New("Traccia non disponibile. Rivedi lingua e sottotitoli.")
					}
					if p.programmed() {
						points = append(points, p.cutMS())
						if p.resume() != p.cutMS() {
							points = append(points, p.resume())
						}
					}
				}
				for _, point := range points {
					if e != nil {
						break
					}
					if point < 0 || point >= i.Millis {
						e = errors.New("Lo stacco e la ripresa devono precedere la fine del film.")
						break
					}
					if live && point != 0 {
						continue
					}
					e = sample(ctx, path, point, film)
				}
			}
		}
		if e != nil {
			i.Severity = "error"
			i.Reason = e.Error()
			i.Remedy = "Sostituisci o ricollega il contenuto."
		}
		cache[f.Key] = i
		r.add(i)
	}
	// Cover is a UI preference. The preview endpoint supplies the built-in
	// image when unavailable, including for projects on disconnected media.
	if err := c.validate(p); err != nil {
		r.add(Result{Label: "Proiezione", Severity: "error", Reason: err.Error(), Remedy: "Controlla i dati inseriti."})
	}
	if live {
		r.add(Result{Label: "Diretta in corso", Severity: "warning", Reason: "Verifica ridotta al primo fotogramma. Controllo completo all’avvio."})
	}
	return
}
