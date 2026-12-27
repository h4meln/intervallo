package main

import (
	"bytes"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	dns "golang.org/x/net/dns/dnsmessage"
	"golang.org/x/net/ipv4"
)

// DNS-SD is only a directory. No credential, invitation, show or command is
// sent by multicast. A candidate is never added to Registry by the browser.
const roomService = "_intervallo._tcp.local."
const directoryTTL = 8

var group = &net.UDPAddr{IP: net.IPv4(224, 0, 0, 251), Port: 5353}

type roomIdentity struct {
	ID, Name, Icon, Pin string
	Port                int
}
type candidate struct {
	roomIdentity
	address string
	until   time.Time
}
type discovery struct {
	found          map[string]candidate
	scanUntil      time.Time
	refresh        chan struct{}
	networkProblem string
	pair           *pairSession
	result         *pairResult
	certificate    tls.Certificate
	decisions      map[string]pairDecision
	lastOffer      time.Time
}

func (app *App) roomLook() (string, Appearance) {
	app.Lock()
	defer app.Unlock()
	return app.config.RoomID, app.config.Appearance
}
func (h *Coordinator) identity(id string, a Appearance) roomIdentity {
	return roomIdentity{id, a.Room, a.RoomIcon, h.fingerprint, h.cfg.Port}
}
func hexID(s string, size int) bool {
	if len(s) != size || strings.ToLower(s) != s {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}
func (p roomIdentity) valid() bool {
	return hexID(p.ID, 32) && hexID(p.Pin, 64) && p.Port >= 18766 && p.Port <= 18785 &&
		roomIconIndex(p.Icon) >= 0 && strings.TrimSpace(p.Name) != "" && len([]rune(p.Name)) <= 60 &&
		!strings.ContainsFunc(p.Name, func(r rune) bool { return unicode.IsControl(r) || unicode.In(r, unicode.Bidi_Control) })
}
func browseQuery() []byte {
	m := dns.Message{Questions: []dns.Question{{Name: dns.MustNewName(roomService), Type: dns.TypePTR, Class: dns.ClassINET}}}
	packet, _ := m.Pack()
	return packet
}
func announcement(p roomIdentity, ip net.IP, ttl uint32) []byte {
	if !p.valid() || ip.To4() == nil {
		return nil
	}
	instance := dns.MustNewName(p.ID + "." + roomService)
	host := dns.MustNewName("iv-" + p.ID + ".local.")
	header := func(n dns.Name) dns.ResourceHeader {
		return dns.ResourceHeader{Name: n, Class: dns.ClassINET | 0x8000, TTL: ttl}
	}
	m := dns.Message{Header: dns.Header{Response: true, Authoritative: true},
		Answers: []dns.Resource{{Header: dns.ResourceHeader{Name: dns.MustNewName(roomService), Class: dns.ClassINET, TTL: ttl}, Body: &dns.PTRResource{PTR: instance}}},
		Additionals: []dns.Resource{
			{Header: header(instance), Body: &dns.SRVResource{Target: host, Port: uint16(p.Port)}},
			{Header: header(instance), Body: &dns.TXTResource{TXT: []string{"v=1", "name=" + p.Name, "icon=" + p.Icon, "pin=" + p.Pin}}},
			{Header: header(host), Body: &dns.AResource{A: [4]byte(ip.To4())}},
		}}
	packet, _ := m.Pack()
	return packet
}

// Only accept complete Intervallo records from the actual source on this
// interface. Never dial an address or hostname supplied in a TXT record.
func parseRoom(m dns.Message, source net.IP) (candidate, bool) {
	var c candidate
	if !m.Response || !m.Authoritative || m.Truncated || m.RCode != dns.RCodeSuccess || !source.IsPrivate() {
		return c, false
	}
	var instance string
	ttl := uint32(directoryTTL)
	for _, rr := range m.Answers {
		if ptr, ok := rr.Body.(*dns.PTRResource); ok && rr.Header.Name.String() == roomService {
			instance = ptr.PTR.String()
			ttl = min(ttl, rr.Header.TTL)
		}
	}
	c.ID = strings.TrimSuffix(instance, "."+roomService)
	if !hexID(c.ID, 32) || instance != c.ID+"."+roomService {
		return c, false
	}
	host := "iv-" + c.ID + ".local."
	var addr, version bool
	for _, rr := range m.Additionals {
		n := rr.Header.Name.String()
		if n != instance && n != host {
			continue
		}
		ttl = min(ttl, rr.Header.TTL)
		switch b := rr.Body.(type) {
		case *dns.SRVResource:
			if n != instance || b.Target.String() != host {
				return c, false
			}
			c.Port = int(b.Port)
		case *dns.AResource:
			addr = n == host && source.Equal(net.IP(b.A[:]))
		case *dns.TXTResource:
			if n != instance {
				return c, false
			}
			for _, f := range b.TXT {
				k, v, _ := strings.Cut(f, "=")
				switch k {
				case "v":
					version = v == "1"
				case "name":
					c.Name = v
				case "icon":
					c.Icon = v
				case "pin":
					c.Pin = v
				}
			}
		}
	}
	if !addr || !version || !c.valid() {
		return c, false
	}
	c.address = net.JoinHostPort(source.String(), strconv.Itoa(c.Port))
	c.until = time.Now().Add(time.Duration(ttl) * time.Second)
	return c, true
}
func (h *Coordinator) changed() {
	select {
	case h.refresh <- struct{}{}:
	default:
	}
}
func (h *Coordinator) available(self string, now time.Time) []roomIdentity {
	list := []roomIdentity{}
	for id, c := range h.found {
		if !now.Before(c.until) {
			delete(h.found, id)
			continue
		}
		if id == self || c.Pin == h.fingerprint || c.Pin == h.cfg.Link.Pin || h.cfg.Peers[id].Key != "" {
			continue
		}
		list = append(list, c.roomIdentity)
	}
	slices.SortFunc(list, func(a, b roomIdentity) int {
		if s := strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)); s != 0 {
			return s
		}
		return strings.Compare(a.ID, b.ID)
	})
	return list
}

type lanSocket struct {
	*net.UDPConn
	subnet    *net.IPNet
	done      chan struct{}
	shown     roomIdentity
	announced time.Time
}

func (s *lanSocket) advertise(p roomIdentity, ttl uint32) {
	if data := announcement(p, s.subnet.IP, ttl); len(data) > 0 {
		_, _ = s.WriteToUDP(data, group)
	}
}
func (s *lanSocket) stop() {
	if s.shown.ID != "" {
		s.advertise(s.shown, 0)
	}
	s.Close()
}
func (app *App) receiveDNS(s *lanSocket) {
	defer close(s.done)
	h := app.hub
	// On Windows an unrelated large multicast message can otherwise stop
	// the receiver with WSAEMSGSIZE. Only parse small discovery records.
	buf := make([]byte, 65535)
	last := time.Time{}
	for {
		n, src, err := s.ReadFromUDP(buf)
		if err != nil {
			return
		}
		if src.Port != 5353 || !src.IP.IsPrivate() || !s.subnet.Contains(src.IP) || n < 12 || n > 4096 || !bytes.Contains(buf[:n], []byte("_intervallo")) {
			continue
		}
		var m dns.Message
		if m.Unpack(buf[:n]) != nil {
			continue
		}
		now := time.Now()
		if !m.Response {
			for _, q := range m.Questions {
				if q.Name.String() == roomService && (q.Type == dns.TypePTR || q.Type == dns.TypeALL) && now.Sub(last) >= time.Second {
					id, look := app.roomLook()
					h.Lock()
					show := h.cfg.Visible && h.cfg.Link.Address == ""
					p := h.identity(id, look)
					h.Unlock()
					if show {
						s.advertise(p, directoryTTL)
						last = now
					}
					break
				}
			}
			continue
		}
		if c, ok := parseRoom(m, src.IP); ok {
			h.Lock()
			old, seen := h.found[c.ID]
			if now.Before(h.scanUntil) && (seen || len(h.found) < 128) && (!seen || !old.until.After(now) || old.Pin == c.Pin) {
				h.found[c.ID] = c
			}
			h.Unlock()
		}
	}
}
func (app *App) discoverRooms() {
	h := app.hub
	sockets := map[string]*lanSocket{}
	defer func() {
		for _, s := range sockets {
			s.stop()
		}
	}()
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var nextProbe, nextInterfaces time.Time
	for {
		now := time.Now()
		h.Lock()
		h.expirePair(now)
		visible := h.cfg.Visible && h.cfg.Link.Address == "" && h.fingerprint != ""
		scanning := now.Before(h.scanUntil)
		h.Unlock()
		if !visible && !scanning {
			for key, s := range sockets {
				s.stop()
				delete(sockets, key)
			}
			nextInterfaces = time.Time{}
		} else {
			if !now.Before(nextInterfaces) {
				nextInterfaces = now.Add(6 * time.Second)
				current := map[string]bool{}
				interfaces, _ := net.Interfaces()
				for _, nic := range interfaces {
					if nic.Flags&net.FlagUp == 0 || nic.Flags&net.FlagMulticast == 0 || nic.Flags&net.FlagLoopback != 0 {
						continue
					}
					addrs, _ := nic.Addrs()
					for _, a := range addrs {
						subnet, ok := a.(*net.IPNet)
						if !ok || subnet.IP.To4() == nil || !subnet.IP.IsPrivate() {
							continue
						}
						key := fmt.Sprintf("%d-%s", nic.Index, subnet)
						current[key] = true
						if old := sockets[key]; old != nil {
							// The adapter may have come back with its old address
							// after Windows closed the underlying socket.
							select {
							case <-old.done:
								old.stop()
								delete(sockets, key)
							default:
							}
							if sockets[key] != nil {
								break
							}
						}
						conn, err := net.ListenMulticastUDP("udp4", &nic, group)
						if err != nil {
							continue
						}
						v4 := ipv4.NewPacketConn(conn)
						if v4.SetMulticastInterface(&nic) != nil || v4.SetMulticastLoopback(true) != nil || v4.SetMulticastTTL(255) != nil {
							conn.Close()
							continue
						}
						s := &lanSocket{UDPConn: conn, subnet: subnet, done: make(chan struct{})}
						sockets[key] = s
						go app.receiveDNS(s)
						break
					}
				}
				for key, s := range sockets {
					if !current[key] {
						s.stop()
						delete(sockets, key)
					}
				}
				h.Lock()
				h.networkProblem = ""
				if len(sockets) == 0 {
					h.networkProblem = "Ricerca automatica non disponibile. Controlla la rete privata o usa un codice."
				}
				h.Unlock()
			}
			id, look := app.roomLook()
			h.Lock()
			p := h.identity(id, look)
			h.Unlock()
			probe := scanning && !now.Before(nextProbe)
			for _, s := range sockets {
				if !visible && s.shown.ID != "" {
					s.advertise(s.shown, 0)
					s.shown = roomIdentity{}
				}
				if visible && (p != s.shown || now.Sub(s.announced) >= 4*time.Second) {
					s.advertise(p, directoryTTL)
					s.shown = p
					s.announced = now
				}
				if probe {
					_, _ = s.WriteToUDP(browseQuery(), group)
				}
			}
			if probe {
				nextProbe = now.Add(3 * time.Second)
			}
		}
		select {
		case <-app.quit:
			return
		case <-tick.C:
		case <-h.refresh:
			nextProbe = time.Time{}
			nextInterfaces = time.Time{}
		}
	}
}
