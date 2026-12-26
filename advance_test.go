package main

import (
	"testing"
	"time"
)

func TestAdvanceRules(t *testing.T) {
	a := testApp(t)
	p := demoSequence()
	p.Opening, p.Closing = "studio/Intervallo.jpg", "studio/Intervallo.jpg"
	fixed := Segment{Kind: "image", File: p.Opening, Seconds: 3, Advance: "auto"}
	wait := Segment{Kind: "image", File: p.Closing, Advance: "manual", MinWait: 3, MaxWait: 10}
	p.Sequence = []Segment{wait, fixed}
	p.LeadIn = []Segment{wait}
	if err := a.validate(p); err != nil {
		t.Fatal(err)
	}
	for _, s := range []Segment{
		{Advance: "manual", MinWait: 8, MaxWait: 4},
		{Advance: "manual", MaxWait: -1},
		{Advance: "manual", MinWait: 86401},
		{Advance: "auto", Seconds: 0},
		{Advance: "unknown", Seconds: 3},
	} {
		s.Kind, s.File = "image", p.Opening
		q := p
		q.Sequence = []Segment{s}
		if a.validate(q) == nil {
			t.Fatal("Regola accettata", s)
		}
	}
	a.config.Project = p
	a.state = State{Phase: "lead"}
	a.waitOnItem(wait, false)
	if a.state.Phase != "lead" || !a.state.Manual || a.state.Minimum != 3 || a.state.Remaining != 10 || a.deadline.Sub(a.since) != 10*time.Second {
		t.Fatal(a.state)
	}
	for _, cmd := range []string{"next", "shorten", "resume"} {
		if a.control(cmd) == nil || a.state.Phase != "lead" {
			t.Fatal(cmd, a.state)
		}
	}
	if err := a.tickItem(Playback{}); err != nil || a.state.Minimum < 1 {
		t.Fatal(err, a.state)
	}
	a.since = time.Now().Add(-4 * time.Second)
	if err := a.tickItem(Playback{}); err != nil || a.state.Minimum != 0 || !a.state.Manual {
		t.Fatal(err, a.state)
	}
	if p.item(false, 1).Advance != "auto" {
		t.Fatal("Explicit final rule lost")
	}
	r := rehearsal(p, 20000)
	if r.item(true, 0).Advance != "auto" || r.item(false, 0).Advance != "auto" || p.item(true, 0).Advance != "manual" {
		t.Fatal("Rehearsal changed the source")
	}
}
func TestLegacyAdvanceAndCountdownRecovery(t *testing.T) {
	p := demoSequence()
	p.Opening, p.Closing = "studio/Intervallo.jpg", "studio/Intervallo.jpg"
	p.AutoResume = false
	p.MaxWait = 125
	image := Segment{Kind: "image", File: p.Closing, Seconds: 2}
	p.Sequence = []Segment{image, image}
	if p.item(false, 0).Advance == "manual" || p.item(false, 1).Advance != "manual" || p.item(false, 1).MaxWait != 125 {
		t.Fatal("Legacy final wait")
	}
	leader := Segment{Kind: "video", File: "studio/Conto alla rovescia 2 s.mp4", Seconds: 2, Advance: "manual"}
	p.Sequence = []Segment{leader, image}
	p.LeadIn = []Segment{leader}
	for _, phase := range []string{"lead", "segment"} {
		saved := &PlaybackSession{State: State{Phase: phase, Still: true, Manual: true}}
		plan, _ := recoveryPlan(p, saved, Command{Command: "recover"})
		if !uses(plan, "studio/Ripresa.jpg") {
			t.Fatal("Missing wait image", phase)
		}
		if phase == "segment" && uses(plan, leader.File) {
			t.Fatal("Finished countdown checked again")
		}
		if phase == "lead" && !uses(plan, leader.File) {
			t.Fatal("Future countdown was skipped")
		}
	}
}
