package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestOutroPlanAndRecovery(t *testing.T) {
	a := testApp(t)
	p := demoSequence()
	p.LeadOut = []Segment{
		{Kind: "image", File: "studio/Ripresa.jpg", Seconds: 8},
		{Kind: "video", File: "studio/Una sala al tramonto.mp4", Seconds: 8, Advance: "manual", MinWait: 1, MaxWait: 20},
	}
	for _, mode := range []string{"programmed", "manual", "none"} {
		p.BreakMode = mode
		if err := a.validate(p); err != nil {
			t.Fatal(err)
		}
		sources := p.sources()
		if sources[len(sources)-1].Label != "Dopo il film 2" {
			t.Fatal(sources)
		}
		trial := rehearsal(p, 18000)
		if trial.LeadOut[0].Seconds != 2 || trial.LeadOut[1].Seconds != 3 || trial.LeadOut[1].Advance != "auto" || p.LeadOut[1].MinWait != 1 {
			t.Fatal("bad rehearsal")
		}
	}
	rev := revision(p)
	p.LeadOut[0].File = "import/missing.jpg"
	if rev == revision(p) || a.validate(p) == nil {
		t.Fatal("missing outro ignored")
	}
	p.Film = "import/gone.mp4"
	s := &PlaybackSession{State: State{Phase: "outro", SegmentIndex: 1}, PositionMS: 18000, Project: p}
	if !s.valid() {
		t.Fatal("valid post-show checkpoint rejected")
	}
	plan, ms := recoveryPlan(p, s, Command{Command: "recover"})
	if len(plan.sources()) != 1 || !plan.outroOnly || ms != 0 || len(p.LeadOut) != 2 {
		t.Fatal("earlier media included")
	}
	if r := a.catalog().inspectAt(context.Background(), plan, "", SoundSettings{}, false, ms); r.Error != "" {
		t.Fatal(r.Error)
	}
	original, _ := recoveryPlan(p, s, Command{Command: "restart"})
	if a.validate(original) == nil {
		t.Fatal("restart skipped inaccessible media")
	}
	s.State.SegmentIndex = 2
	if s.valid() {
		t.Fatal("out-of-range recovery")
	}
	p.LeadOut = make([]Segment, 129)
	if err := a.validate(p); err == nil || !strings.Contains(err.Error(), "128") {
		t.Fatal(err)
	}
}

func TestOutroProjectAndTemplate(t *testing.T) {
	a := testApp(t)
	p := demoSequence()
	p.ID = ""
	p.LeadOut = []Segment{{Kind: "image", File: "studio/Ripresa.jpg", Advance: "manual", MaxWait: 10}}
	body, _ := json.Marshal(map[string]any{"Project": p})
	if r := call(t, a, "POST", "/api/studio/save", string(body), false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	if len(a.config.Project.LeadOut) != 1 || a.config.Project.LeadOut[0] != p.LeadOut[0] {
		t.Fatal("missing tail in project")
	}
	body, _ = json.Marshal(map[string]any{"Action": "template", "Template": p})
	if r := call(t, a, "POST", "/api/assets", string(body), false, ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	if len(a.config.Templates) != 1 || len(a.config.Templates[0].LeadOut) != 1 {
		t.Fatal("missing tail in template")
	}
	a.state = State{Phase: "second"}
	a.duration = 100000
	if a.prediction() != "Fine da definire" {
		t.Fatal(a.prediction())
	}
	a.state = State{Phase: "outro", Remaining: 35}
	expected := time.Now().Add(35 * time.Second).Format("15:04")
	if !strings.HasSuffix(a.prediction(), expected) {
		t.Fatal(a.prediction())
	}
}
