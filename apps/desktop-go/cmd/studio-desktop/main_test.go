package main

import (
	"testing"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/gui"
)

func TestDesktopRemoteURLPrevalidation(t *testing.T) {
	t.Setenv("STUDIO_ALLOW_INSECURE_REMOTE_HTTP", "")
	if _, err := gui.ValidateRemoteURL("http://remote.example.com/studio/"); err == nil {
		t.Fatalf("expected non-loopback http:// remote URL to be rejected")
	}
	if valid, err := gui.ValidateRemoteURL("https://studio.example.com/studio/"); err != nil || valid != "https://studio.example.com/studio/" {
		t.Fatalf("expected HTTPS remote URL to pass, got %q err=%v", valid, err)
	}
}
