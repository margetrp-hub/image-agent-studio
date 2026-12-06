package production

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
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

func TestDeleteGenerationJobNoDeadlock(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.LocalWorkspaceToken = "desktop-local-deadlock-check-token"
	cfg.JobConcurrency = 1
	srv := NewServer(cfg)
	defer srv.Close()

	auth := AuthContext{
		UserKey: "sha-user-1",
		UserDir: filepath.Join(cfg.DataDir, "users", "sha-user-1"),
	}
	token := cfg.LocalWorkspaceToken
	h := httptest.NewRequest(http.MethodGet, "/studio-api/history", nil)
	h.Header.Set("Authorization", "Bearer "+token)
	rrInit := httptest.NewRecorder()
	srv.ServeHTTP(rrInit, h)
	if rrInit.Code != http.StatusOK {
		t.Fatalf("expected initial history 200, got %d: %s", rrInit.Code, rrInit.Body.String())
	}
	resolvedAuth, err := srv.authenticate(h)
	if err != nil {
		t.Fatalf("authenticate failed: %v", err)
	}
	auth = resolvedAuth
	if err := srv.store.EnsureUserDirs(auth.UserDir); err != nil {
		t.Fatalf("EnsureUserDirs failed: %v", err)
	}
	_ = srv.store.WriteJobs(auth.UserDir, []map[string]any{{
		"id":        "job-deadlock-1",
		"sessionId": "sess-1",
		"status":    "queued",
		"stage":     "queued",
		"mode":      "image",
		"route":     "generations",
	}})

	done := make(chan int, 1)
	go func() {
		delReq := httptest.NewRequest(http.MethodDelete, "/studio-api/generation-jobs/job-deadlock-1", nil)
		delReq.Header.Set("Authorization", "Bearer "+token)
		rrDel := httptest.NewRecorder()
		srv.ServeHTTP(rrDel, delReq)
		done <- rrDel.Code
	}()

	select {
	case code := <-done:
		if code != http.StatusOK {
			t.Fatalf("expected 200 deleting job, got %d", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("DELETE /studio-api/generation-jobs/{id} deadlocked")
	}

	// Verify user lock was released cleanly after DELETE.
	rrFollow := httptest.NewRecorder()
	srv.ServeHTTP(rrFollow, h)
	if rrFollow.Code != http.StatusOK {
		t.Fatalf("expected follow-up request 200 after job cancel, got %d", rrFollow.Code)
	}
}

func TestLocalWorkspaceTokenEnforcementAndStrictCORS(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.LocalWorkspaceToken = "desktop-local-secret-123456"
	cfg.AllowedOrigins = []string{"http://127.0.0.1:18787"}
	srv := NewServer(cfg)
	defer srv.Close()

	unauthReq := httptest.NewRequest(http.MethodGet, "/studio-api/history", nil)
	unauthReq.Header.Set("Authorization", "Bearer arbitrary-forged-token")
	rrUnauth := httptest.NewRecorder()
	srv.ServeHTTP(rrUnauth, unauthReq)
	if rrUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for mismatched local token, got %d", rrUnauth.Code)
	}

	badOriginReq := httptest.NewRequest(http.MethodGet, "/studio-api/health", nil)
	badOriginReq.Host = "127.0.0.1:18787"
	badOriginReq.Header.Set("Origin", "http://127.0.0.1:9999")
	rrBadOrigin := httptest.NewRecorder()
	srv.ServeHTTP(rrBadOrigin, badOriginReq)
	if rrBadOrigin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for arbitrary localhost port in local CORS, got %d", rrBadOrigin.Code)
	}
}

func TestRecoverInterruptedJobsOnStartup(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "standalone"
	cfg.CreditsEnabled = true
	userDir := filepath.Join(cfg.DataDir, "users", "u_u-recover-1")
	_ = os.MkdirAll(userDir, 0o700)
	jobsJSON := `[{"id":"job-queued-1","status":"queued","stage":"queued","billing":{"userId":"u-recover-1","amount":15,"status":"reserved"}}]`
	_ = os.WriteFile(filepath.Join(userDir, "jobs.json"), []byte(jobsJSON), 0o600)

	srv := NewServer(cfg)
	if srv.StartupError() != nil {
		t.Fatalf("NewServer failed: %v", srv.StartupError())
	}
	defer srv.Close()

	jobs, err := srv.store.ReadJobs(userDir)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("expected 1 recovered job, got %v err=%v", jobs, err)
	}
	if strField(jobs[0], "status") != "unknown" {
		t.Fatalf("expected interrupted job status unknown, got %v", jobs[0]["status"])
	}
	errObj, _ := jobs[0]["error"].(map[string]any)
	if strField(errObj, "code") != "INTERRUPTED_BY_RESTART" {
		t.Fatalf("expected INTERRUPTED_BY_RESTART error code, got %v", errObj)
	}
}

func TestPromptReverseRejectsSSRFImageURL(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.AllowPrivateProviderURLs = false
	srv := NewServer(cfg)
	defer srv.Close()

	body := strings.NewReader(`{"imageUrl":"http://127.0.0.1:8080/internal.png","apiKey":"k","gatewayBaseUrl":"https://api.openai.com/v1"}`)
	req := httptest.NewRequest(http.MethodPost, "/studio-api/prompt/reverse", body)
	req.Header.Set("Authorization", "Bearer local-1")
	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest || !strings.Contains(rr.Body.String(), "INVALID_IMAGE_URL") {
		t.Fatalf("expected 400 INVALID_IMAGE_URL for loopback reverse url, got %d %s", rr.Code, rr.Body.String())
	}
}

func TestStaticStudioAssetsImmutableCache(t *testing.T) {
	staticDir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(staticDir, "studio-assets"), 0o755)
	_ = os.WriteFile(filepath.Join(staticDir, "studio-assets", "app.js"), []byte("console.log(1);"), 0o644)

	cfg := newHardeningTestConfig(t)
	cfg.StaticDir = staticDir
	srv := NewServer(cfg)
	defer srv.Close()

	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/studio-assets/app.js", nil))
	if rr.Code != http.StatusOK || !strings.Contains(rr.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("expected immutable Cache-Control on /studio-assets/app.js, got %d cc=%q", rr.Code, rr.Header().Get("Cache-Control"))
	}
}

func TestBillingMaxCountAligned(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "standalone"
	cfg.CreditsEnabled = true
	srv := NewServer(cfg)
	defer srv.Close()

	user, err := srv.authStore.CreateUser("maxcount@example.com", "maxcount", "StrongPass123", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	sess, err := srv.authStore.CreateSessionForUser(user.ID)
	if err != nil {
		t.Fatalf("CreateSessionForUser failed: %v", err)
	}
	reqBody := strings.NewReader(`{"mode":"image","route":"generations","count":5,"apiKeySource":"legacy-env"}`)
	req := httptest.NewRequest(http.MethodPost, "/studio-api/generation-jobs", reqBody)
	req.Header.Set("Authorization", "Bearer "+sess.Token)
	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest && rr.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected rejection for count 5 when billing enabled or unconfigured, got %d %s", rr.Code, rr.Body.String())
	}
}

func TestReadLibraryStaticCacheAndInvalidation(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "standalone"
	thumbsDir := filepath.Join(cfg.LibraryAssetDirs[0], "thumbs")
	_ = os.MkdirAll(thumbsDir, 0o755)
	_ = os.WriteFile(filepath.Join(thumbsDir, "item1.webp"), []byte("webp"), 0o644)

	casesPath := filepath.Join(cfg.LibraryDir, "cases.json")
	_ = os.WriteFile(casesPath, []byte(`{"categories":["Poster"],"cases":[{"id":"static-1","title":"Initial","image":"./images/item1.png","category":"Poster"}]}`), 0o644)

	srv := NewServer(cfg)
	defer srv.Close()

	// Concurrent reads hit static cache cleanly and resolve thumbnail from index.
	errCh := make(chan error, 8)
	for i := 0; i < 8; i++ {
		go func() {
			_, payload, err := srv.store.ReadLibrary(nil)
			if err != nil {
				errCh <- err
				return
			}
			cases, _ := payload["cases"].([]map[string]any)
			if len(cases) != 1 || cases[0]["thumbnail"] != "/studio-api/library-assets/thumbs/item1.webp" {
				errCh <- os.ErrInvalid
				return
			}
			errCh <- nil
		}()
	}
	for i := 0; i < 8; i++ {
		if err := <-errCh; err != nil {
			t.Fatalf("concurrent ReadLibrary failed: %v", err)
		}
	}

	// Updating cases.json invalidates fingerprint and refreshes cached data.
	time.Sleep(15 * time.Millisecond)
	_ = os.WriteFile(casesPath, []byte(`{"categories":["Poster","Portrait"],"cases":[{"id":"static-1","title":"Updated","image":"./images/item1.png","category":"Poster"},{"id":"static-2","title":"Second","category":"Portrait"}]}`), 0o644)
	_, updatedPayload, err := srv.store.ReadLibrary(nil)
	if err != nil {
		t.Fatalf("ReadLibrary after update failed: %v", err)
	}
	updatedCases, _ := updatedPayload["cases"].([]map[string]any)
	if len(updatedCases) != 2 || updatedCases[0]["title"] != "Updated" {
		t.Fatalf("expected invalidated library cache with 2 cases, got %v", updatedCases)
	}

	// Dynamic community prompts remain live and user-isolated (never leaked via static cache).
	userADir := filepath.Join(cfg.DataDir, "users", "user-a")
	userBDir := filepath.Join(cfg.DataDir, "users", "user-b")
	if _, err := srv.store.WriteCommunityPrompts(userADir, []map[string]any{
		{"id": "share-11111111-1111-4111-8111-111111111111", "title": "Private", "prompt": "user a secret prompt"},
	}); err != nil {
		t.Fatalf("WriteCommunityPrompts failed: %v", err)
	}
	pubDir := srv.store.CommunityRoot()
	_ = os.MkdirAll(pubDir, 0o755)
	_ = os.WriteFile(filepath.Join(pubDir, "share-22222222-2222-4222-8222-222222222222.json"), []byte(`{"id":"share-22222222-2222-4222-8222-222222222222","title":"Public","prompt":"public prompt","visibility":"public"}`), 0o644)

	authA := &AuthContext{UserKey: "user-a", UserDir: userADir}
	authB := &AuthContext{UserKey: "user-b", UserDir: userBDir}

	_, userAPayload, err := srv.store.ReadLibrary(authA)
	if err != nil {
		t.Fatalf("ReadLibrary userA failed: %v", err)
	}
	userACases, _ := userAPayload["cases"].([]map[string]any)
	if len(userACases) != 4 {
		t.Fatalf("expected private + public + 2 static cases for owner user-a, got %d", len(userACases))
	}
	_, userBPayload, err := srv.store.ReadLibrary(authB)
	if err != nil {
		t.Fatalf("ReadLibrary userB failed: %v", err)
	}
	userBCases, _ := userBPayload["cases"].([]map[string]any)
	if len(userBCases) != 3 {
		t.Fatalf("expected 1 public + 2 static cases for user-b without leaking private prompt, got %d", len(userBCases))
	}
}

func TestHTMLSecurityHeadersCSPAndPermissionsPolicy(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	staticDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(staticDir, "studio.html"), []byte("<!doctype html><html><head></head><body>ok</body></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg.StaticDir = staticDir
	srv := NewServer(cfg)
	defer srv.Close()

	req := httptest.NewRequest(http.MethodGet, "/studio/", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for /studio/, got %d", rec.Code)
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'self'") || !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Fatalf("missing strict CSP header: %q", csp)
	}
	if pp := rec.Header().Get("Permissions-Policy"); !strings.Contains(pp, "camera=()") {
		t.Fatalf("missing Permissions-Policy header: %q", pp)
	}
	if xfo := rec.Header().Get("X-Frame-Options"); xfo != "DENY" {
		t.Fatalf("expected X-Frame-Options DENY, got %q", xfo)
	}
	if xcto := rec.Header().Get("X-Content-Type-Options"); xcto != "nosniff" {
		t.Fatalf("expected X-Content-Type-Options nosniff, got %q", xcto)
	}
}

func TestSanitizeSessionEnforcesMessageLimit(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "limit-test")
	msgs := make([]any, 0, 15)
	for i := 0; i < 15; i++ {
		msgs = append(msgs, map[string]any{
			"role":    "user",
			"content": string(rune('a' + i)),
			"api_key": "sk-" + "secret-value-1234567890",
		})
	}
	sanitized, err := store.SanitizeSession(AuthContext{UserDir: userDir}, map[string]any{
		"sessionId":         "desk-limit-1",
		"assistantMessages": msgs,
	})
	if err != nil {
		t.Fatalf("SanitizeSession failed: %v", err)
	}
	gotMsgs, ok := sanitized["assistantMessages"].([]any)
	if !ok {
		t.Fatalf("expected assistantMessages slice, got %T", sanitized["assistantMessages"])
	}
	if len(gotMsgs) != cfg.SessionMessageLimit {
		t.Fatalf("expected %d trimmed messages, got %d", cfg.SessionMessageLimit, len(gotMsgs))
	}
	first, _ := gotMsgs[0].(map[string]any)
	if first["content"] != "f" {
		t.Fatalf("expected oldest retained message 'f', got %v", first["content"])
	}
	if _, leaked := first["api_key"]; leaked {
		t.Fatalf("expected api_key to be stripped inside assistantMessages")
	}
}

func TestSanitizeSnakeCaseSecretsAndCommunityPrompt(t *testing.T) {
	raw := map[string]any{
		"api_key":        "sk-1",
		"access_token":   "tok-1",
		"refresh_token":  "ref-1",
		"client_secret":  "sec-1",
		"x-goog-api-key": "goog-1",
		"token":          "tok-2",
		"safeField":      "keep-me",
	}
	cleaned := sanitizeMapSecrets(raw)
	for _, k := range []string{"api_key", "access_token", "refresh_token", "client_secret", "x-goog-api-key", "token"} {
		if _, exists := cleaned[k]; exists {
			t.Fatalf("expected sensitive key %q to be stripped", k)
		}
	}
	if cleaned["safeField"] != "keep-me" {
		t.Fatalf("expected safeField preserved, got %v", cleaned["safeField"])
	}

	promptItem := SanitizeCommunityPrompt(map[string]any{
		"title":  "Demo",
		"prompt": "sunlit ceramic vase",
		"generation": map[string]any{
			"model":        "gpt-image-2",
			"api_key":      "sk-nested-leak",
			"access_token": "tok-nested-leak",
		},
	})
	gen, _ := promptItem["generation"].(map[string]any)
	if gen["model"] != "gpt-image-2" {
		t.Fatalf("expected safe generation.model preserved, got %v", gen)
	}
	if _, leaked := gen["api_key"]; leaked {
		t.Fatalf("expected nested generation.api_key stripped")
	}
	if _, leaked := gen["access_token"]; leaked {
		t.Fatalf("expected nested generation.access_token stripped")
	}
}

func TestLocalAuthModeCORSBlocksExternalOrigins(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.AllowedOrigins = []string{"https://trusted.example.com"}
	srv := NewServer(cfg)
	defer srv.Close()

	// Simulated DNS Rebinding: Host matches Origin, but external non-loopback host must be blocked in local mode.
	rebindReq := httptest.NewRequest(http.MethodPost, "/studio-api/session", bytes.NewReader([]byte(`{}`)))
	rebindReq.Host = "evil-rebind.example.com:8787"
	rebindReq.Header.Set("Origin", "http://evil-rebind.example.com:8787")
	rebindRec := httptest.NewRecorder()
	srv.ServeHTTP(rebindRec, rebindReq)
	if rebindRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-loopback DNS rebinding origin in local mode, got %d", rebindRec.Code)
	}

	// Loopback origin must be allowed.
	localReq := httptest.NewRequest(http.MethodOptions, "/studio-api/session", nil)
	localReq.Host = "127.0.0.1:8787"
	localReq.Header.Set("Origin", "http://127.0.0.1:8787")
	localRec := httptest.NewRecorder()
	srv.ServeHTTP(localRec, localReq)
	if localRec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 for loopback preflight in local mode, got %d", localRec.Code)
	}
}

func TestStoreResultURLRejectsDangerousSchemes(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "scheme-test")

	if got, err := store.StoreResultURL(userDir, "rec-1", "javascript:alert(1)", 0); err != nil || got != "" {
		t.Fatalf("expected javascript URL rejected cleanly, got %q err=%v", got, err)
	}
	if got, err := store.StoreResultURL(userDir, "rec-1", "file:///etc/passwd", 0); err != nil || got != "" {
		t.Fatalf("expected file URL rejected cleanly, got %q err=%v", got, err)
	}
	if got, err := store.StoreResultURL(userDir, "rec-1", "https://cdn.example.com/a.png", 0); err != nil || got != "https://cdn.example.com/a.png" {
		t.Fatalf("expected https URL preserved, got %q err=%v", got, err)
	}
}

func TestGenerationJobRejectsPrivateProviderURLBeforeEnqueue(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.LocalWorkspaceToken = "hardening-local-token"
	cfg.AllowPrivateProviderURLs = false
	srv := NewServer(cfg)
	defer srv.Close()

	body := []byte(`{"prompt":"test","gatewayBaseUrl":"http://169.254.169.254/v1","apiKey":"sk-test-token","request":{"prompt":"test","providerId":"openai-compatible","model":"gpt-image-2"}}`)
	req := httptest.NewRequest(http.MethodPost, "/studio-api/generation-jobs", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+cfg.LocalWorkspaceToken)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 INVALID_PROVIDER_URL when enqueueing metadata IP, got %d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "INVALID_PROVIDER_URL") {
		t.Fatalf("expected INVALID_PROVIDER_URL error code, got %s", rec.Body.String())
	}
}

func TestHealthProbe503WhenStorageUnhealthyAndAdminHiddenOutsideStandalone(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.LocalWorkspaceToken = "local-health-tok"
	srv := NewServer(cfg)
	defer srv.Close()

	// Remove DataDir to simulate unmounted volume.
	if err := os.RemoveAll(cfg.DataDir); err != nil {
		t.Fatalf("remove data dir failed: %v", err)
	}
	req := httptest.NewRequest(http.MethodGet, "/studio-api/health", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "STORAGE_UNHEALTHY") {
		t.Fatalf("expected 503 STORAGE_UNHEALTHY when DataDir missing, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Verify admin.html is blocked outside standalone mode.
	cfg2 := newHardeningTestConfig(t)
	staticDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(staticDir, "admin.html"), []byte("<h1>admin</h1>"), 0o644)
	_ = os.WriteFile(filepath.Join(staticDir, "studio.html"), []byte("<h1>studio</h1>"), 0o644)
	cfg2.AuthMode = "local"
	cfg2.StaticDir = staticDir
	srv2 := NewServer(cfg2)
	defer srv2.Close()

	adminReq := httptest.NewRequest(http.MethodGet, "/admin.html", nil)
	adminRec := httptest.NewRecorder()
	srv2.ServeHTTP(adminRec, adminReq)
	if adminRec.Code != http.StatusNotFound {
		t.Fatalf("expected admin.html 404 in local mode, got %d", adminRec.Code)
	}
}

func TestBeginShutdownUnblocksActiveSSEImmediately(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.LocalWorkspaceToken = "sse-shutdown-tok"
	srv := NewServer(cfg)
	defer srv.Close()

	ts := httptest.NewServer(srv)
	defer ts.Close()

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/studio-api/generation-jobs/stream", nil)
	req.Header.Set("Authorization", "Bearer "+cfg.LocalWorkspaceToken)
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatalf("SSE dial failed: %v", err)
	}
	defer resp.Body.Close()

	done := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.Discard, resp.Body)
		close(done)
	}()

	time.Sleep(30 * time.Millisecond)
	srv.BeginShutdown()

	select {
	case <-done:
	case <-time.After(1500 * time.Millisecond):
		t.Fatalf("BeginShutdown did not terminate active SSE stream promptly")
	}
}

func TestWriteMultipartFileSanitizesFilenameAndWriteRecordsPrunesOrphans(t *testing.T) {
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	writeMultipartFile(mw, "image", "evil\"\r\nX-Inject: 1.png", "image/png", []byte("pngdata"))
	_ = mw.Close()
	body := buf.String()
	if strings.Contains(body, "X-Inject:") && !strings.Contains(body, `\"X-Inject:`) {
		t.Fatalf("unexpected raw header injection in multipart payload: %q", body)
	}

	cfg := newHardeningTestConfig(t)
	cfg.HistoryLimit = 1
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "prune-test")
	oldID := "rec_old_orphan_001"
	newID := "rec_keep_active_002"
	if _, err := store.WriteAssetBuffer(userDir, oldID, []byte("old"), "image/png", 0); err != nil {
		t.Fatalf("write old asset failed: %v", err)
	}
	if _, err := store.WriteAssetBuffer(userDir, newID, []byte("new"), "image/png", 0); err != nil {
		t.Fatalf("write new asset failed: %v", err)
	}
	if err := store.WriteRecords(userDir, []map[string]any{{"id": newID}, {"id": oldID}}); err != nil {
		t.Fatalf("WriteRecords failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(userDir, "assets", oldID)); !os.IsNotExist(err) {
		t.Fatalf("expected dropped orphan asset directory removed, stat err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(userDir, "assets", newID)); err != nil {
		t.Fatalf("expected retained asset directory intact, stat err=%v", err)
	}
}

func TestPersistImageItemEnforcesMaxImageBytesAndMagicHeader(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.MaxImageBytes = 64
	store := NewUserStore(cfg)
	gm := NewGenerationManager(cfg, store, nil)
	userDir := filepath.Join(cfg.DataDir, "users", "img-guard-test")
	auth := AuthContext{UserDir: userDir, UserKey: "img-guard"}
	rt := jobRuntime{}

	oversized := append([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}, bytes.Repeat([]byte{'A'}, 80)...)
	_, err := gm.persistImageItem(t.Context(), auth, "rec_oversize", map[string]any{
		"b64_json": base64.StdEncoding.EncodeToString(oversized),
	}, 0, "png", rt)
	if err == nil || !strings.Contains(err.Error(), "IMAGE_ASSET_TOO_LARGE") {
		t.Fatalf("expected IMAGE_ASSET_TOO_LARGE for oversized b64_json, got %v", err)
	}

	_, err = gm.persistImageItem(t.Context(), auth, "rec_bad_magic", map[string]any{
		"b64_json": base64.StdEncoding.EncodeToString([]byte("<html>not-an-image</html>")),
	}, 0, "png", rt)
	if err == nil || !strings.Contains(err.Error(), "INVALID_BASE64_IMAGE") {
		t.Fatalf("expected INVALID_BASE64_IMAGE for non-image header, got %v", err)
	}

	validPNG, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=")
	cfg.MaxImageBytes = 1024
	gm2 := NewGenerationManager(cfg, store, nil)
	stored, err := gm2.persistImageItem(t.Context(), auth, "rec_valid_png", map[string]any{
		"b64_json": base64.StdEncoding.EncodeToString(validPNG),
	}, 0, "png", rt)
	if err != nil || stored == "" {
		t.Fatalf("expected valid PNG persisted, got stored=%q err=%v", stored, err)
	}
}

func TestPersistMediaRejectsSpoofedHTTPAndDataURLAndRedirects(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.MaxImageBytes = 4096
	cfg.MaxVideoBytes = 4096
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "media-guard-test")
	auth := AuthContext{UserDir: userDir, UserKey: "media-guard"}
	rt := jobRuntime{GatewayBaseURL: "https://gateway.example.com", APIKey: "sk-test"}

	// Spoofed data: URL carrying HTML payload should be rejected by magic-header verification
	badDataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("<html>spoofed</html>"))
	if out, err := store.StoreResultURL(userDir, "rec_bad_dataurl", badDataURL, 0); err == nil && out != "" {
		t.Fatalf("expected StoreResultURL to reject HTML disguised as data:image/png, got %q", out)
	}

	// Mismatched declared vs magic MIME in data: URL should also be rejected
	mismatchDataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 'J', 'F', 'I', 'F'})
	if out, err := store.StoreResultURL(userDir, "rec_mismatch_dataurl", mismatchDataURL, 0); err == nil && out != "" {
		t.Fatalf("expected StoreResultURL to reject JPEG bytes labeled as data:image/png, got %q", out)
	}

	// Oversized data: URL rejected before allocation/persistence
	hugeDataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{'A'}, 5000))
	if out, err := store.StoreResultURL(userDir, "rec_huge_dataurl", hugeDataURL, 0); err == nil && out != "" {
		t.Fatalf("expected StoreResultURL to reject oversized data URL, got %q", out)
	}

	// Default config blocks loopback outbound fetches (SSRF guard)
	gmStrict := NewGenerationManager(cfg, store, nil)
	if _, err := gmStrict.persistImageItem(t.Context(), auth, "rec_ssrf_loopback", map[string]any{
		"url": "http://127.0.0.1:8080/secret.png",
	}, 0, "png", rt); err == nil || !strings.Contains(err.Error(), "IMAGE_URL_NOT_ALLOWED") {
		t.Fatalf("expected IMAGE_URL_NOT_ALLOWED for loopback URL, got %v", err)
	}

	// Local test server with AllowPrivateProviderURLs=true to exercise Content-Type spoofing, 302 redirect refusal, and video magic bytes
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/spoof.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("<html>not actually png</html>"))
		case "/mismatch.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 'J', 'F', 'I', 'F'})
		case "/redirect.png":
			http.Redirect(w, r, "/spoof.png", http.StatusFound)
		case "/spoof.mp4":
			w.Header().Set("Content-Type", "video/mp4")
			_, _ = w.Write([]byte("<html>not actually video</html>"))
		case "/matroska.webm":
			w.Header().Set("Content-Type", "video/webm")
			_, _ = w.Write([]byte{0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x88, 'm', 'a', 't', 'r', 'o', 's', 'k', 'a'})
		case "/spoof_ebml.webm":
			w.Header().Set("Content-Type", "video/webm")
			_, _ = w.Write([]byte{0x1A, 0x45, 0xDF, 0xA3, 'w', 'e', 'b', 'm', 0x42, 0x82, 0x88, 'm', 'a', 't', 'r', 'o', 's', 'k', 'a'})
		case "/valid.webm":
			w.Header().Set("Content-Type", "video/webm")
			_, _ = w.Write([]byte{0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, 'w', 'e', 'b', 'm'})
		case "/valid.mp4":
			w.Header().Set("Content-Type", "video/mp4")
			_, _ = w.Write([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0x00, 0x00, 0x02, 0x00})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfgAllowed := cfg
	cfgAllowed.AllowPrivateProviderURLs = true
	gmAllowed := NewGenerationManager(cfgAllowed, store, nil)

	if _, err := gmAllowed.persistImageItem(t.Context(), auth, "rec_spoof_http", map[string]any{
		"url": srv.URL + "/spoof.png",
	}, 0, "png", rt); err == nil || !strings.Contains(err.Error(), "IMAGE_PERSIST_FAILED") {
		t.Fatalf("expected IMAGE_PERSIST_FAILED for spoofed HTTP image, got %v", err)
	}

	if _, err := gmAllowed.persistImageItem(t.Context(), auth, "rec_mismatch_http", map[string]any{
		"url": srv.URL + "/mismatch.png",
	}, 0, "png", rt); err == nil || !strings.Contains(err.Error(), "IMAGE_PERSIST_FAILED") {
		t.Fatalf("expected IMAGE_PERSIST_FAILED for HTTP Content-Type/magic mismatch, got %v", err)
	}

	if _, err := gmAllowed.persistImageItem(t.Context(), auth, "rec_redirect_http", map[string]any{
		"url": srv.URL + "/redirect.png",
	}, 0, "png", rt); err == nil || !strings.Contains(err.Error(), "IMAGE_PERSIST_FAILED") {
		t.Fatalf("expected IMAGE_PERSIST_FAILED when redirect is refused, got %v", err)
	}

	if _, _, _, err := gmAllowed.persistVideoResult(t.Context(), auth, "job_spoof_video", "task1", srv.URL+"/spoof.mp4", "", jobRuntime{GatewayBaseURL: srv.URL}); err == nil || !strings.Contains(err.Error(), "INVALID_VIDEO_MEDIA") {
		t.Fatalf("expected INVALID_VIDEO_MEDIA for spoofed video payload, got %v", err)
	}

	if _, _, _, err := gmAllowed.persistVideoResult(t.Context(), auth, "job_spoof_mkv", "task1b", srv.URL+"/matroska.webm", "", jobRuntime{GatewayBaseURL: srv.URL}); err == nil || !strings.Contains(err.Error(), "INVALID_VIDEO_MEDIA") {
		t.Fatalf("expected INVALID_VIDEO_MEDIA for matroska container labeled webm, got %v", err)
	}

	if _, _, _, err := gmAllowed.persistVideoResult(t.Context(), auth, "job_spoof_ebml", "task1b2", srv.URL+"/spoof_ebml.webm", "", jobRuntime{GatewayBaseURL: srv.URL}); err == nil || !strings.Contains(err.Error(), "INVALID_VIDEO_MEDIA") {
		t.Fatalf("expected INVALID_VIDEO_MEDIA when matroska header smuggles webm bytes, got %v", err)
	}

	webmURLs, _, _, err := gmAllowed.persistVideoResult(t.Context(), auth, "job_valid_webm", "task1c", srv.URL+"/valid.webm", "", jobRuntime{GatewayBaseURL: srv.URL})
	if err != nil || len(webmURLs) != 1 || !strings.HasSuffix(webmURLs[0], ".webm") {
		t.Fatalf("expected valid WebM persisted, got urls=%v err=%v", webmURLs, err)
	}

	urls, _, _, err := gmAllowed.persistVideoResult(t.Context(), auth, "job_valid_video", "task2", srv.URL+"/valid.mp4", "", jobRuntime{GatewayBaseURL: srv.URL})
	if err != nil || len(urls) != 1 || !strings.HasSuffix(urls[0], ".mp4") {
		t.Fatalf("expected valid MP4 persisted, got urls=%v err=%v", urls, err)
	}

	// Verify server-side redactSecret covers parity patterns with frontend sanitizeErrorDisplay
	raw := "Bearer s1 Bearer tok.abc== Basic dXNlcjpwYXNz== sk-secret123456 AIzaSyD1234567890abcdef x-goog-api-key 'goog-space' x-goog-api-key: goog-val https://e.co/v1?key=q1&refresh_token=rt1&client_secret=cs1&password=pw1"
	redacted := redactSecret(raw)
	for _, leaked := range []string{"s1", "tok.abc", "dXNlcjpwYXNz", "==", "sk-secret123456", "AIzaSyD", "goog-space", "goog-val", "q1", "rt1", "cs1", "pw1"} {
		if strings.Contains(redacted, leaked) {
			t.Fatalf("expected %q redacted from %q", leaked, redacted)
		}
	}
}

func TestIsValidReverseImageInputVerifiesMagicHeaders(t *testing.T) {
	validPNG := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00})
	validGIF := "data:image/gif;base64," + base64.StdEncoding.EncodeToString([]byte("GIF89a\x01\x00"))
	spoofPNG := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("<html>no</html>"))
	spoofGIF := "data:image/gif;base64," + base64.StdEncoding.EncodeToString([]byte("notgif"))
	if !isValidReverseImageInput(validPNG, 1024, false) {
		t.Fatal("expected valid PNG data URL to pass reverse image check")
	}
	if !isValidReverseImageInput(validGIF, 1024, false) {
		t.Fatal("expected valid GIF data URL to pass reverse image check")
	}
	if isValidReverseImageInput(spoofPNG, 1024, false) || isValidReverseImageInput(spoofGIF, 1024, false) {
		t.Fatal("expected spoofed PNG/GIF payloads to be rejected")
	}
}

func TestRecoverInterruptedJobsReconcilesHalfCommittedReservation(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	authStore, err := sqliteauth.Open(sqliteauth.StoreOptions{
		DatabasePath:       filepath.Join(cfg.DataDir, "auth.sqlite"),
		PasswordIterations: 100000,
	})
	if err != nil {
		t.Fatalf("sqliteauth.Open failed: %v", err)
	}
	defer authStore.Close()

	user, err := authStore.CreateUser("crash@example.com", "crashuser", "crash-pass-12345", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	if _, err := authStore.AdjustCredits(user.ID, 50, "seed", "seed-crash-test"); err != nil {
		t.Fatalf("AdjustCredits failed: %v", err)
	}
	if _, err := authStore.ReserveCredits(user.ID, 15, "generation:job_half_committed", map[string]any{"jobId": "job_half_committed"}, false); err != nil {
		t.Fatalf("ReserveCredits failed: %v", err)
	}

	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", user.ID)
	if err := os.MkdirAll(userDir, 0o700); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	if err := store.WriteJobs(userDir, []map[string]any{
		{
			"id":     "job_half_committed",
			"status": "queued",
			"billing": map[string]any{
				"userId":          user.ID,
				"amount":          15,
				"status":          "reserving",
				"chargeReference": "generation:job_half_committed",
				"refundReference": "generation-refund:job_half_committed",
			},
		},
		{
			"id":     "job_never_reserved",
			"status": "queued",
			"billing": map[string]any{
				"userId":          user.ID,
				"amount":          20,
				"status":          "reserving",
				"chargeReference": "generation:job_never_reserved",
				"refundReference": "generation-refund:job_never_reserved",
			},
		},
	}); err != nil {
		t.Fatalf("WriteJobs failed: %v", err)
	}

	gm := NewGenerationManager(cfg, store, authStore)
	gm.RecoverInterruptedJobs()

	summary, err := authStore.GetCreditSummary(user.ID)
	if err != nil {
		t.Fatalf("GetCreditSummary failed: %v", err)
	}
	if summary.Balance != 50 {
		t.Fatalf("expected exact restored balance 50 (15 refunded, 0 phantom refund), got %+v", summary)
	}
}

func TestDetectSupportedVideoMIMETLVAndMP4BrandGuards(t *testing.T) {
	// Valid WebM whose preceding EBMLVersion/Padding sub-element contains raw 0x42 0x82 bytes inside payload
	validWebM := []byte{
		0x1A, 0x45, 0xDF, 0xA3, // EBML Header ID
		0x90,                   // EBML Header size = 16 bytes
		0x42, 0xF2, 0x84,       // Void / sub-element ID (2B) + size 4
		0x42, 0x82, 0x03, 0x6D, // Payload coincidentally containing 0x42 0x82!
		0x42, 0x82, 0x84,       // Real DocType ID (0x42 0x82) + VINT size 4
		'w', 'e', 'b', 'm',     // "webm"
	}
	if mime, ok := detectSupportedVideoMIME(validWebM); !ok || mime != "video/webm" {
		t.Fatalf("expected valid WebM with 0x4282 payload noise to succeed via TLV traversal, got (%q, %v)", mime, ok)
	}

	// HEIC image masquerading via ftyp box must be rejected
	heicBytes := append([]byte{0x00, 0x00, 0x00, 0x18}, []byte("ftypheic00000000")...)
	if mime, ok := detectSupportedVideoMIME(heicBytes); ok {
		t.Fatalf("expected ftypheic image container to be rejected, got (%q, %v)", mime, ok)
	}
}

func TestStoreSharedResultURLBlocksPrivateSSRFTargets(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "share-ssrf-test")
	if _, err := store.StoreSharedResultURL(userDir, "share-11111111-1111-4111-8111-111111111111", "http://127.0.0.1:8080/internal.png"); err == nil {
		t.Fatalf("expected StoreSharedResultURL to reject loopback URL")
	}
	if _, err := store.StoreSharedResultURL(userDir, "share-11111111-1111-4111-8111-111111111111", "http://169.254.169.254/latest/meta-data/"); err == nil {
		t.Fatalf("expected StoreSharedResultURL to reject cloud metadata URL")
	}
	if got, err := store.StoreSharedResultURL(userDir, "share-11111111-1111-4111-8111-111111111111", "https://cdn.example.com/public.png"); err != nil || got != "https://cdn.example.com/public.png" {
		t.Fatalf("expected public HTTPS URL to remain allowed, got (%q, %v)", got, err)
	}
}

func TestLocalLoopbackModeBindsSingleCanonicalWorkspaceDir(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.Host = "127.0.0.1"
	cfg.LocalWorkspaceToken = ""
	srv := NewServer(cfg)
	t.Cleanup(func() { _ = srv.Close() })

	req1, _ := http.NewRequest(http.MethodGet, "http://127.0.0.1/studio-api/history", nil)
	req1.Header.Set("Authorization", "Bearer arbitrary-token-alpha")
	req2, _ := http.NewRequest(http.MethodGet, "http://127.0.0.1/studio-api/history", nil)
	req2.Header.Set("Authorization", "Bearer arbitrary-token-beta")

	a1, err1 := srv.authenticate(req1)
	a2, err2 := srv.authenticate(req2)
	if err1 != nil || err2 != nil {
		t.Fatalf("unexpected resolveAuth errors: %v / %v", err1, err2)
	}
	if a1.UserKey != a2.UserKey || a1.UserDir != a2.UserDir {
		t.Fatalf("expected loopback local mode without token to map to one canonical workspace, got %q vs %q", a1.UserDir, a2.UserDir)
	}
}

func TestRecoverInterruptedJobsReconcilesPendingRefundOnCanceledJob(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	authStore, err := sqliteauth.Open(sqliteauth.StoreOptions{
		DatabasePath:       filepath.Join(cfg.DataDir, "auth.sqlite"),
		PasswordIterations: 100000,
	})
	if err != nil {
		t.Fatalf("sqliteauth.Open failed: %v", err)
	}
	defer authStore.Close()

	user, err := authStore.CreateUser("refundpending@example.com", "refundpending", "refund-pass-12345", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	if _, err := authStore.AdjustCredits(user.ID, 40, "seed", "seed-pending-refund"); err != nil {
		t.Fatalf("AdjustCredits failed: %v", err)
	}
	if _, err := authStore.ReserveCredits(user.ID, 12, "generation:job_canceled_pending", map[string]any{"jobId": "job_canceled_pending"}, false); err != nil {
		t.Fatalf("ReserveCredits failed: %v", err)
	}

	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", user.ID)
	if err := os.MkdirAll(userDir, 0o700); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	if err := store.WriteJobs(userDir, []map[string]any{
		{
			"id":     "job_canceled_pending",
			"status": "canceled",
			"billing": map[string]any{
				"userId":          user.ID,
				"amount":          12,
				"status":          "reserved",
				"refundPending":   true,
				"chargeReference": "generation:job_canceled_pending",
				"refundReference": "generation-refund:job_canceled_pending",
			},
		},
	}); err != nil {
		t.Fatalf("WriteJobs failed: %v", err)
	}

	gm := NewGenerationManager(cfg, store, authStore)
	gm.RecoverInterruptedJobs()

	summary, err := authStore.GetCreditSummary(user.ID)
	if err != nil {
		t.Fatalf("GetCreditSummary failed: %v", err)
	}
	if summary.Balance != 40 {
		t.Fatalf("expected reconciled balance 40, got %+v", summary)
	}
	jobs, err := store.ReadJobs(userDir)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("ReadJobs failed: %v", err)
	}
	billing, _ := jobs[0]["billing"].(map[string]any)
	if billing["status"] != "refunded" {
		t.Fatalf("expected job billing status refunded, got %+v", billing)
	}
	if _, stillPending := billing["refundPending"]; stillPending {
		t.Fatalf("expected refundPending marker cleared after reconciliation")
	}
}

func TestRecoverInterruptedJobsReconcilesPendingRefundOnFailedJob(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	authStore, err := sqliteauth.Open(sqliteauth.StoreOptions{
		DatabasePath:       filepath.Join(cfg.DataDir, "auth.sqlite"),
		PasswordIterations: 100000,
	})
	if err != nil {
		t.Fatalf("sqliteauth.Open failed: %v", err)
	}
	defer authStore.Close()

	user, err := authStore.CreateUser("failedrefund@example.com", "failedrefund", "refund-pass-12345", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	if _, err := authStore.AdjustCredits(user.ID, 30, "seed", "seed-failed-refund"); err != nil {
		t.Fatalf("AdjustCredits failed: %v", err)
	}
	if _, err := authStore.ReserveCredits(user.ID, 10, "generation:job_failed_pending", map[string]any{"jobId": "job_failed_pending"}, false); err != nil {
		t.Fatalf("ReserveCredits failed: %v", err)
	}

	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", user.ID)
	_ = os.MkdirAll(userDir, 0o700)
	if err := store.WriteJobs(userDir, []map[string]any{
		{
			"id":     "job_failed_pending",
			"status": "failed",
			"billing": map[string]any{
				"userId":          user.ID,
				"amount":          10,
				"status":          "reserved",
				"refundPending":   true,
				"chargeReference": "generation:job_failed_pending",
				"refundReference": "generation-refund:job_failed_pending",
			},
		},
	}); err != nil {
		t.Fatalf("WriteJobs failed: %v", err)
	}

	gm := NewGenerationManager(cfg, store, authStore)
	gm.RecoverInterruptedJobs()

	summary, err := authStore.GetCreditSummary(user.ID)
	if err != nil || summary.Balance != 30 {
		t.Fatalf("expected reconciled balance 30 on failed job, got %+v err=%v", summary, err)
	}
	jobs, _ := store.ReadJobs(userDir)
	billing, _ := jobs[0]["billing"].(map[string]any)
	if billing["status"] != "refunded" {
		t.Fatalf("expected failed job billing status refunded, got %+v", billing)
	}
	if _, stillPending := billing["refundPending"]; stillPending {
		t.Fatalf("expected refundPending marker cleared on failed job")
	}
}

func TestConcurrentJobCreationPreservesAllJobsAndCredits(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "standalone"
	cfg.CreditsEnabled = true
	cfg.AllowPrivateProviderURLs = true
	srv := NewServer(cfg)
	defer srv.Close()

	releaseUpstream := make(chan struct{})
	var releaseOnce sync.Once
	closeUpstream := func() {
		releaseOnce.Do(func() { close(releaseUpstream) })
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-releaseUpstream:
		case <-r.Context().Done():
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer upstream.Close()
	defer closeUpstream()

	user, err := srv.authStore.CreateUser("concurrentjobs@example.com", "concurrentjobs", "StrongPass123", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	if _, err := srv.authStore.AdjustCredits(user.ID, 100, "seed", "seed-concurrent-jobs"); err != nil {
		t.Fatalf("AdjustCredits failed: %v", err)
	}
	sess, err := srv.authStore.CreateSessionForUser(user.ID)
	if err != nil {
		t.Fatalf("CreateSessionForUser failed: %v", err)
	}

	const workers = 8
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			payload := strings.NewReader(fmt.Sprintf(
				`{"mode":"image","route":"generations","count":1,"apiKeySource":"manual","apiKey":"sk-test-key","gatewayBaseUrl":%q,"model":"gpt-image-2","prompt":"concurrent prompt %c","sessionId":"sess-conc"}`,
				upstream.URL+"/v1",
				'A'+idx,
			))
			req := httptest.NewRequest(http.MethodPost, "/studio-api/generation-jobs", payload)
			req.Header.Set("Authorization", "Bearer "+sess.Token)
			rr := httptest.NewRecorder()
			srv.ServeHTTP(rr, req)
			if rr.Code != http.StatusAccepted {
				errs <- fmt.Errorf("worker %d status=%d body=%s", idx, rr.Code, rr.Body.String())
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatalf("unexpected non-202 response during concurrent job creation: %v", e)
		}
	}

	userDir := filepath.Join(cfg.DataDir, "users", user.ID)
	jobs, err := srv.store.ReadJobs(userDir)
	if err != nil || len(jobs) != workers {
		t.Fatalf("expected %d jobs preserved without RMW loss, got %d err=%v", workers, len(jobs), err)
	}
	sum, err := srv.authStore.GetCreditSummary(user.ID)
	if err != nil || sum.Balance >= 100 {
		t.Fatalf("expected credits reserved for all %d concurrent jobs, got %+v err=%v", workers, sum, err)
	}
	closeUpstream()
}

func TestDetectSupportedVideoMIMEEnforcesMP4BoundsAndBrands(t *testing.T) {
	if _, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x08, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 0, 0}); ok {
		t.Fatal("expected undersized ftyp boxSize < 16 to be rejected")
	}
	if _, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'e', 'v', 'i', 'l', 0, 0, 0, 0}); ok {
		t.Fatal("expected unknown non-video MP4 brand to be rejected")
	}
	if _, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 0x02, 0x00, 'a', 'v', 'i', 'f', 'm', 'p', '4', '1'}); ok {
		t.Fatal("expected compatible image brand avif to be rejected")
	}
	if mime, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0, 0, 0x02, 0x00, 'i', 's', 'o', '2', 'm', 'p', '4', '1'}); !ok || mime != "video/mp4" {
		t.Fatalf("expected valid mp4 ftyp box to pass, got mime=%q ok=%v", mime, ok)
	}
	if _, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x01, 'f', 't', 'y', 'p', 0, 0, 0, 0, 0, 0, 0, 0x20, 'a', 'v', 'i', 'f', 0, 0, 0, 0, 'm', 'p', '4', '1'}); ok {
		t.Fatal("expected 64-bit largesize box with avif major brand to be rejected")
	}
	if mime, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x01, 'f', 't', 'y', 'p', 0, 0, 0, 0, 0, 0, 0, 0x20, 'i', 's', 'o', 'm', 0, 0, 0x02, 0x00, 'i', 's', 'o', '2', 'm', 'p', '4', '1'}); !ok || mime != "video/mp4" {
		t.Fatalf("expected valid 64-bit largesize mp4 ftyp box to pass, got mime=%q ok=%v", mime, ok)
	}
	if _, ok := detectSupportedVideoMIME([]byte{0x00, 0x00, 0x00, 0x01, 'f', 't', 'y', 'p', 0, 0, 0, 0, 0, 0, 0, 0x10, 'i', 's', 'o', 'm', 0, 0, 0, 0, 'm', 'p', '4', '1'}); ok {
		t.Fatal("expected 64-bit largesize < 24 to be rejected")
	}
	// Truncate boxEnd to largeSize (28) so subsequent mdat bytes containing "avif" are ignored.
	ftypPlusMdat := []byte{
		0x00, 0x00, 0x00, 0x01, 'f', 't', 'y', 'p', 0, 0, 0, 0, 0, 0, 0, 28, 'i', 's', 'o', 'm', 0, 0, 0x02, 0x00, 'm', 'p', '4', '1',
		'a', 'v', 'i', 'f',
	}
	if mime, ok := detectSupportedVideoMIME(ftypPlusMdat); !ok || mime != "video/mp4" {
		t.Fatalf("expected 64-bit largesize=28 box to stop scanning before mdat bytes, got mime=%q ok=%v", mime, ok)
	}
	// Unknown majorBrand followed by "isom" after boxEnd must NOT pass.
	badBrandMdat := []byte{
		0x00, 0x00, 0x00, 0x01, 'f', 't', 'y', 'p', 0, 0, 0, 0, 0, 0, 0, 28, 'e', 'v', 'i', 'l', 0, 0, 0, 0, 'n', 'o', 'n', 'e',
		'i', 's', 'o', 'm',
	}
	if _, ok := detectSupportedVideoMIME(badBrandMdat); ok {
		t.Fatal("expected unknown majorBrand followed by mdat isom beyond largeSize to be rejected")
	}
}

func TestContainerLocalModeLoopbackGuardAndPersistentToken(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.Host = "0.0.0.0"
	cfg.AllowedOrigins = []string{"http://localhost:8080", "http://127.0.0.1:8080"}
	srv := NewServer(cfg)
	defer srv.Close()

	// 1. Docker bridge private IP + loopback Host succeeds zero-config.
	okReq := httptest.NewRequest(http.MethodGet, "/studio-api/history", nil)
	okReq.RemoteAddr = "172.17.0.1:45678"
	okReq.Host = "localhost:8080"
	okReq.Header.Set("Authorization", "Bearer local-browser-client")
	okRec := httptest.NewRecorder()
	srv.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected Docker bridge loopback request to succeed zero-config, got %d body=%s", okRec.Code, okRec.Body.String())
	}

	// 2. Public IP without token is blocked.
	pubReq := httptest.NewRequest(http.MethodGet, "/studio-api/history", nil)
	pubReq.RemoteAddr = "203.0.113.10:12345"
	pubReq.Host = "localhost:8080"
	pubReq.Header.Set("Authorization", "Bearer local-browser-client")
	pubRec := httptest.NewRecorder()
	srv.ServeHTTP(pubRec, pubReq)
	if pubRec.Code != http.StatusUnauthorized || !strings.Contains(pubRec.Body.String(), "WORKSPACE_TOKEN_REQUIRED") {
		t.Fatalf("expected public peer in container local mode to be blocked with 401 WORKSPACE_TOKEN_REQUIRED, got %d body=%s", pubRec.Code, pubRec.Body.String())
	}

	// 3. DNS Rebinding non-loopback Host from private peer is blocked.
	rebindReq := httptest.NewRequest(http.MethodGet, "/studio-api/history", nil)
	rebindReq.RemoteAddr = "172.17.0.1:45678"
	rebindReq.Host = "evil.example.com:8080"
	rebindReq.Header.Set("Authorization", "Bearer local-browser-client")
	rebindRec := httptest.NewRecorder()
	srv.ServeHTTP(rebindRec, rebindReq)
	if rebindRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected non-loopback Host header to be blocked with 401, got %d", rebindRec.Code)
	}

	// 4. Non-loopback AllowedOrigins persists .local-workspace-token across restarts.
	cfgPublic := newHardeningTestConfig(t)
	cfgPublic.AuthMode = "local"
	cfgPublic.Host = "0.0.0.0"
	cfgPublic.AllowedOrigins = []string{"https://studio.example.com"}
	srvPub1 := NewServer(cfgPublic)
	tokenPath := filepath.Join(cfgPublic.DataDir, ".local-workspace-token")
	tokenBytes, err := os.ReadFile(tokenPath)
	if err != nil {
		srvPub1.Close()
		t.Fatalf("expected persisted .local-workspace-token file, err=%v", err)
	}
	if runtime.GOOS != "windows" {
		if info, statErr := os.Stat(tokenPath); statErr != nil || info.Mode().Perm() != 0o600 {
			srvPub1.Close()
			t.Fatalf("expected 0600 permission on .local-workspace-token, err=%v mode=%v", statErr, info.Mode().Perm())
		}
	}
	persistedToken := strings.TrimSpace(string(tokenBytes))
	if len(persistedToken) != 64 {
		srvPub1.Close()
		t.Fatalf("expected 64-hex persisted workspace token, got %q", persistedToken)
	}
	srvPub1.Close()

	srvPub2 := NewServer(cfgPublic)
	defer srvPub2.Close()
	if srvPub2.cfg.LocalWorkspaceToken != persistedToken {
		t.Fatalf("expected restarted server to reuse persisted workspace token")
	}
}

func TestStandaloneBootstrapAdminAndConcurrency(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "standalone"
	cfg.AuthLoginMaxConcurrency = 8
	cfg.BootstrapToken = "bootstrap-secret-abc"
	cfg.AllowedOrigins = []string{"http://localhost:8080"}
	srv := NewServer(cfg)
	defer srv.Close()

	// Check auth/config reports bootstrap.needed=true.
	cfgReq := httptest.NewRequest(http.MethodGet, "/studio-api/auth/config", nil)
	cfgReq.RemoteAddr = "127.0.0.1:1234"
	cfgReq.Host = "localhost:8080"
	cfgRec := httptest.NewRecorder()
	srv.ServeHTTP(cfgRec, cfgReq)
	var cfgPayload map[string]any
	_ = json.Unmarshal(cfgRec.Body.Bytes(), &cfgPayload)
	bootstrapMeta, _ := cfgPayload["bootstrap"].(map[string]any)
	if bootstrapMeta["needed"] != true || bootstrapMeta["tokenRequired"] != true {
		t.Fatalf("expected bootstrap.needed=true and tokenRequired=true, got %+v", cfgRec.Body.String())
	}

	// Wrong bootstrap token rejected with 403.
	badReq := httptest.NewRequest(http.MethodPost, "/studio-api/auth/bootstrap", strings.NewReader(`{"email":"admin@example.com","username":"admin","password":"StrongPassword123"}`))
	badReq.RemoteAddr = "127.0.0.1:1234"
	badReq.Host = "localhost:8080"
	badReq.Header.Set("X-Studio-Bootstrap-Token", "wrong-token")
	badRec := httptest.NewRecorder()
	srv.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for invalid bootstrap token, got %d body=%s", badRec.Code, badRec.Body.String())
	}

	// Concurrent bootstrap attempts: exactly 1 wins with 201, others fail with 409.
	var wg sync.WaitGroup
	var mu sync.Mutex
	created := 0
	conflicts := 0
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			payload := fmt.Sprintf(`{"email":"admin%d@example.com","username":"admin%d","password":"StrongPassword123"}`, idx, idx)
			req := httptest.NewRequest(http.MethodPost, "/studio-api/auth/bootstrap", strings.NewReader(payload))
			req.RemoteAddr = "127.0.0.1:1234"
			req.Host = "localhost:8080"
			req.Header.Set("X-Studio-Bootstrap-Token", "bootstrap-secret-abc")
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			mu.Lock()
			defer mu.Unlock()
			switch rec.Code {
			case http.StatusCreated:
				if !strings.Contains(rec.Body.String(), `"role":"admin"`) {
					t.Errorf("expected created bootstrap user to have admin role, body=%s", rec.Body.String())
				}
				created++
			case http.StatusConflict:
				conflicts++
			default:
				t.Errorf("unexpected bootstrap status %d body=%s", rec.Code, rec.Body.String())
			}
		}(i)
	}
	wg.Wait()
	if created != 1 || conflicts != 4 {
		t.Fatalf("expected exactly 1 bootstrap success and 4 conflicts, got created=%d conflicts=%d", created, conflicts)
	}
}

func TestWriteJobsLimitPreservesRefundPendingAndActiveJobs(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.JobLimit = 2
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "job-limit-preserve")
	jobs := []map[string]any{
		{"id": "done-1", "status": "completed"},
		{"id": "done-2", "status": "failed"},
		{"id": "pending-refund", "status": "canceled", "billing": map[string]any{"refundPending": true}},
		{"id": "disp-1", "status": "dispatching"},
		{"id": "img-1", "status": "image"},
		{"id": "active-2", "status": "queued"},
	}
	if err := store.WriteJobs(userDir, jobs); err != nil {
		t.Fatalf("WriteJobs failed: %v", err)
	}
	readBack, err := store.ReadJobs(userDir)
	if err != nil {
		t.Fatalf("ReadJobs failed: %v", err)
	}
	if len(readBack) != 4 || strField(readBack[0], "id") != "pending-refund" || strField(readBack[1], "id") != "disp-1" || strField(readBack[2], "id") != "img-1" || strField(readBack[3], "id") != "active-2" {
		t.Fatalf("expected all 4 protected jobs (incl. dispatching & image) to survive JobLimit=2 in WriteJobs, got %+v", readBack)
	}
	// Independently verify ReadJobs trims oversized on-disk JSON while preserving protected jobs.
	rawOversized, _ := json.Marshal(jobs)
	if err := os.WriteFile(filepath.Join(userDir, "jobs.json"), rawOversized, 0o600); err != nil {
		t.Fatalf("write oversized jobs.json failed: %v", err)
	}
	directRead, err := store.ReadJobs(userDir)
	if err != nil {
		t.Fatalf("direct ReadJobs failed: %v", err)
	}
	if len(directRead) != 4 || strField(directRead[0], "id") != "pending-refund" || strField(directRead[1], "id") != "disp-1" || strField(directRead[2], "id") != "img-1" || strField(directRead[3], "id") != "active-2" {
		t.Fatalf("expected direct ReadJobs on >JobLimit disk file to preserve all 4 protected jobs, got %+v", directRead)
	}
	if got, err := store.StoreResultURL(userDir, "rec-private", "http://127.0.0.1:8080/internal.png", 0); err != nil || got != "" {
		t.Fatalf("expected private StoreResultURL rejected cleanly, got %q err=%v", got, err)
	}
}

func TestStoreSharedResultURLHandlesVideoAndRejectsInvalidOrOversizedMedia(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.MaxImageBytes = 64
	cfg.MaxVideoBytes = 1024
	store := NewUserStore(cfg)
	userDir := filepath.Join(cfg.DataDir, "users", "share-media-test")

	// 1. Valid MP4 data URL is decoded, validated and stored with .mp4 extension.
	mp4Bytes := []byte{
		0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p',
		'i', 's', 'o', 'm', 0x00, 0x00, 0x02, 0x00,
		'i', 's', 'o', 'm', 'i', 's', 'o', '2',
	}
	mp4URL, err := store.StoreSharedResultURL(userDir, "share-22222222-2222-4222-8222-222222222222", "data:video/mp4;base64,"+base64.StdEncoding.EncodeToString(mp4Bytes))
	if err != nil || !strings.HasSuffix(mp4URL, "/0.mp4") {
		t.Fatalf("expected video/mp4 data URL to persist .mp4 asset, got url=%q err=%v", mp4URL, err)
	}

	// 2. Valid WebM data URL is decoded, validated and stored with .webm extension.
	webmBytes := []byte{0x1A, 0x45, 0xDF, 0xA3, 0x87, 0x42, 0x82, 0x84, 'w', 'e', 'b', 'm'}
	webmURL, err := store.StoreSharedResultURL(userDir, "share-33333333-3333-4333-8333-333333333333", "data:video/webm;base64,"+base64.StdEncoding.EncodeToString(webmBytes))
	if err != nil || !strings.HasSuffix(webmURL, "/0.webm") {
		t.Fatalf("expected video/webm data URL to persist .webm asset, got url=%q err=%v", webmURL, err)
	}

	// 3. Oversized image data URL returns SHARE_ASSET_SIZE_INVALID instead of silently dropping media.
	bigPNG := append([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}, bytes.Repeat([]byte{0x41}, 120)...)
	var sizeErr *APIError
	if _, err := store.StoreSharedResultURL(userDir, "share-44444444-4444-4444-8444-444444444444", "data:image/png;base64,"+base64.StdEncoding.EncodeToString(bigPNG)); !errors.As(err, &sizeErr) || sizeErr.Code != "SHARE_ASSET_SIZE_INVALID" || sizeErr.Status != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected oversized image share to fail with 413 SHARE_ASSET_SIZE_INVALID, got err=%v", err)
	}

	// 4. Spoofed MIME/signature or corrupted data URL returns SHARE_ASSET_INVALID.
	var invalidErr *APIError
	if _, err := store.StoreSharedResultURL(userDir, "share-55555555-5555-4555-8555-555555555555", "data:video/mp4;base64,"+base64.StdEncoding.EncodeToString([]byte("not-a-video"))); !errors.As(err, &invalidErr) || invalidErr.Code != "SHARE_ASSET_INVALID" || invalidErr.Status != http.StatusBadRequest {
		t.Fatalf("expected invalid video signature to fail with 400 SHARE_ASSET_INVALID, got err=%v", err)
	}
}

type deadlineTrackingResponseWriter struct {
	*httptest.ResponseRecorder
	deadlines []time.Time
}

func (w *deadlineTrackingResponseWriter) SetReadDeadline(d time.Time) error {
	w.deadlines = append(w.deadlines, d)
	return nil
}

func TestReadJSONBodyEnforcesAndResetsReadDeadline(t *testing.T) {
	srv := &Server{cfg: Config{MaxBodyBytes: 1024}}
	rw := &deadlineTrackingResponseWriter{ResponseRecorder: httptest.NewRecorder()}
	req := httptest.NewRequest(http.MethodPost, "/studio-api/session", strings.NewReader(`{"prompt":"hello"}`))
	req = req.WithContext(context.WithValue(req.Context(), responseWriterKey{}, rw))

	body, err := srv.readJSONBody(req, 1024)
	if err != nil || strField(body, "prompt") != "hello" {
		t.Fatalf("readJSONBody failed: body=%+v err=%v", body, err)
	}
	if len(rw.deadlines) != 2 {
		t.Fatalf("expected SetReadDeadline called twice (set + defer clear), got %d (%+v)", len(rw.deadlines), rw.deadlines)
	}
	remaining := time.Until(rw.deadlines[0])
	if remaining < 55*time.Second || remaining > 65*time.Second {
		t.Fatalf("expected ~60s read deadline, got %v", remaining)
	}
	if !rw.deadlines[1].IsZero() {
		t.Fatalf("expected deferred SetReadDeadline reset to zero time, got %v", rw.deadlines[1])
	}
}

func TestPromptCritiqueMultimodalAndVisionFallback(t *testing.T) {
	// 1. Reject private/SSRF image URLs, empty prompt, and platform source.
	cfgStrict := newHardeningTestConfig(t)
	cfgStrict.AuthMode = "local"
	cfgStrict.AllowPrivateProviderURLs = false
	srvStrict := NewServer(cfgStrict)
	defer srvStrict.Close()

	rrSSRF := doReq(t, srvStrict, http.MethodPost, "/studio-api/prompt/critique", "local-1", map[string]any{
		"prompt":         "a neon cyberpunk street",
		"imageUrl":       "http://127.0.0.1:8080/internal.png",
		"apiKey":         "sk-test-1234567890",
		"gatewayBaseUrl": "https://api.openai.com/v1",
	})
	if rrSSRF.Code != http.StatusBadRequest || !strings.Contains(rrSSRF.Body.String(), "INVALID_IMAGE_URL") {
		t.Fatalf("expected 400 INVALID_IMAGE_URL for private imageUrl, got %d %s", rrSSRF.Code, rrSSRF.Body.String())
	}

	rrNoPrompt := doReq(t, srvStrict, http.MethodPost, "/studio-api/prompt/critique", "local-1", map[string]any{
		"prompt":         "   ",
		"apiKey":         "sk-test-1234567890",
		"gatewayBaseUrl": "https://api.openai.com/v1",
	})
	if rrNoPrompt.Code != http.StatusBadRequest || !strings.Contains(rrNoPrompt.Body.String(), "PROMPT_REQUIRED") {
		t.Fatalf("expected 400 PROMPT_REQUIRED, got %d %s", rrNoPrompt.Code, rrNoPrompt.Body.String())
	}

	rrPlatform := doReq(t, srvStrict, http.MethodPost, "/studio-api/prompt/critique", "local-1", map[string]any{
		"prompt":       "a neon cyberpunk street",
		"apiKeySource": "platform",
	})
	if rrPlatform.Code != http.StatusBadRequest || !strings.Contains(rrPlatform.Body.String(), "PLATFORM_PROMPT_NOT_SUPPORTED") {
		t.Fatalf("expected 400 PLATFORM_PROMPT_NOT_SUPPORTED, got %d %s", rrPlatform.Code, rrPlatform.Body.String())
	}

	// Verify /studio-api/agent/context advertises critiquePrompt.
	rrCtx := doReq(t, srvStrict, http.MethodGet, "/studio-api/agent/context", "local-1", nil)
	if rrCtx.Code != http.StatusOK {
		t.Fatalf("expected 200 for /studio-api/agent/context, got %d", rrCtx.Code)
	}
	ctxMap := decodeMap(t, rrCtx)
	endpoints, _ := ctxMap["endpoints"].(map[string]any)
	if strField(endpoints, "critiquePrompt") != "/studio-api/prompt/critique" {
		t.Fatalf("expected endpoints.critiquePrompt=/studio-api/prompt/critique, got %+v", endpoints)
	}

	// 2. Mock upstream gateway for multimodal JSON parsing & 400 vision fallback.
	var mu sync.Mutex
	var mode string
	var callCount int
	var sawVision bool
	var sawTextFallback bool

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			http.NotFound(w, r)
			return
		}
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}
		if temp, _ := payload["temperature"].(float64); temp != 0.3 {
			http.Error(w, fmt.Sprintf("expected temperature 0.3, got %v", payload["temperature"]), http.StatusBadRequest)
			return
		}
		msgs, _ := payload["messages"].([]any)
		hasImage := false
		if len(msgs) >= 2 {
			if um, ok := msgs[1].(map[string]any); ok {
				if parts, ok := um["content"].([]any); ok {
					for _, p := range parts {
						if pm, ok := p.(map[string]any); ok && strField(pm, "type") == "image_url" {
							hasImage = true
						}
					}
				}
			}
		}

		mu.Lock()
		callCount++
		curMode := mode
		if hasImage {
			sawVision = true
		} else {
			sawTextFallback = true
		}
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		if curMode == "vision-fallback" && hasImage {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"image_url is not supported by this text-only model"}}`))
			return
		}
		if curMode == "non-json" {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"improved plain prompt without json"}}]}`))
			return
		}
		if curMode == "vision-fallback" {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"passed\":false,\"score\":78,\"verdict\":\"Need stronger rim lighting\",\"issues\":[\"Missing rim light\"],\"strengths\":[\"Good composition\"],\"tunedPrompt\":\"text fallback tuned prompt\",\"paramPatch\":{}}"}}]}`))
			return
		}
		_, _ = w.Write([]byte("{\"choices\":[{\"message\":{\"content\":\"```json\\n{\\\"passed\\\":true,\\\"score\\\":92,\\\"verdict\\\":\\\"画面精致\\\",\\\"issues\\\":[],\\\"strengths\\\":[\\\"构图稳定\\\"],\\\"tunedPrompt\\\":\\\"refined multimodal prompt\\\",\\\"paramPatch\\\":{\\\"quality\\\":\\\"high\\\"}}\\n```\"}}]}"))
	}))
	defer upstream.Close()

	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.AllowPrivateProviderURLs = true
	srv := NewServer(cfg)
	defer srv.Close()

	// Valid 1x1 PNG data URL.
	png1x1 := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
		0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
		0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
		0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
		0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
		0x42, 0x60, 0x82,
	}
	validDataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(png1x1)

	// 2a. Multimodal success with fenced JSON parsing.
	mu.Lock()
	mode = "multimodal-ok"
	callCount = 0
	sawVision = false
	sawTextFallback = false
	mu.Unlock()

	rrMM := doReq(t, srv, http.MethodPost, "/studio-api/prompt/critique", "local-1", map[string]any{
		"prompt":           "cyberpunk alley",
		"generationPrompt": "cyberpunk alley, rain",
		"requirements":     "sharp reflections",
		"targetScore":      85,
		"round":            1,
		"maxRounds":        3,
		"language":         "zh",
		"imageDataUrl":     validDataURL,
		"apiKey":           "sk-test-1234567890",
		"gatewayBaseUrl":   upstream.URL + "/v1",
	})
	if rrMM.Code != http.StatusOK {
		t.Fatalf("expected 200 for multimodal critique, got %d: %s", rrMM.Code, rrMM.Body.String())
	}
	resMM := decodeMap(t, rrMM)
	if resMM["ok"] != true || resMM["passed"] != true || resMM["visionUsed"] != true {
		t.Fatalf("unexpected multimodal critique flags: %+v", resMM)
	}
	if intField(resMM, "score", 0) != 92 || strField(resMM, "tunedPrompt") != "refined multimodal prompt" || strField(resMM, "prompt") != "refined multimodal prompt" {
		t.Fatalf("unexpected multimodal critique fields: %+v", resMM)
	}
	patch, _ := resMM["paramPatch"].(map[string]any)
	if strField(patch, "quality") != "high" {
		t.Fatalf("expected paramPatch.quality=high, got %+v", resMM["paramPatch"])
	}

	// 2b. Upstream returns HTTP 400 on vision input -> automatic text-only retry with visionUsed=false.
	mu.Lock()
	mode = "vision-fallback"
	callCount = 0
	sawVision = false
	sawTextFallback = false
	mu.Unlock()

	rrFB := doReq(t, srv, http.MethodPost, "/studio-api/prompt/critique", "local-1", map[string]any{
		"prompt":         "cyberpunk alley",
		"targetScore":    85,
		"language":       "en",
		"imageDataUrl":   validDataURL,
		"apiKey":         "sk-test-1234567890",
		"gatewayBaseUrl": upstream.URL + "/v1",
	})
	if rrFB.Code != http.StatusOK {
		t.Fatalf("expected 200 after vision fallback, got %d: %s", rrFB.Code, rrFB.Body.String())
	}
	resFB := decodeMap(t, rrFB)
	if resFB["ok"] != true || resFB["passed"] != false || resFB["visionUsed"] != false {
		t.Fatalf("expected visionUsed=false and passed=false on fallback, got %+v", resFB)
	}
	if intField(resFB, "score", 0) != 78 || strField(resFB, "tunedPrompt") != "text fallback tuned prompt" {
		t.Fatalf("unexpected fallback fields: %+v", resFB)
	}
	mu.Lock()
	fbCalls, fbVision, fbText := callCount, sawVision, sawTextFallback
	mu.Unlock()
	if fbCalls != 2 || !fbVision || !fbText {
		t.Fatalf("expected 2 upstream calls (vision then text-only), got calls=%d vision=%v text=%v", fbCalls, fbVision, fbText)
	}

	// 2c. Non-JSON upstream response falls back safely to score=75, passed=false.
	mu.Lock()
	mode = "non-json"
	mu.Unlock()
	rrRaw := doReq(t, srv, http.MethodPost, "/studio-api/prompt/critique", "local-1", map[string]any{
		"prompt":         "cyberpunk alley",
		"apiKey":         "sk-test-1234567890",
		"gatewayBaseUrl": upstream.URL + "/v1",
	})
	if rrRaw.Code != http.StatusOK {
		t.Fatalf("expected 200 on non-json fallback, got %d: %s", rrRaw.Code, rrRaw.Body.String())
	}
	resRaw := decodeMap(t, rrRaw)
	if resRaw["passed"] != false || intField(resRaw, "score", 0) != 75 || resRaw["visionUsed"] != false || strField(resRaw, "tunedPrompt") != "improved plain prompt without json" {
		t.Fatalf("unexpected non-json fallback result: %+v", resRaw)
	}
}

func TestPromptChatModelPriorityFallbackAndVideoInspirations(t *testing.T) {
	var mu sync.Mutex
	var requestedModels []string
	var sawGoogHeader string

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" && r.URL.Path != "/chat/completions" {
			http.NotFound(w, r)
			return
		}
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}
		model := strField(payload, "model")
		mu.Lock()
		requestedModels = append(requestedModels, model)
		if g := r.Header.Get("X-Goog-Api-Key"); g != "" {
			sawGoogHeader = g
		}
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		if model == "gpt-5.5" {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"message":"model gpt-5.5 not found"}}`))
			return
		}
		_, _ = w.Write([]byte(fmt.Sprintf(`{"choices":[{"message":{"content":"optimized by %s"}}]}`, model)))
	}))
	defer upstream.Close()

	// 1. Non-manual mode: STUDIO_PROVIDER_CHAT_MODEL takes precedence over request's default gpt-5.5.
	cfgEnv := newHardeningTestConfig(t)
	cfgEnv.AuthMode = "standalone"
	cfgEnv.AllowPrivateProviderURLs = true
	cfgEnv.ProviderBaseURL = upstream.URL + "/v1"
	cfgEnv.ProviderAPIKey = "sk-server-managed-123"
	cfgEnv.ProviderChatModel = "custom-chat-pro"
	srvEnv := NewServer(cfgEnv)
	defer srvEnv.Close()

	reg := doReq(t, srvEnv, http.MethodPost, "/studio-api/auth/register", "", map[string]any{
		"email":    "priority@example.com",
		"username": "priorityuser",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register expected 201, got %d: %s", reg.Code, reg.Body.String())
	}
	token, _ := decodeMap(t, reg)["token"].(string)

	rrPrio := doReq(t, srvEnv, http.MethodPost, "/studio-api/prompt/optimize", token, map[string]any{
		"prompt": "a sunlit ceramic teacup",
		"model":  "gpt-5.5",
	})
	if rrPrio.Code != http.StatusOK {
		t.Fatalf("expected 200 in non-manual priority test, got %d: %s", rrPrio.Code, rrPrio.Body.String())
	}
	resPrio := decodeMap(t, rrPrio)
	if strField(resPrio, "model") != "custom-chat-pro" || strField(resPrio, "prompt") != "optimized by custom-chat-pro" {
		t.Fatalf("expected custom-chat-pro precedence, got %+v", resPrio)
	}

	// 2. Fallback from gpt-5.5 (404) -> gpt-4o-mini when ProviderChatModel is empty + gemini-compatible X-Goog-Api-Key header.
	cfgFB := newHardeningTestConfig(t)
	cfgFB.AuthMode = "local"
	cfgFB.AllowPrivateProviderURLs = true
	cfgFB.ProviderChatModel = ""
	srvFB := NewServer(cfgFB)
	defer srvFB.Close()

	mu.Lock()
	requestedModels = nil
	sawGoogHeader = ""
	mu.Unlock()

	rrFB := doReq(t, srvFB, http.MethodPost, "/studio-api/prompt/optimize", "local-1", map[string]any{
		"prompt":         "a sunlit ceramic teacup",
		"model":          "gpt-5.5",
		"apiKeySource":   "manual",
		"providerType":   "gemini-compatible",
		"apiKey":         "goog-secret-key-999",
		"gatewayBaseUrl": upstream.URL + "/v1",
	})
	if rrFB.Code != http.StatusOK {
		t.Fatalf("expected 200 after gpt-5.5 fallback, got %d: %s", rrFB.Code, rrFB.Body.String())
	}
	resFB := decodeMap(t, rrFB)
	if strField(resFB, "model") != "gpt-4o-mini" || strField(resFB, "prompt") != "optimized by gpt-4o-mini" {
		t.Fatalf("expected fallback to gpt-4o-mini, got %+v", resFB)
	}
	mu.Lock()
	gotModels := append([]string(nil), requestedModels...)
	gotHeader := sawGoogHeader
	mu.Unlock()
	if len(gotModels) != 2 || gotModels[0] != "gpt-5.5" || gotModels[1] != "gpt-4o-mini" {
		t.Fatalf("expected [gpt-5.5 gpt-4o-mini], got %v", gotModels)
	}
	if gotHeader != "goog-secret-key-999" {
		t.Fatalf("expected X-Goog-Api-Key header on gemini-compatible request, got %q", gotHeader)
	}

	// 3. /studio-api/library returns 14 videoInspirations with image, thumbnail, and sourceLabel.
	rrLib := doReq(t, srvFB, http.MethodGet, "/studio-api/library", "local-1", nil)
	if rrLib.Code != http.StatusOK {
		t.Fatalf("expected 200 from /studio-api/library, got %d: %s", rrLib.Code, rrLib.Body.String())
	}
	libMap := decodeMap(t, rrLib)
	vis, _ := libMap["videoInspirations"].([]any)
	if len(vis) != 14 {
		t.Fatalf("expected 14 videoInspirations, got %d", len(vis))
	}
	seenIDs := map[string]bool{}
	for _, raw := range vis {
		item, _ := raw.(map[string]any)
		id := strField(item, "id")
		seenIDs[id] = true
		if !strings.HasPrefix(strField(item, "image"), "/studio-api/library-assets/videos/") {
			t.Fatalf("video inspiration %q missing image path: %+v", id, item)
		}
		if !strings.HasPrefix(strField(item, "thumbnail"), "/studio-api/library-assets/thumbs/videos/") {
			t.Fatalf("video inspiration %q missing thumbnail path: %+v", id, item)
		}
		if strField(item, "sourceLabel") == "" {
			t.Fatalf("video inspiration %q missing sourceLabel: %+v", id, item)
		}
	}
	for _, expectedID := range []string{"video-fpv-canyon", "video-cyber-rain-street", "video-ink-fluid-art", "video-macro-watchwork"} {
		if !seenIDs[expectedID] {
			t.Fatalf("missing newly added video inspiration %q", expectedID)
		}
	}
}
