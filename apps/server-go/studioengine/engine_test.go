package studioengine

import (
	"net/http"
	"net/http/httptest"
	"os"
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
	if srv == nil || srv.StartupError() != nil {
		t.Fatalf("expected healthy studioengine Server, got srv=%v err=%v", srv, srv.StartupError())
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

func TestStudioEngineStandaloneAndErrorLifecycle(t *testing.T) {
	dataDir := filepath.Join(t.TempDir(), "standalone-data")
	t.Setenv("STUDIO_RUNTIME_MODE", "production")
	t.Setenv("STUDIO_AUTH_MODE", "standalone")
	t.Setenv("STUDIO_DATA_DIR", dataDir)
	t.Setenv("STUDIO_AUTH_DB_PATH", filepath.Join(dataDir, "auth.sqlite"))
	t.Setenv("STUDIO_AUTH_PASSWORD_ITERATIONS", "1000")
	t.Setenv("STUDIO_LIBRARY_DIR", t.TempDir())

	cfg := LoadConfig()
	srv := NewServer(cfg)
	if srv.StartupError() != nil {
		t.Fatalf("expected standalone engine startup success, got %v", srv.StartupError())
	}

	cfgReq := httptest.NewRequest(http.MethodGet, "/studio-api/auth/config", nil)
	cfgReq.Host = "localhost:8787"
	cfgRec := httptest.NewRecorder()
	srv.ServeHTTP(cfgRec, cfgReq)
	if cfgRec.Code != http.StatusOK || !strings.Contains(cfgRec.Body.String(), `"needed":true`) {
		srv.Close()
		t.Fatalf("expected standalone config with bootstrap needed=true, got %d body=%s", cfgRec.Code, cfgRec.Body.String())
	}
	srv.BeginShutdown()
	srv.BeginShutdown()
	if err := srv.Close(); err != nil {
		t.Fatalf("standalone engine Close failed: %v", err)
	}

	// Verify startup error when DataDir is blocked by an existing regular file.
	blockerFile := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blockerFile, []byte("x"), 0o600); err != nil {
		t.Fatalf("write blocker failed: %v", err)
	}
	badCfg := cfg
	badCfg.DataDir = blockerFile
	badSrv := NewServer(badCfg)
	if badSrv.StartupError() == nil {
		_ = badSrv.Close()
		t.Fatal("expected StartupError when DataDir points to a regular file")
	}
	_ = badSrv.Close()
}
