package studioengine

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestStudioEngineLifecycleAndHealth(t *testing.T) {
	t.Setenv("STUDIO_RUNTIME_MODE", "production")
	t.Setenv("STUDIO_AUTH_MODE", "local")
	t.Setenv("STUDIO_DATA_DIR", filepath.Join(t.TempDir(), "data"))
	t.Setenv("STUDIO_LIBRARY_DIR", t.TempDir())

	cfg := LoadConfig()
	if cfg.AuthMode != "local" {
		t.Fatalf("expected AuthMode local, got %q", cfg.AuthMode)
	}

	srv := NewServer(cfg)
	if srv == nil {
		t.Fatal("expected non-nil studioengine Server")
	}
	defer func() {
		if err := srv.Close(); err != nil {
			t.Fatalf("Close returned unexpected error: %v", err)
		}
	}()

	req := httptest.NewRequest(http.MethodGet, "/studio-api/health", nil)
	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 on /studio-api/health, got %d body=%s", rr.Code, rr.Body.String())
	}
	if !strings.Contains(rr.Body.String(), `"ok":true`) {
		t.Fatalf("expected ok:true in health response, got %s", rr.Body.String())
	}
}
