package webui

import (
	"io/fs"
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
}
