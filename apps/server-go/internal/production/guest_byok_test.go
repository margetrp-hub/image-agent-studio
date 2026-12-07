package production

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func doGuestReq(t *testing.T, srv http.Handler, method, target, guestID, authToken string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body failed: %v", err)
		}
		reader = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, target, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if guestID != "" {
		req.Header.Set("X-Studio-Guest-Id", guestID)
	}
	if authToken != "" {
		req.Header.Set("Authorization", "Bearer "+authToken)
	}
	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, req)
	return rr
}

func TestStandaloneGuestBYOKSecurityAndIsolation(t *testing.T) {
	dataDir := t.TempDir()
	libDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(libDir, "cases.json"), []byte(`{"categories":[],"cases":[]}`), 0o644)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-guest-own-key" {
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{"message": "bad upstream key"}})
			return
		}
		switch {
		case r.URL.Path == "/v1/models" && r.Method == http.MethodGet:
			_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{{"id": "gpt-image-1"}, {"id": "gpt-4o-mini"}}})
		case r.URL.Path == "/v1/chat/completions" && r.Method == http.MethodPost:
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]any{"content": "refined studio portrait lighting"}}},
			})
		case r.URL.Path == "/v1/images/generations" && r.Method == http.MethodPost:
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":   "req-guest-1",
				"data": []map[string]any{{"b64_json": onePxPNG}},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	cfg := Config{
		Host:                         "127.0.0.1",
		Port:                         "0",
		DataDir:                      dataDir,
		LibraryDir:                   libDir,
		AuthMode:                     "standalone",
		AuthRegistrationMode:         "open",
		AuthDatabasePath:             filepath.Join(dataDir, "auth.sqlite"),
		AuthSessionTTL:               24 * time.Hour,
		AuthPasswordMinLength:        8,
		AuthPasswordIterations:       10_000,
		AuthLoginMaxFailures:         5,
		AuthLoginFailureWindow:       15 * time.Minute,
		AuthGlobalLoginMaxAttempts:   50,
		AuthLoginMaxConcurrency:      4,
		AuthLoginMaxBodyBytes:        16 * 1024,
		CreditsEnabled:               true,
		UserProviderOnly:             false,
		ProviderBaseURL:              upstream.URL + "/v1",
		ProviderAPIKey:               "test-server-managed-key",
		MasterKey:                    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		AllowPrivateProviderURLs:     true,
		HistoryLimit:                 50,
		JobLimit:                     50,
		JobConcurrency:               2,
		SessionNodeLimit:             50,
		SessionURLLimit:              20,
		SessionMessageLimit:          20,
		SessionAssetPrefix:           "session-",
		JobTimeout:                   30 * time.Second,
		GatewayFetchTimeout:          15 * time.Second,
		VideoPollInterval:            50 * time.Millisecond,
		VideoPollMaxTransientFailure: 3,
		StartedAt:                    time.Now(),
		Version:                      "1.0.40-test",
		MaxBodyBytes:                 16 << 20,
		MaxImageBytes:                8 << 20,
		MaxVideoBytes:                32 << 20,
	}

	srv := NewServer(cfg)
	if srv.StartupError() != nil {
		t.Fatalf("NewServer failed: %v", srv.StartupError())
	}
	defer srv.Close()

	guestA := "guest-alpha1234567890abcdef"
	guestB := "guest-bravo9876543210fedcba"

	// 1. Without Authorization or X-Studio-Guest-Id, endpoints still require auth.
	if rr := doGuestReq(t, srv, http.MethodPost, "/studio-api/model-sync", "", "", map[string]any{
		"apiKeySource": "manual", "apiKey": "test-guest-own-key", "gatewayBaseUrl": upstream.URL + "/v1",
	}); rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without guest header, got %d: %s", rr.Code, rr.Body.String())
	}
	// Invalid guest id format must also be rejected.
	if rr := doGuestReq(t, srv, http.MethodPost, "/studio-api/model-sync", "bad", "", map[string]any{
		"apiKeySource": "manual", "apiKey": "test-guest-own-key", "gatewayBaseUrl": upstream.URL + "/v1",
	}); rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with invalid guest header, got %d", rr.Code)
	}
	// 2. Invalid bearer token must NOT downgrade to guest mode even with valid X-Studio-Guest-Id.
	if rr := doGuestReq(t, srv, http.MethodPost, "/studio-api/model-sync", guestA, "invalid-session-token", map[string]any{
		"apiKeySource": "manual", "apiKey": "test-guest-own-key", "gatewayBaseUrl": upstream.URL + "/v1",
	}); rr.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with invalid bearer token, got %d", rr.Code)
	}

	// 3. Guest cannot access protected account/cloud endpoints or server-managed/platform/linked keys.
	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/studio-api/history", nil},
		{http.MethodPost, "/studio-api/history", map[string]any{"prompt": "hi"}},
		{http.MethodGet, "/studio-api/session", nil},
		{http.MethodPost, "/studio-api/session", map[string]any{"prompt": "hi"}},
		{http.MethodPost, "/studio-api/community-prompts", map[string]any{"prompt": "hi"}},
		{http.MethodGet, "/studio-api/auth/me", nil},
		// Attempt to leak server-managed PROVIDER_API_KEY by omitting apiKeySource or using platform/linked
		{http.MethodPost, "/studio-api/model-sync", map[string]any{}},
		{http.MethodPost, "/studio-api/model-sync", map[string]any{"apiKeySource": "platform", "platformProviderId": "p1"}},
		{http.MethodPost, "/studio-api/prompt/optimize", map[string]any{"prompt": "lamp"}},
		{http.MethodPost, "/studio-api/generation-jobs", map[string]any{"prompt": "lamp", "model": "gpt-image-1"}},
	} {
		rr := doGuestReq(t, srv, tc.method, tc.path, guestA, "", tc.body)
		if rr.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 for guest %s %s, got %d: %s", tc.method, tc.path, rr.Code, rr.Body.String())
		}
	}

	// 4. Guest with manual BYOK succeeds for model-sync, prompt/optimize, and generation-jobs.
	syncRR := doGuestReq(t, srv, http.MethodPost, "/studio-api/model-sync", guestA, "", map[string]any{
		"apiKeySource":   "manual",
		"providerType":   "openai-compatible",
		"apiKey":         "test-guest-own-key",
		"gatewayBaseUrl": upstream.URL + "/v1",
	})
	if syncRR.Code != http.StatusOK {
		t.Fatalf("expected 200 for guest manual model-sync, got %d: %s", syncRR.Code, syncRR.Body.String())
	}

	optRR := doGuestReq(t, srv, http.MethodPost, "/studio-api/prompt/optimize", guestA, "", map[string]any{
		"apiKeySource":   "manual",
		"providerType":   "openai-compatible",
		"apiKey":         "test-guest-own-key",
		"gatewayBaseUrl": upstream.URL + "/v1",
		"model":          "gpt-4o-mini",
		"prompt":         "studio portrait",
		"language":       "en",
	})
	if optRR.Code != http.StatusOK {
		t.Fatalf("expected 200 for guest manual prompt/optimize, got %d: %s", optRR.Code, optRR.Body.String())
	}
	if !strings.Contains(optRR.Body.String(), "refined studio portrait lighting") {
		t.Fatalf("unexpected optimize payload: %s", optRR.Body.String())
	}

	createRR := doGuestReq(t, srv, http.MethodPost, "/studio-api/generation-jobs", guestA, "", map[string]any{
		"id":             "job-guest-1001",
		"sessionId":      "sess-guest-1",
		"mode":           "image",
		"model":          "gpt-image-1",
		"prompt":         "minimalist studio ceramic vase",
		"apiKeySource":   "manual",
		"providerId":     "openai-compatible",
		"apiKey":         "test-guest-own-key",
		"gatewayBaseUrl": upstream.URL + "/v1",
	})
	if createRR.Code != http.StatusAccepted {
		t.Fatalf("expected 202 for guest generation job, got %d: %s", createRR.Code, createRR.Body.String())
	}

	var assetURL string
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		pollRR := doGuestReq(t, srv, http.MethodGet, "/studio-api/generation-jobs/job-guest-1001", guestA, "", nil)
		if pollRR.Code != http.StatusOK {
			t.Fatalf("expected 200 polling guest job, got %d: %s", pollRR.Code, pollRR.Body.String())
		}
		m := decodeMap(t, pollRR)
		job, _ := m["job"].(map[string]any)
		if st := strField(job, "status"); st == "succeeded" {
			if urls, ok := job["resultUrls"].([]any); ok && len(urls) > 0 {
				assetURL = strField(map[string]any{"u": urls[0]}, "u")
			}
			break
		} else if st == "failed" {
			t.Fatalf("guest job failed unexpectedly: %s", pollRR.Body.String())
		}
		time.Sleep(40 * time.Millisecond)
	}
	if !strings.HasPrefix(assetURL, "/studio-api/history/job-guest-1001/assets/") {
		t.Fatalf("expected guest job asset url, got %q", assetURL)
	}

	// Verify guestA can fetch its own generated asset.
	assetRR := doGuestReq(t, srv, http.MethodGet, assetURL, guestA, "", nil)
	if assetRR.Code != http.StatusOK || !strings.HasPrefix(assetRR.Header().Get("Content-Type"), "image/") {
		t.Fatalf("expected 200 image for guestA asset, got %d ct=%s", assetRR.Code, assetRR.Header().Get("Content-Type"))
	}

	// 5. Cross-guest isolation: guestB cannot read guestA's job or asset.
	if rr := doGuestReq(t, srv, http.MethodGet, "/studio-api/generation-jobs/job-guest-1001", guestB, "", nil); rr.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for guestB reading guestA job, got %d", rr.Code)
	}
	if rr := doGuestReq(t, srv, http.MethodGet, assetURL, guestB, "", nil); rr.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for guestB reading guestA asset, got %d", rr.Code)
	}

	// Verify guest data did not pollute users/ directory.
	if entries, err := os.ReadDir(filepath.Join(dataDir, "users")); err == nil && len(entries) > 0 {
		t.Fatalf("expected no user directories created for guest session, got %d", len(entries))
	}

	// 6. Verify expired guest session cleanup removes stale directories.
	staleDir := filepath.Join(dataDir, "guest-sessions", "stale-guest-dir")
	_ = os.MkdirAll(staleDir, 0o700)
	oldTime := time.Now().Add(-48 * time.Hour)
	_ = os.Chtimes(staleDir, oldTime, oldTime)
	srv.cleanupExpiredGuestSessions(24 * time.Hour)
	if _, err := os.Stat(staleDir); !os.IsNotExist(err) {
		t.Fatalf("expected stale guest session directory to be cleaned up")
	}
}
