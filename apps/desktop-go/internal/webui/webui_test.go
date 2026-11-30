package webui

import (
	"io/fs"
	"strings"
	"testing"
)

func TestEmbeddedFSIsReadable(t *testing.T) {
	bundle := FS()
	if bundle == nil {
		t.Fatal("expected non-nil embedded FS")
	}
	entries, err := fs.ReadDir(bundle, ".")
	if err != nil {
		t.Fatalf("fs.ReadDir failed: %v", err)
	}
	if len(entries) == 0 {
		t.Fatal("expected embedded dist directory to contain at least one entry")
	}
	if len(entries) == 1 && entries[0].Name() == ".gitkeep" {
		if _, gErr := fs.ReadFile(bundle, ".gitkeep"); gErr != nil {
			t.Fatalf("expected placeholder .gitkeep to be readable: %v", gErr)
		}
		return
	}
	for _, entryFile := range []string{"studio.html", "index.html"} {
		raw, rErr := fs.ReadFile(bundle, entryFile)
		if rErr != nil {
			t.Fatalf("expected embedded entry file %s to be readable: %v", entryFile, rErr)
		}
		if len(raw) < 100 || !strings.Contains(strings.ToLower(string(raw)), "<html") {
			t.Fatalf("expected valid HTML in embedded %s, got %d bytes", entryFile, len(raw))
		}
	}
	studioHTML, _ := fs.ReadFile(bundle, "studio.html")
	if !strings.Contains(string(studioHTML), "studio-root") {
		t.Fatalf("expected studio.html to contain studio-root mount element")
	}
}
