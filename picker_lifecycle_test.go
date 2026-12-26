package main

import (
	"context"
	"os"
	"testing"
	"time"
)

// The native chooser must close when the originating operator leaves the page.
func TestPickerCancellation(t *testing.T) {
	if os.Getenv("INTERVALLO_NATIVE_PICKER") != "1" {
		t.Skip("requires a Windows desktop")
	}
	for _, kind := range []string{"folder", "video"} {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		_, err := pickWindows(ctx, kind)
		cancel()
		if err != context.DeadlineExceeded {
			t.Fatal(kind, err)
		}
	}
}
