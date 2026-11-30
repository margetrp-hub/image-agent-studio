package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/gui"
)

func TestDesktopRemoteURLPrevalidation(t *testing.T) {
	t.Setenv("STUDIO_ALLOW_INSECURE_REMOTE_HTTP", "")
	if _, err := gui.ValidateRemoteURL("http://remote.example.com/studio/"); err == nil {
		t.Fatalf("expected non-loopback http:// remote URL to be rejected")
	}
	if _, err := gui.ValidateRemoteURL("https://user:pass@remote.example.com/studio/"); err == nil {
		t.Fatalf("expected embedded userinfo remote URL to be rejected")
	}
	if _, err := gui.ValidateRemoteURL("ftp://remote.example.com/studio/"); err == nil {
		t.Fatalf("expected non-http(s) scheme to be rejected")
	}
	if valid, err := gui.ValidateRemoteURL("http://127.0.0.1:8080/studio/"); err != nil || valid != "http://127.0.0.1:8080/studio/" {
		t.Fatalf("expected loopback http remote URL to pass, got %q err=%v", valid, err)
	}
	if valid, err := gui.ValidateRemoteURL("https://studio.example.com/studio/"); err != nil || valid != "https://studio.example.com/studio/" {
		t.Fatalf("expected HTTPS remote URL to pass, got %q err=%v", valid, err)
	}
	t.Setenv("STUDIO_ALLOW_INSECURE_REMOTE_HTTP", "true")
	if valid, err := gui.ValidateRemoteURL("http://remote.example.com/studio/"); err != nil || valid != "http://remote.example.com/studio/" {
		t.Fatalf("expected STUDIO_ALLOW_INSECURE_REMOTE_HTTP=true to allow explicit HTTP, got %q err=%v", valid, err)
	}
}

func TestDesktopWebViewIsolationAndPortableHelpers(t *testing.T) {
	d1 := config.WebViewUserDataDirFor(filepath.Join(t.TempDir(), "alpha"))
	d2 := config.WebViewUserDataDirFor(filepath.Join(t.TempDir(), "beta"))
	if d1 == "" || d2 == "" || d1 == d2 {
		t.Fatalf("expected distinct WebView2 user data dirs per workspace, got %q vs %q", d1, d2)
	}
	if flagPassed("nonexistent-desktop-test-flag") {
		t.Fatalf("expected unpassed flag to return false")
	}
	if _, err := os.Stat(os.TempDir()); err != nil {
		t.Fatalf("expected temp dir accessible: %v", err)
	}
}
