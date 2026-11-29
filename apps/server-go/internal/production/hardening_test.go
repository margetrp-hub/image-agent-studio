package production

import (
	"bytes"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newHardeningTestConfig(t *testing.T) Config {
	t.Helper()
	dataDir := t.TempDir()
	libDir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(libDir, "image-library"), 0o755)
	return Config{
		Host:                       "127.0.0.1",
		Port:                       "8787",
		DataDir:                    dataDir,
		LibraryDir:                 libDir,
		LibraryAssetDirs:           []string{filepath.Join(libDir, "image-library")},
		AuthMode:                   "standalone",
		AuthRegistrationMode:       "open",
		AuthDatabasePath:           filepath.Join(dataDir, "auth.sqlite"),
		AuthSessionTTL:             time.Hour,
		AuthPasswordMinLength:      8,
		AuthPasswordIterations:     1000,
		AuthLoginMaxFailures:       5,
		AuthLoginFailureWindow:     time.Minute,
		AuthGlobalLoginMaxAttempts: 50,
		AuthLoginMaxConcurrency:    4,
		AuthLoginMaxBodyBytes:      16 * 1024,
		AllowPrivateProviderURLs:   false,
		HistoryLimit:               20,
		SessionNodeLimit:           20,
		SessionURLLimit:            10,
		SessionMessageLimit:        10,
		SessionAssetPrefix:         "session-",
		JobTimeout:                 15 * time.Second,
		GatewayFetchTimeout:        10 * time.Second,
		MaxBodyBytes:               4 << 20,
		MaxImageBytes:              1 << 20,
		AllowedOrigins:             []string{"https://app.example.com"},
		Version:                    "test",
		StartedAt:                  time.Now(),
	}
}

func TestRedactSecretPatterns(t *testing.T) {
	input := "Authorization: Bearer sk-secretToken12345 failed with sk-abcd12345678 and AIzaSyDummyKeyValue1234567890 x-goog-api-key: goog-secret-key https://example.com/v1?key=abc12345&token=xyz98765"
	clean := redactSecret(input)
	for _, leaked := range []string{"sk-secretToken12345", "sk-abcd12345678", "AIzaSyDummyKeyValue1234567890", "goog-secret-key", "abc12345", "xyz98765"} {
		if strings.Contains(clean, leaked) {
			t.Fatalf("expected %q to be redacted from %q", leaked, clean)
		}
	}
	if !strings.Contains(clean, "[REDACTED]") {
		t.Fatalf("expected redaction marker, got %q", clean)
	}
}

func TestSSRFOutboundBlockedByDefault(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	srv := NewServer(cfg)
	if err := srv.StartupError(); err != nil {
		t.Fatalf("StartupError: %v", err)
	}
	defer srv.Close()

	reg := doReq(t, srv, http.MethodPost, "/studio-api/auth/register", "", map[string]any{
		"email":    "ssrf@example.com",
		"username": "ssrfuser",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register expected 201, got %d: %s", reg.Code, reg.Body.String())
	}
	token, _ := decodeMap(t, reg)["token"].(string)

	for _, blockedURL := range []string{
		"http://127.0.0.1:9999",
		"http://169.254.169.254",
		"http://[::ffff:127.0.0.1]:8080",
		"http://100.100.100.200",
	} {
		rr := doReq(t, srv, http.MethodPost, "/studio-api/model-sync", token, map[string]any{
			"apiKeySource":   "manual",
			"providerType":   "openai-compatible",
			"gatewayBaseUrl": blockedURL,
			"apiKey":         "sk-test-1234567890",
		})
		if rr.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 INVALID_PROVIDER_URL for %q, got %d (%s)", blockedURL, rr.Code, rr.Body.String())
		}
		if code, _ := decodeMap(t, rr)["error"].(string); code != "INVALID_PROVIDER_URL" {
			t.Fatalf("expected INVALID_PROVIDER_URL for %q, got %q", blockedURL, code)
		}
	}
}

func TestStrictCORSRejectionAndAllowedOrigin(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	srv := NewServer(cfg)
	if err := srv.StartupError(); err != nil {
		t.Fatalf("StartupError: %v", err)
	}
	defer srv.Close()

	// Untrusted loopback origin should be rejected in non-local mode unless explicitly listed.
	reqDenied := httptest.NewRequest(http.MethodGet, "https://app.example.com/studio-api/health", nil)
	reqDenied.Host = "app.example.com"
	reqDenied.Header.Set("Origin", "http://localhost:9999")
	rrDenied := httptest.NewRecorder()
	srv.ServeHTTP(rrDenied, reqDenied)
	if rrDenied.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for untrusted origin in standalone mode, got %d", rrDenied.Code)
	}

	// Whitelisted origin succeeds.
	reqAllowed := httptest.NewRequest(http.MethodGet, "https://app.example.com/studio-api/health", nil)
	reqAllowed.Host = "app.example.com"
	reqAllowed.Header.Set("Origin", "https://app.example.com")
	rrAllowed := httptest.NewRecorder()
	srv.ServeHTTP(rrAllowed, reqAllowed)
	if rrAllowed.Code != http.StatusOK {
		t.Fatalf("expected 200 for allowed origin, got %d", rrAllowed.Code)
	}
}

func TestTrustedProxyClientIP(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	_, trustedCIDR, _ := net.ParseCIDR("10.0.0.0/8")
	cfg.TrustedProxies = []*net.IPNet{trustedCIDR}
	srv := NewServer(cfg)
	defer srv.Close()

	// Untrusted peer cannot spoof X-Forwarded-For.
	rSpoof := httptest.NewRequest(http.MethodGet, "/", nil)
	rSpoof.RemoteAddr = "198.51.100.5:4321"
	rSpoof.Header.Set("X-Forwarded-For", "1.2.3.4")
	if got := srv.clientIP(rSpoof); got != "198.51.100.5" {
		t.Fatalf("expected direct peer IP when untrusted, got %q", got)
	}

	// Trusted proxy resolves right-most non-trusted client IP.
	rTrusted := httptest.NewRequest(http.MethodGet, "/", nil)
	rTrusted.RemoteAddr = "10.0.0.2:4321"
	rTrusted.Header.Set("X-Forwarded-For", "203.0.113.9, 10.0.0.5")
	if got := srv.clientIP(rTrusted); got != "203.0.113.9" {
		t.Fatalf("expected client IP 203.0.113.9 from trusted proxy, got %q", got)
	}
}

func TestSanitizeMapSecretsAndBackupValidation(t *testing.T) {
	dirty := map[string]any{
		"sessionId":      "sess-1",
		"apiKey":         "sk-top-secret",
		"gatewayBaseUrl": "https://evil.example/v1",
		"nested": map[string]any{
			"accessToken":  "tok-1",
			"refreshToken": "tok-2",
			"keepField":    "safe",
		},
		"items": []any{
			map[string]any{"password": "pw", "label": "ok"},
		},
	}
	clean := sanitizeMapSecrets(dirty)
	if _, exists := clean["apiKey"]; exists {
		t.Fatal("expected top-level apiKey to be stripped")
	}
	if _, exists := clean["gatewayBaseUrl"]; exists {
		t.Fatal("expected gatewayBaseUrl to be stripped")
	}
	nested, _ := clean["nested"].(map[string]any)
	if _, exists := nested["accessToken"]; exists || nested["keepField"] != "safe" {
		t.Fatalf("unexpected nested sanitization result: %+v", nested)
	}
	items, _ := clean["items"].([]any)
	item0, _ := items[0].(map[string]any)
	if _, exists := item0["password"]; exists || item0["label"] != "ok" {
		t.Fatalf("unexpected slice sanitization result: %+v", item0)
	}

	// Reject disallowed asset extension in backup restore validation.
	if _, err := validateAssetSnapshot([]any{
		map[string]any{"path": "payload.html", "bytes": 4, "data": "PGgxPg=="},
	}); err == nil {
		t.Fatal("expected .html asset extension to be rejected in validateAssetSnapshot")
	}
}

func TestLibrarySVGSecurityHeadersAndPathTraversal(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	libAssetDir := cfg.LibraryAssetDirs[0]
	_ = os.WriteFile(filepath.Join(libAssetDir, "vector.svg"), []byte("<svg></svg>"), 0o644)
	_ = os.WriteFile(filepath.Join(libAssetDir, "readme.txt"), []byte("nope"), 0o644)

	store := NewUserStore(cfg)
	if got := store.resolveLibraryAssetFile([]string{"vector.svg"}); got == "" {
		t.Fatal("expected vector.svg to resolve")
	}
	if got := store.resolveLibraryAssetFile([]string{"readme.txt"}); got != "" {
		t.Fatalf("expected non-image extension to be rejected, got %q", got)
	}
	if got := store.resolveLibraryAssetFile([]string{"..", "cases.json"}); got != "" {
		t.Fatalf("expected path traversal to be rejected, got %q", got)
	}

	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/studio-api/library-assets/vector.svg", nil)
	serveImmutableLibraryReader(rr, req, "vector.svg", 11, 1000, bytes.NewReader([]byte("<svg></svg>")))
	if csp := rr.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "sandbox") {
		t.Fatalf("expected SVG sandbox CSP header, got %q", csp)
	}
	if nosniff := rr.Header().Get("X-Content-Type-Options"); nosniff != "nosniff" {
		t.Fatalf("expected nosniff header, got %q", nosniff)
	}

	rrBin := httptest.NewRecorder()
	serveImmutableLibraryReader(rrBin, req, "unknown.bin", 4, 1000, bytes.NewReader([]byte("test")))
	if ct := rrBin.Header().Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("expected application/octet-stream for unknown extension, got %q", ct)
	}
}

func TestBasePathAndStaticHardening(t *testing.T) {
	staticDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(staticDir, "studio.html"), []byte("<html><body>ok</body></html>"), 0o644)
	_ = os.MkdirAll(filepath.Join(staticDir, "images"), 0o755)
	_ = os.WriteFile(filepath.Join(staticDir, "images", "secret.png"), []byte("png"), 0o644)

	cfg := newHardeningTestConfig(t)
	cfg.StaticDir = staticDir
	cfg.BasePath = "/studio"
	srv := NewServer(cfg)
	defer srv.Close()

	// Redirect bare BasePath to trailing slash.
	rrRedir := httptest.NewRecorder()
	srv.ServeHTTP(rrRedir, httptest.NewRequest(http.MethodGet, "/studio", nil))
	if rrRedir.Code != http.StatusFound || rrRedir.Header().Get("Location") != "/studio/" {
		t.Fatalf("expected 302 -> /studio/, got %d loc=%q", rrRedir.Code, rrRedir.Header().Get("Location"))
	}

	// Serve BasePath/studio.html with no-cache & security headers.
	rrHTML := httptest.NewRecorder()
	srv.ServeHTTP(rrHTML, httptest.NewRequest(http.MethodGet, "/studio/", nil))
	if rrHTML.Code != http.StatusOK {
		t.Fatalf("expected 200 for /studio/, got %d", rrHTML.Code)
	}
	if rrHTML.Header().Get("X-Frame-Options") != "DENY" || rrHTML.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing security headers: %v", rrHTML.Header())
	}

	// Direct /studio/images/ access is blocked.
	rrImg := httptest.NewRecorder()
	srv.ServeHTTP(rrImg, httptest.NewRequest(http.MethodGet, "/studio/images/secret.png", nil))
	if rrImg.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /studio/images/, got %d", rrImg.Code)
	}

	// BasePath-prefixed /studio/studio-api/health succeeds.
	rrAPI := httptest.NewRecorder()
	srv.ServeHTTP(rrAPI, httptest.NewRequest(http.MethodGet, "/studio/studio-api/health", nil))
	if rrAPI.Code != http.StatusOK {
		t.Fatalf("expected 200 for /studio/studio-api/health, got %d", rrAPI.Code)
	}

	// POST to static asset must not serve static files.
	rrPost := httptest.NewRecorder()
	srv.ServeHTTP(rrPost, httptest.NewRequest(http.MethodPost, "/studio/", nil))
	if rrPost.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for POST static, got %d", rrPost.Code)
	}

	// Local AuthMode injects studio-auth-mode meta tag into studio.html.
	localStatic := t.TempDir()
	_ = os.WriteFile(filepath.Join(localStatic, "studio.html"), []byte("<html><head><title>Studio</title></head><body>ok</body></html>"), 0o644)
	localCfg := newHardeningTestConfig(t)
	localCfg.AuthMode = "local"
	localCfg.StaticDir = localStatic
	localSrv := NewServer(localCfg)
	defer localSrv.Close()
	rrMeta := httptest.NewRecorder()
	localSrv.ServeHTTP(rrMeta, httptest.NewRequest(http.MethodGet, "/studio/", nil))
	if rrMeta.Code != http.StatusOK || !strings.Contains(rrMeta.Body.String(), `<meta name="studio-auth-mode" content="local">`) {
		t.Fatalf("expected studio-auth-mode meta tag in local HTML, got %d body=%s", rrMeta.Code, rrMeta.Body.String())
	}
}
