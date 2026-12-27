package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Peer struct {
	Name, Key, Role string
	Icon            string `json:",omitempty"` // optional portrait in this coordinator's directory
}
type Link struct{ Address, Secret, Pin, Role, PairID string }
type Registry struct {
	Visible    bool
	Committing *pairCommit `json:",omitempty"`
	Port       int
	Peers      map[string]Peer
	Link       Link
}
type Coordinator struct {
	sync.Mutex
	discovery
	cfg                                Registry
	path                               string
	invite, role, fingerprint, problem string
	expires                            time.Time
	views                              map[string]RoomView
	requests                           map[string]*delivery
	listeners                          map[string]chan struct{}
	liveSignals                        map[string]stateSignal
	reels                              map[string][]byte
	wake                               chan struct{}
}
type RoomView struct {
	Data            Snapshot
	Last            int64
	Online, Control bool
}
type delivery struct {
	command   Command
	sent      bool
	delivered chan struct{}
	result    chan Pulse
}
type Pulse struct {
	Reel             []byte `json:",omitempty"`
	Data             Snapshot
	CommandID, Error string
}

func (h *Coordinator) notify() {
	select {
	case h.wake <- struct{}{}:
	default:
	}
}
func (h *Coordinator) save() error {
	b, e := json.Marshal(h.cfg)
	if e != nil {
		return e
	}
	return writeAtomic(h.path, b)
}
func (app *App) startCoordinator(dir string) {
	h := &Coordinator{path: filepath.Join(dir, "sale.json"), views: map[string]RoomView{}, requests: map[string]*delivery{}, wake: make(chan struct{}, 1)}
	app.hub = h
	h.Lock()
	defer h.Unlock()
	h.found = make(map[string]candidate)
	h.refresh = make(chan struct{}, 1)
	if b, e := os.ReadFile(h.path); e == nil {
		if json.Unmarshal(b, &h.cfg) != nil {
			h.problem = "Registro sale illeggibile."
			return
		}
	}
	if h.cfg.Peers == nil {
		h.cfg.Peers = map[string]Peer{}
	}
	if h.cfg.Port != 0 || h.cfg.Visible {
		if e := app.listenRooms(); e != nil {
			h.problem = e.Error()
		}
	}
	go app.discoverRooms()
	if h.cfg.Committing != nil && h.fingerprint != "" {
		p := &pairSession{pairCommit: *h.cfg.Committing, checking: true, committing: true}
		h.pair = p
		go app.followOffer(p)
	}
	go app.pushRooms()
}
func roomCertificate(path string) (tls.Certificate, error) {
	type bundle struct{ Key, Cert []byte }
	var pair bundle
	if b, e := os.ReadFile(path); e == nil {
		if e = json.Unmarshal(b, &pair); e != nil {
			return tls.Certificate{}, e
		}
	} else if os.IsNotExist(e) {
		key, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if e != nil {
			return tls.Certificate{}, e
		}
		tmpl := &x509.Certificate{SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: "Intervallo"}, NotBefore: time.Now().Add(-24 * time.Hour), NotAfter: time.Now().AddDate(5, 0, 0), DNSNames: []string{"intervallo.local"}, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
		tmpl.IPAddresses = []net.IP{net.IPv4(127, 0, 0, 1)}
		for _, a := range addresses(1) {
			tmpl.IPAddresses = append(tmpl.IPAddresses, net.ParseIP(strings.TrimSuffix(strings.TrimPrefix(a, "http://"), ":1")))
		}
		pair.Cert, e = x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
		if e != nil {
			return tls.Certificate{}, e
		}
		pair.Key, e = x509.MarshalECPrivateKey(key)
		if e != nil {
			return tls.Certificate{}, e
		}
		b, _ := json.Marshal(pair)
		if e = writeAtomic(path, b); e != nil {
			return tls.Certificate{}, e
		}
	} else {
		return tls.Certificate{}, e
	}
	key, e := x509.ParseECPrivateKey(pair.Key)
	return tls.Certificate{Certificate: [][]byte{pair.Cert}, PrivateKey: key}, e
}
func (app *App) listenRooms() error {
	h := app.hub
	if h.fingerprint != "" {
		return nil
	}
	cert, e := roomCertificate(h.path + ".tls")
	if e != nil {
		return e
	}
	port := h.cfg.Port
	if port == 0 {
		port = 18766
	}
	ln, e := net.Listen("tcp4", fmt.Sprintf(":%d", port))
	for e != nil && h.cfg.Port == 0 && port < 18785 {
		port++
		ln, e = net.Listen("tcp4", fmt.Sprintf(":%d", port))
	}
	if e != nil {
		return errors.New("Porta del coordinatore occupata.")
	}
	h.cfg.Port = port
	h.fingerprint = fmt.Sprintf("%x", sha256.Sum256(cert.Certificate[0]))
	server := &http.Server{ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 65 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/room-wait" {
			h.waitRoom(w, r)
			return
		}
		if r.URL.Path == "/room-pair" {
			app.receiveOffer(w, r)
			return
		}
		if r.URL.Path == "/pulse" || r.URL.Path == "/join" {
			app.receiveRoom(w, r)
			return
		}
		app.serve(w, r)
	})}
	h.certificate = cert
	go server.Serve(tls.NewListener(ln, roomTLS(cert)))
	go func() { <-app.quit; _ = server.Close() }()
	return h.save()
}
func equal(a, b string) bool { return a != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }
func (app *App) receiveRoom(w http.ResponseWriter, r *http.Request) {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(host)
	if r.Method != "POST" || !ip.IsPrivate() && !ip.IsLoopback() {
		w.WriteHeader(403)
		return
	}
	var p Pulse
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&p) != nil || len(p.Data.RoomID) != 32 {
		w.WriteHeader(400)
		return
	}
	id := p.Data.RoomID
	key := r.Header.Get("Authorization")
	h := app.hub
	app.Lock()
	self := app.config.RoomID
	app.Unlock()
	h.Lock()
	defer h.Unlock()
	peer, ok := h.cfg.Peers[id]
	if r.URL.Path == "/join" {
		if id == self || ok || h.pair != nil || !equal(h.invite, key) || time.Now().After(h.expires) {
			w.WriteHeader(403)
			return
		}
		h.invite = ""
		peer = Peer{Name: p.Data.Appearance.Room, Key: token(32), Role: h.role}
		h.cfg.Peers[id] = peer
		if h.save() != nil {
			delete(h.cfg.Peers, id)
			w.WriteHeader(500)
			return
		}
		answer(w, peer)
		return
	}
	if !ok && h.cfg.Committing != nil && h.cfg.Committing.Other.ID == id && equal(h.cfg.Committing.Key, key) {
		pending := h.cfg.Committing
		peer = Peer{Name: pending.Other.Name, Role: pending.Role, Key: pending.Key}
		h.cfg.Peers[id] = peer
		h.cfg.Committing = nil
		if h.save() != nil {
			h.cfg.Committing = pending
			delete(h.cfg.Peers, id)
			w.WriteHeader(500)
			return
		}
		h.endPair("linked")
		ok = true
	}
	if !ok || !equal(peer.Key, key) {
		w.WriteHeader(403)
		return
	}
	now := time.Now().UnixMilli()
	previous := h.views[id]
	if previous.Data.SessionID != p.Data.SessionID || !p.Data.Reel {
		delete(h.reels, id)
	}
	if p.Data.Reel && p.Data.SessionID != "" && validReel(p.Reel) {
		if h.reels == nil {
			h.reels = make(map[string][]byte)
		}
		h.reels[id] = p.Reel
	}
	p.Data.Reel = len(h.reels[id]) > 0
	h.views[id] = RoomView{p.Data, now, true, peer.Role == "control"}
	if previous.Data.Version != p.Data.Version || previous.Data.SessionID != p.Data.SessionID || previous.Data.Finishing != p.Data.Finishing {
		h.signalObservers(id)
	}
	d := h.requests[id]
	if d != nil && !d.sent && now-previous.Last >= 3500 {
		d.sent = true
		select {
		case d.result <- Pulse{Data: p.Data, Error: "Collegamento interrotto. Verifica lo stato."}:
		default:
		}
		d = nil
	}
	if d != nil && peer.Role == "control" {
		if p.CommandID == d.command.CommandID {
			select {
			case d.result <- p:
			default:
			}
		} else if !d.sent && d.command.Expires > now && now-previous.Last < 3500 {
			d.sent = true
			close(d.delivered)
			answer(w, d.command)
			return
		}
	}
	answer(w, Command{})
}
func roomClient(l Link) *http.Client {
	// Invitation pins the exact self-signed certificate. Verify validity and server usage too.
	cfg := &tls.Config{MinVersion: tls.VersionTLS13, InsecureSkipVerify: true, VerifyConnection: func(s tls.ConnectionState) error {
		if len(s.PeerCertificates) == 0 || !equal(l.Pin, fmt.Sprintf("%x", sha256.Sum256(s.PeerCertificates[0].Raw))) {
			return errors.New("Identità del coordinatore non verificata.")
		}
		pool := x509.NewCertPool()
		pool.AddCert(s.PeerCertificates[0])
		_, e := s.PeerCertificates[0].Verify(x509.VerifyOptions{Roots: pool, DNSName: "intervallo.local"})
		return e
	}}
	return &http.Client{Timeout: 2500 * time.Millisecond, Transport: &http.Transport{TLSClientConfig: cfg, IdleConnTimeout: 5 * time.Second}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}
func transmit(client *http.Client, l Link, path string, p Pulse, out any) error {
	b, _ := json.Marshal(p)
	r, e := http.NewRequest("POST", "https://"+l.Address+path, bytes.NewReader(b))
	if e != nil {
		return e
	}
	r.Header.Set("Authorization", l.Secret)
	res, e := client.Do(r)
	if e != nil {
		return errors.New("Coordinatore non raggiungibile. Verifica rete, indirizzo e certificato.")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New("Associazione scaduta, revocata o già presente.")
	}
	return json.NewDecoder(io.LimitReader(res.Body, 32768)).Decode(out)
}
func (app *App) localView() Snapshot { app.Lock(); defer app.Unlock(); return app.snapshot() }
func (app *App) pushRooms() {
	h := app.hub
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var client *http.Client
	var last Link
	var reelSent string
	var cancelListener context.CancelFunc
	stopListener := func() {
		if cancelListener != nil {
			cancelListener()
			cancelListener = nil
		}
		if client != nil {
			client.CloseIdleConnections()
		}
	}
	defer stopListener()
	var p Pulse
	type completion struct {
		link Link
		id   string
		err  error
	}
	completed := make(chan completion, 1)
	var processing bool
	for {
		select {
		case <-app.quit:
			return
		case <-tick.C:
		case <-h.wake:
		case result := <-completed:
			processing = false
			if result.link == last {
				p.CommandID = result.id
				if result.err != nil {
					p.Error = result.err.Error()
				}
			}
		}
		h.Lock()
		link := h.cfg.Link
		h.Unlock()
		if link != last {
			stopListener()
			last = link
			reelSent = ""
			p = Pulse{}
			if link.Address != "" {
				client = roomClient(link)
			}
		}
		if link.Address == "" {
			continue
		}
		app.Lock()
		p.Data = app.snapshot()
		p.Reel = nil
		if p.Data.Reel && reelSent != p.Data.SessionID {
			p.Reel = app.liveReel
		}
		app.Unlock()
		var c Command
		err := transmit(client, link, "/pulse", p, &c)
		if err != nil {
			reelSent = ""
		} else if len(p.Reel) > 0 {
			reelSent = p.Data.SessionID
		}
		h.Lock()
		same := link == h.cfg.Link
		if same {
			h.problem = ""
			if err != nil {
				h.problem = err.Error()
			} else if h.pair != nil && h.pair.incoming && link.PairID == h.pair.ID {
				h.endPair("linked")
			}
		}
		h.Unlock()
		// If a reply was lost, acknowledge the same CommandID again on the
		// next pulse. The room must never execute it a second time.
		if err == nil || !same {
			p = Pulse{}
		}
		if err == nil && same && link.Role == "control" && cancelListener == nil {
			cancelListener = app.startCommandListener(link)
		}
		if err != nil || !same || c.CommandID == "" || link.Role != "control" {
			continue
		}
		if processing || !validRemote(c, app.localView().RoomID) {
			p.CommandID = c.CommandID
			p.Error = "Comando remoto non applicabile."
			h.notify()
			continue
		}
		processing = true
		go func(l Link, cmd Command) {
			_, e := app.execute(context.Background(), cmd)
			completed <- completion{l, cmd.CommandID, e}
		}(link, c)
	}
}
func validRemote(c Command, id string) bool {
	return c.RoomID == id && c.CommandID != "" && c.Version > 0 && c.Expires > 0 && c.Expires <= time.Now().Add(20*time.Second).UnixMilli() && c.Revision != "" && c.Phase != "" && (c.SessionID != "" || c.ProjectID != "" || c.RecoveryID != "") && c.Relink == ""
}
func (h *Coordinator) forward(ctx context.Context, c Command) (Snapshot, error) {
	h.Lock()
	id := c.RoomID
	v := h.views[id]
	if ctx.Err() != nil || h.cfg.Peers[id].Role != "control" || time.Now().UnixMilli()-v.Last > 3500 || h.requests[id] != nil || c.Expires <= time.Now().UnixMilli() {
		h.Unlock()
		return Snapshot{}, errors.New("Sala non disponibile o comando in corso.")
	}
	d := &delivery{command: c, delivered: make(chan struct{}), result: make(chan Pulse, 1)}
	h.requests[id] = d
	h.signalRoom(id)
	h.Unlock()
	defer func() { h.Lock(); delete(h.requests, id); h.Unlock() }()
	timer := time.NewTimer(time.Until(time.UnixMilli(c.Expires)))
	defer timer.Stop()
	switch c.Command {
	case "start", "test", "full", "recover", "restart", "point":
		// Once handed off, the projection PC still checks the original
		// expiry at admission. Only the wait for its response gets longer.
		select {
		case <-d.delivered:
			timer.Reset(inspectionTimeout + 7*time.Second)
		case p := <-d.result:
			return p.outcome()
		case <-ctx.Done():
			return Snapshot{}, errors.New("Esito da verificare. Rileggi lo stato della sala.")
		case <-timer.C:
			return Snapshot{}, errors.New("Comando scaduto prima della consegna. Verifica la sala.")
		}
	}
	select {
	case p := <-d.result:
		return p.outcome()
	case <-ctx.Done():
	case <-timer.C:
	}
	return Snapshot{}, errors.New("Esito da verificare. Rileggi lo stato della sala.")
}
func (p Pulse) outcome() (Snapshot, error) {
	if p.Error != "" {
		return p.Data, errors.New(p.Error)
	}
	return p.Data, nil
}
func (app *App) roomAPI(w http.ResponseWriter, r *http.Request, local bool) {
	h := app.hub
	if h == nil || !local && r.TLS == nil {
		reject(w, 403, errors.New("Apri l’indirizzo HTTPS del coordinatore."))
		return
	}
	if r.URL.Path == "/api/rooms/discovery" || r.URL.Path == "/api/rooms/incoming" {
		if !local {
			reject(w, 403, errors.New("Usa la regia del PC di sala."))
			return
		}
		app.discoveryAPI(w, r)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/api/rooms" {
		app.watchLive(r, true)
		s := app.localView()
		h.Lock()
		list := []RoomView{{s, time.Now().UnixMilli(), true, true}}
		overrides := make(map[string]bool)
		for id, peer := range h.cfg.Peers {
			v := h.views[id]
			v.Control = peer.Role == "control"
			v.Online = time.Now().UnixMilli()-v.Last < 3500
			v.Data.RoomID = id
			if v.Data.Appearance.Room == "" {
				v.Data.Appearance.Room = peer.Name
			}
			if roomIconIndex(peer.Icon) >= 0 {
				v.Data.Appearance.RoomIcon = peer.Icon
				overrides[id] = true
			}
			list = append(list, v)
		}
		out := map[string]any{"rooms": list, "self": s.RoomID, "manage": local}
		if local {
			out["customIcons"] = overrides
			out["link"] = h.cfg.Link.Address
			out["port"] = h.cfg.Port
			out["problem"] = h.problem
			out["pin"] = h.fingerprint
		}
		h.Unlock()
		answer(w, out)
		return
	}
	path := strings.Split(r.URL.Path, "/")
	if r.Method == "POST" && len(path) == 5 && path[4] == "control" {
		var c Command
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&c) != nil || !validRemote(c, path[3]) {
			reject(w, 400, errors.New("Verifica sala e versione."))
			return
		}
		c.Operator = r.RemoteAddr
		var result Snapshot
		var err error
		app.Lock()
		self := app.config.RoomID
		app.Unlock()
		if c.RoomID == self {
			result, err = app.execute(r.Context(), c)
		} else {
			result, err = h.forward(r.Context(), c)
		}
		if err != nil {
			commandFailure(w, c, result, err)
		} else {
			answer(w, result)
		}
		return
	}
	var input struct{ Action, Address, Role, Code, ID, Icon string }
	if !local || r.Method != "POST" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&input) != nil {
		reject(w, 403, errors.New("Gestione disponibile sul PC di sala."))
		return
	}
	s := app.localView()
	if input.Action == "icon" && input.ID == s.RoomID {
		if roomIconIndex(input.Icon) < 0 {
			reject(w, 400, errors.New("Scegli un’immagine della sala."))
			return
		}
		app.Lock()
		defer app.Unlock()
		next := app.config
		next.Appearance.RoomIcon = input.Icon
		if err := app.save(next); err != nil {
			reject(w, 500, err)
			return
		}
		answer(w, next.Appearance)
		return
	}
	h.Lock()
	defer h.Unlock()
	switch input.Action {
	case "icon":
		peer, ok := h.cfg.Peers[input.ID]
		if !ok || input.Icon != "" && roomIconIndex(input.Icon) < 0 {
			reject(w, 400, errors.New("Controlla la sala e l’immagine scelta."))
			return
		}
		next := peer
		next.Icon = input.Icon
		h.cfg.Peers[input.ID] = next
		if err := h.save(); err != nil {
			h.cfg.Peers[input.ID] = peer
			reject(w, 500, err)
			return
		}
		answer(w, true)
		return
	case "invite":
		if h.pair != nil {
			reject(w, 409, errPairBusy)
			return
		}
		if e := app.listenRooms(); e != nil {
			reject(w, 400, e)
			return
		}
		h.role = "view"
		if input.Role == "control" {
			h.role = "control"
		}
		h.invite = token(16)
		h.expires = time.Now().Add(5 * time.Minute)
		answer(w, map[string]any{"code": h.invite + "." + h.fingerprint, "port": h.cfg.Port})
		return
	case "join":
		if h.pair != nil {
			reject(w, 409, errPairBusy)
			return
		}
		parts := strings.Split(strings.TrimSpace(input.Code), ".")
		host, port, e := net.SplitHostPort(strings.TrimSpace(input.Address))
		ip := net.ParseIP(host)
		if h.cfg.Link.Address != "" || e != nil || !ip.IsPrivate() && !ip.IsLoopback() || !roomPort(port) || len(parts) != 2 || len(parts[0]) != 32 || len(parts[1]) != 64 {
			reject(w, 400, errors.New("Controlla indirizzo, codice e associazione precedente."))
			return
		}
		l := Link{Address: net.JoinHostPort(host, port), Pin: parts[1], Secret: parts[0]}
		var peer Peer
		if e := transmit(roomClient(l), l, "/join", Pulse{Data: s}, &peer); e != nil {
			reject(w, 400, e)
			return
		}
		l.Secret = peer.Key
		l.Role = peer.Role
		h.cfg.Link = l
		h.notify()
	case "unlink":
		h.notify()
		h.result = nil
		if h.pair != nil && h.pair.incoming {
			h.endPair("cancelled")
		}
		h.cfg.Link = Link{}
		h.problem = ""
	case "revoke":
		h.signalRoom(input.ID)
		h.signalObservers(input.ID)
		delete(h.reels, input.ID)
		if d := h.requests[input.ID]; d != nil {
			d.sent = true
			select {
			case d.result <- Pulse{Error: "Associazione revocata. Controlla la sala prima di continuare."}:
			default:
			}
		}
		h.result = nil
		delete(h.cfg.Peers, input.ID)
		delete(h.views, input.ID)
	default:
		reject(w, 400, errors.New("Azione non disponibile."))
		return
	}
	if err := h.save(); err != nil {
		reject(w, 500, err)
		return
	}
	h.changed()
	answer(w, true)
}
