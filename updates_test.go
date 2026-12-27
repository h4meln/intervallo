package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestReleaseComparison(t *testing.T) {
	for _, tc := range []struct {
		tag   string
		newer bool
	}{
		{"v0.9.9", false}, {"v0.13.1", false}, {"0.13.2", true}, {"v0.13.11", true}, {"v0.14.0", true}, {"v1.0.0", true},
	} {
		body := fmt.Sprintf(`{"tag_name":%q,"html_url":"https://outside.invalid","assets":[{"name":"Intervallo.exe","state":"uploaded","size":12,"browser_download_url":"https://outside.invalid"}]}`, tc.tag)
		r, err := readRelease(strings.NewReader(body), "0.13.1")
		if err != nil || r.Available != tc.newer || r.Page != releasesURL+"/tag/"+tc.tag {
			t.Fatal(tc, r, err)
		}
		if tc.newer && r.Download != releasesURL+"/download/"+tc.tag+"/Intervallo.exe" || !tc.newer && r.Download != "" {
			t.Fatal(tc, r)
		}
	}
	for _, raw := range []string{
		"not json", `{"tag_name":"v9.0.0","prerelease":true}`, `{"tag_name":"v9.0.0","draft":true}`,
		`{"tag_name":"v9.0.0-rc.2"}`, `{"tag_name":"v9.0.0/else"}`, `{"tag_name":"12.03.1"}`, `{"tag_name":"nightly"}`,
	} {
		if _, err := readRelease(strings.NewReader(raw), "0.13.1"); err == nil {
			t.Fatalf("invalid release %s", raw)
		}
	}
	r, err := readRelease(strings.NewReader(`{"tag_name":"v2.0.0","assets":[{"name":"Intervallo.exe","size":10,"state":"starter"},{"name":"other.exe","state":"uploaded","size":100}]}`), "1.0.0")
	if err != nil || !r.Available || r.Download != "" {
		t.Fatal("unready asset", r, err)
	}
}

type releaseTransport func(*http.Request) (*http.Response, error)

func (fn releaseTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func TestUpdateCheckIsLocalAndCached(t *testing.T) {
	app := testApp(t)
	var hits atomic.Int32
	app.updates.client = &http.Client{Transport: releaseTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != releaseAPI || r.Method != "GET" || r.Header.Get("Authorization") != "" || r.Header.Get("X-Pin") != "" || r.Header.Get("Cookie") != "" {
			t.Error("wrong GitHub request")
		}
		status := 200
		if hits.Add(1) == 2 {
			status = 429
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(`{"tag_name":"v99.1.0","assets":[{"name":"Intervallo.exe","size":20,"state":"uploaded"}]}`))}, nil
	})}
	if resp := call(t, app, "POST", "/api/updates", "{}", true, app.pin); resp.Code != 403 || hits.Load() != 0 {
		t.Fatal("requested from paired device")
	}
	check := func(manual bool) (releaseInfo, bool) {
		res := call(t, app, "POST", "/api/updates", fmt.Sprintf(`{"manual":%t}`, manual), false, "")
		var payload struct {
			Release releaseInfo
			Quiet   bool
		}
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &payload) != nil {
			t.Fatal(res.Body.String())
		}
		return payload.Release, payload.Quiet
	}
	r, q := check(false)
	if !r.Available || r.Download == "" || q || hits.Load() != 1 || app.updates.externalLink("intervallo-download") != r.Download || app.updates.externalLink("unknown") != "" {
		t.Fatal(r, q)
	}
	app.state.Phase = "first"
	if cached, quiet := check(false); !quiet || cached != r || hits.Load() != 1 {
		t.Fatal("expected silent cached result")
	}
	if failed, _ := check(true); failed.Problem == "" || failed.Available || hits.Load() != 2 {
		t.Fatal("manual refresh", failed)
	}
	check(false)
	if hits.Load() != 2 {
		t.Fatal("automatic retry fired too soon")
	}
	app.updates.last.CheckedAt = time.Now().Add(-16 * time.Minute)
	if result, _ := check(false); !result.Available || hits.Load() != 3 {
		t.Fatal("no retry after failure")
	}
	app.updates.last.CheckedAt = time.Now().Add(-11 * time.Hour)
	check(false)
	if hits.Load() != 3 {
		t.Fatal("repeated check")
	}
	app.updates.last.CheckedAt = time.Now().Add(-13 * time.Hour)
	check(false)
	if hits.Load() != 4 {
		t.Fatal("stale release")
	}
}

func TestCheckingUpdatesDoesNotHoldRoomLock(t *testing.T) {
	app := testApp(t)
	started, finish := make(chan struct{}), make(chan struct{})
	app.updates.client = &http.Client{Transport: releaseTransport(func(r *http.Request) (*http.Response, error) {
		close(started)
		<-finish
		return nil, context.DeadlineExceeded
	})}
	done := make(chan struct{})
	go func() {
		defer close(done)
		call(t, app, "POST", "/api/updates", "{}", false, "")
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("check never started")
	}
	unlocked := app.TryLock()
	if unlocked {
		app.Unlock()
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	result := app.updates.check(ctx, true)
	close(finish)
	<-done
	if !unlocked || result.Problem == "" || app.updates.last.Problem == "" {
		t.Fatal("blocking or missing network error")
	}
}
