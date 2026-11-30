package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/production"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

func TestRunHealthcheckStatusAndEnvResolution(t *testing.T) {
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/custom/studio-api/health" || r.URL.Path == "/studio-api/health" {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer okSrv.Close()

	if code := runHealthcheck(okSrv.URL + "/studio-api/health"); code != 0 {
		t.Fatalf("expected runHealthcheck 200 OK to return 0, got %d", code)
	}
	if code := runHealthcheck(okSrv.URL + "/missing"); code != 1 {
		t.Fatalf("expected runHealthcheck 404 to return 1, got %d", code)
	}

	addr := strings.TrimPrefix(okSrv.URL, "http://")
	parts := strings.Split(addr, ":")
	t.Setenv("PORT", "")
	t.Setenv("STUDIO_HISTORY_PORT", parts[1])
	t.Setenv("STUDIO_BASE_PATH", "/custom/")
	if code := runHealthcheck(""); code != 0 {
		t.Fatalf("expected env-resolved runHealthcheck with STUDIO_BASE_PATH to return 0, got %d", code)
	}
}

func TestBuildProductionAndLegacyServers(t *testing.T) {
	dataDir := t.TempDir()
	libDir := t.TempDir()
	prodCfg := production.LoadConfig()
	prodCfg.Host = "127.0.0.1"
	prodCfg.Port = "0"
	prodCfg.DataDir = dataDir
	prodCfg.LibraryDir = libDir
	prodCfg.AuthMode = "local"
	prodCfg.AuthDatabasePath = filepath.Join(dataDir, "auth.sqlite")
	prodCfg.Version = "1.0.34-test"

	prodSrv, httpSrv, err := buildProductionServer(prodCfg)
	if err != nil {
		t.Fatalf("buildProductionServer failed: %v", err)
	}
	defer func() { _ = prodSrv.Close() }()
	if httpSrv == nil || httpSrv.Handler != prodSrv {
		t.Fatalf("expected http.Server wired to production handler")
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/studio-api/health", nil)
	prodSrv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("expected /studio-api/health 200 ok, got %d %s", rec.Code, rec.Body.String())
	}

	legacyCfg := config.Load()
	legacyCfg.Host = "127.0.0.1"
	legacyCfg.Port = "0"
	legacyCfg.DataDir = t.TempDir()
	legacyCfg.BootstrapToken = "test-bootstrap-token"
	legacySrv, legacyHTTP, err := buildLegacyHTTPAPIServer(legacyCfg)
	if err != nil {
		t.Fatalf("buildLegacyHTTPAPIServer failed: %v", err)
	}
	if legacyHTTP == nil || legacyHTTP.Handler != legacySrv {
		t.Fatalf("expected http.Server wired to legacy handler")
	}

	lRec := httptest.NewRecorder()
	legacySrv.ServeHTTP(lRec, httptest.NewRequest(http.MethodGet, "/studio-api/health", nil))
	if lRec.Code != http.StatusOK {
		t.Fatalf("expected legacy /studio-api/health 200, got %d", lRec.Code)
	}
}

func TestRunCreateAdminCLI(t *testing.T) {
	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "auth.sqlite")
	pwFile := filepath.Join(dataDir, "pw.txt")
	if err := os.WriteFile(pwFile, []byte("StrongAdminPass123\n"), 0o600); err != nil {
		t.Fatalf("write pw file: %v", err)
	}
	t.Setenv("STUDIO_DATA_DIR", dataDir)
	t.Setenv("STUDIO_AUTH_DB_PATH", dbPath)
	t.Setenv("STUDIO_AUTH_PASSWORD_ITERATIONS", "1000")

	if err := runCreateAdminCLI("cli-admin@example.com", "cliadmin", pwFile); err != nil {
		t.Fatalf("runCreateAdminCLI failed: %v", err)
	}
	store, err := sqliteauth.Open(sqliteauth.StoreOptions{
		DatabasePath:       dbPath,
		PasswordIterations: 1000,
	})
	if err != nil {
		t.Fatalf("reopen auth db: %v", err)
	}
	defer store.Close()
	res, err := store.Login("cliadmin", "StrongAdminPass123", "127.0.0.1:cliadmin")
	if err != nil {
		t.Fatalf("login created admin failed: %v", err)
	}
	if res.User.Role != "admin" {
		t.Fatalf("expected admin role, got %q", res.User.Role)
	}
}
