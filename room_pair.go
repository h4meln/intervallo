package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"time"
)

// Pairing uses a dedicated mutual TLS 1.3 handshake, leaving browser and
// existing phone connections free of client certificate prompts.
const pairServer = "pair.intervallo.local"
const pairLifetime = 5 * time.Minute

var errPairBusy = errors.New("C’è già una richiesta in corso. Concludila prima di continuare.")

func roomPort(s string) bool { v, e := strconv.Atoi(s); return e == nil && v >= 18766 && v <= 18785 }
func roomTLS(cert tls.Certificate) *tls.Config {
	normal := &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13}
	pair := normal.Clone()
	pair.ClientAuth = tls.RequireAnyClientCert
	pair.SessionTicketsDisabled = true
	pair.VerifyConnection = func(s tls.ConnectionState) error {
		if len(s.PeerCertificates) != 1 {
			return errors.New("Certificato della regia mancante.")
		}
		leaf := s.PeerCertificates[0]
		pool := x509.NewCertPool()
		pool.AddCert(leaf)
		_, err := leaf.Verify(x509.VerifyOptions{Roots: pool, DNSName: "intervallo.local"})
		return err
	}
	normal.GetConfigForClient = func(c *tls.ClientHelloInfo) (*tls.Config, error) {
		if c.ServerName == pairServer {
			return pair, nil
		}
		return nil, nil
	}
	return normal
}

type pairOffer struct {
	ID, Role string
	From, To roomIdentity
}
type pairMessage struct {
	Action, ID, Opening string
	Offer               *pairOffer
}
type pairAnswer struct{ State, Challenge string }
type pairCommit struct {
	ID, Role, Address, Key, Opening string
	Other                           roomIdentity
	Until                           time.Time
}
type pairSession struct {
	pairCommit
	offer                                                pairOffer
	incoming, approved, checking, committing, cancelling bool
	digits                                               string
	lastContact                                          time.Time
}
type pairDecision struct {
	pin, state string
	until      time.Time
}
type pairResult struct {
	ID, Name, State string
	when            time.Time
}
type requestView struct {
	ID, Name, Icon, Role, Digits, State string
	Incoming, CanCancel, CanAbandon     bool
	Expires                             int64
}

func (h *Coordinator) requestView() *requestView {
	p := h.pair
	if p == nil || p.incoming && p.digits == "" {
		return nil
	}
	state := "waiting"
	switch {
	case p.committing || p.approved || p.checking || p.incoming && time.Since(p.lastContact) > 4*time.Second:
		state = "checking"
	case p.cancelling:
		state = "cancelling"
	case p.digits == "":
		state = "starting"
	}
	return &requestView{
		ID: p.ID, Name: p.Other.Name, Icon: p.Other.Icon, Role: p.Role,
		Digits: p.digits, State: state, Incoming: p.incoming, Expires: p.Until.UnixMilli(),
		CanCancel:  !p.incoming && !p.committing && !p.cancelling,
		CanAbandon: p.committing && !p.Until.After(time.Now()),
	}
}
func (h *Coordinator) endPair(state string) {
	p := h.pair
	if p == nil {
		return
	}
	if p.incoming {
		if h.decisions == nil {
			h.decisions = map[string]pairDecision{}
		}
		h.decisions[p.ID] = pairDecision{p.Other.Pin, state, time.Now().Add(pairLifetime)}
	}
	if !p.incoming || p.digits != "" {
		h.result = &pairResult{p.ID, p.Other.Name, state, time.Now()}
	}
	h.pair = nil
}
func (h *Coordinator) expirePair(now time.Time) {
	for id, d := range h.decisions {
		if now.After(d.until) {
			delete(h.decisions, id)
		}
	}
	if h.result != nil && now.Sub(h.result.when) > time.Minute {
		h.result = nil
	}
	p := h.pair
	if p == nil || p.committing {
		return
	}
	if !p.Until.After(now) || p.incoming && p.digits == "" && now.Sub(p.lastContact) > 12*time.Second {
		h.endPair("expired")
	}
}

// TLS exporter context (RFC 8446 §7.5) binds the grant to the session,
// certificate fingerprints, room identities, role and both fresh nonces.
// The initiator commits to a random opening before the responder's challenge.
// Only the two local consoles display the short comparison, never a password.
func pairKey(conn *tls.ConnectionState, offer pairOffer, challenge string) (string, error) {
	context, err := json.Marshal(struct {
		Offer     pairOffer
		Challenge string
	}{offer, challenge})
	if err != nil {
		return "", err
	}
	key, err := conn.ExportKeyingMaterial("EXPORTER-Intervallo-room-pair-v1", context, 32)
	return hex.EncodeToString(key), err
}
func commitment(opening string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(opening))) }
func compareDigits(key, opening string) string {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte("Intervallo-compare-v1:" + opening))
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 15
	number := binary.BigEndian.Uint32(sum[offset:]) & 0x7fffffff
	return fmt.Sprintf("%06d", number%1000000)
}
func (app *App) receiveOffer(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if r.Method != "POST" || !net.ParseIP(host).IsPrivate() || r.TLS == nil || r.TLS.ServerName != pairServer || len(r.TLS.PeerCertificates) != 1 || r.Header.Get("Origin") != "" {
		w.WriteHeader(403)
		return
	}
	var m pairMessage
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&m) != nil || !hexID(m.ID, 64) {
		w.WriteHeader(400)
		return
	}
	pin := fmt.Sprintf("%x", sha256.Sum256(r.TLS.PeerCertificates[0].Raw))
	self, look := app.roomLook()
	h := app.hub
	h.Lock()
	defer h.Unlock()
	now := time.Now()
	h.expirePair(now)
	if m.Action == "offer" {
		o := m.Offer
		if !h.cfg.Visible || h.cfg.Link.Address != "" || o == nil || !o.From.valid() || o.To != h.identity(self, look) || o.From.ID == self || o.From.Pin == h.fingerprint || pin != o.From.Pin || o.ID != m.ID || (o.Role != "control" && o.Role != "view") || h.cfg.Peers[o.From.ID].Key != "" {
			w.WriteHeader(403)
			return
		}
		if h.pair != nil || h.decisions[m.ID].state != "" || now.Sub(h.lastOffer) < time.Second {
			w.WriteHeader(409)
			return
		}
		challenge := token(32)
		key, err := pairKey(r.TLS, *o, challenge)
		if err != nil {
			w.WriteHeader(500)
			return
		}
		h.lastOffer = now
		h.pair = &pairSession{incoming: true, offer: *o, lastContact: now,
			pairCommit: pairCommit{ID: m.ID, Role: o.Role, Address: net.JoinHostPort(host, strconv.Itoa(o.From.Port)), Key: key, Other: o.From, Until: now.Add(pairLifetime)}}
		answer(w, pairAnswer{State: "challenge", Challenge: challenge})
		return
	}
	if !hexID(m.Opening, 64) || commitment(m.Opening) != m.ID {
		w.WriteHeader(403)
		return
	}
	reply := func(state string) { answer(w, pairAnswer{State: state}) }
	if l := h.cfg.Link; l.PairID == m.ID && l.Pin == pin {
		reply("linked")
		return
	}
	if d, ok := h.decisions[m.ID]; ok && d.pin == pin {
		if d.state == "linked" {
			// A past acceptance is no longer valid after a local unlink.
			reply("expired")
		} else {
			reply(d.state)
		}
		return
	}
	p := h.pair
	if p == nil || !p.incoming || p.ID != m.ID || p.Other.Pin != pin {
		reply("expired")
		return
	}
	if m.Action == "cancel" {
		h.endPair("cancelled")
		reply("cancelled")
		return
	}
	if !h.cfg.Visible || h.cfg.Link.Address != "" || h.identity(self, look) != p.offer.To {
		h.endPair("cancelled")
		reply("cancelled")
		return
	}
	p.lastContact = now
	switch m.Action {
	case "check":
		if p.digits == "" {
			p.digits = compareDigits(p.Key, m.Opening)
			h.result = nil
		}
		if p.approved {
			reply("approved")
		} else {
			reply("waiting")
		}
	case "commit":
		if !p.approved {
			w.WriteHeader(409)
			return
		}
		// The coordinator has durably saved a pending credential. Confirm by
		// sending the first authenticated pulse, including after a lost response.
		h.cfg.Link = Link{Address: p.Address, Secret: p.Key, Pin: pin, Role: p.Role, PairID: p.ID}
		if err := h.save(); err != nil {
			h.cfg.Link = Link{}
			w.WriteHeader(500)
			return
		}
		p.committing = true
		h.changed()
		h.notify()
		reply("linked")
	default:
		w.WriteHeader(400)
	}
}

func sendPair(client *http.Client, addr string, m pairMessage) (pairAnswer, *tls.ConnectionState, error) {
	var response pairAnswer
	payload, _ := json.Marshal(m)
	r, err := client.Post("https://"+addr+"/room-pair", "application/json", bytes.NewReader(payload))
	if err != nil {
		return response, nil, err
	}
	defer r.Body.Close()
	if r.StatusCode == 403 || r.StatusCode == 409 {
		return pairAnswer{State: "unavailable"}, nil, nil
	}
	if r.StatusCode != 200 {
		return response, nil, errors.New("Risposta non disponibile.")
	}
	err = json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&response)
	return response, r.TLS, err
}

func (app *App) followOffer(p *pairSession) {
	h := app.hub
	client := roomClient(Link{Pin: p.Other.Pin})
	config := client.Transport.(*http.Transport).TLSClientConfig
	config.ServerName = pairServer
	config.Certificates = []tls.Certificate{h.certificate}
	defer client.CloseIdleConnections()
	if p.Key == "" {
		reply, state, err := sendPair(client, p.Address, pairMessage{Action: "offer", ID: p.ID, Offer: &p.offer})
		h.Lock()
		if h.pair != p {
			h.Unlock()
			return
		}
		if err != nil || state == nil || reply.State != "challenge" || !hexID(reply.Challenge, 64) {
			h.endPair("unavailable")
			h.Unlock()
			return
		}
		p.Key, err = pairKey(state, p.offer, reply.Challenge)
		if err != nil {
			h.endPair("unavailable")
			h.Unlock()
			return
		}
		p.digits = compareDigits(p.Key, p.Opening)
		h.Unlock()
	}
	tick := time.NewTicker(900 * time.Millisecond)
	defer tick.Stop()
	for {
		h.Lock()
		if h.pair != p {
			h.Unlock()
			return
		}
		action := "check"
		if p.cancelling {
			action = "cancel"
		} else if p.committing {
			action = "commit"
		}
		h.Unlock()
		response, _, err := sendPair(client, p.Address, pairMessage{Action: action, ID: p.ID, Opening: p.Opening})
		h.Lock()
		if h.pair != p {
			h.Unlock()
			return
		}
		p.checking = err != nil
		if err == nil {
			switch response.State {
			case "approved":
				if !p.cancelling && !p.committing && time.Now().Before(p.Until) {
					record := p.pairCommit
					h.cfg.Committing = &record
					if h.save() != nil {
						h.cfg.Committing = nil
						p.checking = true
					} else {
						p.committing = true
					}
				}
			case "declined", "cancelled", "expired", "unavailable":
				if p.committing {
					previous := h.cfg.Committing
					h.cfg.Committing = nil
					if h.save() != nil {
						h.cfg.Committing = previous
						break
					}
				}
				h.endPair(response.State)
			}
		}
		done := h.pair != p
		h.Unlock()
		if done {
			return
		}
		select {
		case <-app.quit:
			return
		case <-tick.C:
		}
	}
}

func (app *App) discoveryAPI(w http.ResponseWriter, r *http.Request) {
	h := app.hub
	self, look := app.roomLook()
	var in struct {
		Action, ID, Role, Pin string
		Visible               bool
	}
	if r.Method != "GET" && (r.Method != "POST" || r.URL.Path != "/api/rooms/discovery" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&in) != nil) {
		reject(w, 400, errors.New("Richiesta non valida."))
		return
	}
	h.Lock()
	defer h.Unlock()
	now := time.Now()
	h.expirePair(now)
	if r.URL.Path == "/api/rooms/incoming" {
		request := h.requestView()
		if request != nil && !request.Incoming {
			request = nil
		}
		answer(w, map[string]any{"request": request})
		return
	}
	if h.cfg.Peers == nil {
		reject(w, 409, errors.New("Registro sale non disponibile."))
		return
	}
	if r.Method == "POST" {
		if err := app.pairAction(in.Action, in.ID, in.Role, in.Pin, in.Visible, h.identity(self, look)); err != nil {
			reject(w, 409, err)
			return
		}
	}
	scan := r.URL.Query().Get("scan") == "1"
	if scan {
		if !now.Before(h.scanUntil) || in.Action == "retry" {
			h.changed()
		}
		h.scanUntil = now.Add(4 * time.Second)
	}
	out := map[string]any{"visible": h.cfg.Visible, "request": h.requestView(), "result": h.result, "linked": h.cfg.Link.Address != "", "problem": h.networkProblem}
	if scan {
		out["rooms"] = h.available(self, now)
	}
	answer(w, out)
}

// h is locked. The HTTP handler has already required a loopback operator,
// a same-origin POST and the application header.
func (app *App) pairAction(action, id, role, pin string, visible bool, self roomIdentity) error {
	h := app.hub
	now := time.Now()
	p := h.pair
	stale := errors.New("La richiesta non è più attiva. Controlla le sale.")
	switch action {
	case "visibility":
		if p != nil && p.incoming {
			return errPairBusy
		}
		if visible {
			if err := app.listenRooms(); err != nil {
				return err
			}
		}
		prev := h.cfg.Visible
		h.cfg.Visible = visible
		if err := h.save(); err != nil {
			h.cfg.Visible = prev
			return err
		}
		h.changed()
	case "retry":
		clear(h.found)
		h.changed()
	case "start":
		if p != nil {
			return errPairBusy
		}
		if role != "view" && role != "control" {
			return errors.New("Scegli l’accesso da richiedere.")
		}
		c, ok := h.found[id]
		if !ok || id == self.ID || !now.Before(c.until) || c.Pin != pin || h.cfg.Peers[id].Key != "" || c.Pin == h.cfg.Link.Pin {
			return errors.New("Sala non disponibile. Scegli un’altra sala o riprova.")
		}
		if err := app.listenRooms(); err != nil {
			return err
		}
		self.Port, self.Pin = h.cfg.Port, h.fingerprint
		if !self.valid() || self.Pin == pin {
			return errors.New("Verifica l’identità della sala.")
		}
		opening := token(32)
		o := pairOffer{ID: commitment(opening), From: self, To: c.roomIdentity, Role: role}
		p = &pairSession{offer: o, pairCommit: pairCommit{ID: o.ID, Other: o.To, Address: c.address, Opening: opening, Role: role, Until: now.Add(pairLifetime)}}
		h.result = nil
		h.pair = p
		go app.followOffer(p)
	case "cancel":
		if p == nil || p.ID != id || p.incoming || p.committing || p.cancelling {
			return stale
		}
		p.cancelling = true
	case "abandon":
		if p == nil || p.ID != id || !p.committing || now.Before(p.Until) {
			return stale
		}
		if p.incoming {
			if h.cfg.Link.PairID != p.ID {
				return stale
			}
			link := h.cfg.Link
			h.cfg.Link = Link{}
			if err := h.save(); err != nil {
				h.cfg.Link = link
				return err
			}
			h.problem = ""
			h.endPair("cancelled")
			h.notify()
			h.changed()
			return nil
		}
		pending := h.cfg.Committing
		h.cfg.Committing = nil
		if err := h.save(); err != nil {
			h.cfg.Committing = pending
			return err
		}
		h.endPair("cancelled")
	case "accept", "decline":
		if p == nil || !p.incoming || p.ID != id || p.digits == "" || p.approved || p.committing {
			return stale
		}
		if action == "decline" {
			h.endPair("declined")
			return nil
		}
		if now.Sub(p.lastContact) > 4*time.Second || p.offer.To != self || h.cfg.Link.Address != "" || !h.cfg.Visible {
			return stale
		}
		p.approved = true
	default:
		return errors.New("Azione non disponibile.")
	}
	return nil
}
