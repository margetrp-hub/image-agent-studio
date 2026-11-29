package engine

import (
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/webui"
)

func TestDefaultConfigAndLocalEngineLifecycle(t *testing.T) {
	cfg := config.DefaultConfig()
	if cfg.Mode != config.ModeLocal {
		t.Fatalf("expected default mode %q, got %q", config.ModeLocal, cfg.Mode)
	}
	if cfg.RemoteURL != "" {
		t.Fatalf("expected empty default RemoteURL, got %q", cfg.RemoteURL)
	}
	if cfg.LocalPort <= 0 {
		t.Fatalf("expected positive default LocalPort, got %d", cfg.LocalPort)
	}
	if cfg.WindowWidth < 640 || cfg.WindowHeight < 480 {
		t.Fatalf("unexpected default window dimensions: %dx%d", cfg.WindowWidth, cfg.WindowHeight)
	}

	eng, err := Start(t.TempDir(), 0, "1.0.34-test")
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer eng.Close()

	client := &http.Client{Timeout: 5 * time.Second}

	// 1. Health check
	resp, err := client.Get(eng.BaseURL + "/studio-api/health")
	if err != nil {
		t.Fatalf("GET /studio-api/health failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from /studio-api/health, got %d", resp.StatusCode)
	}
	var health map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&health); err != nil {
		t.Fatalf("decode health failed: %v", err)
	}
	if ok, _ := health["ok"].(bool); !ok {
		t.Fatalf("expected health.ok=true, got %v", health)
	}
	if rt, _ := health["runtime"].(string); rt != "go" {
		t.Fatalf("expected health.runtime=go, got %q", rt)
	}
	if ver, _ := health["version"].(string); ver != "1.0.34-test" {
		t.Fatalf("expected health.version=1.0.34-test, got %q", ver)
	}

	// 2. Embedded static FS serving
	if _, err := fs.Stat(webui.FS(), "studio.html"); err == nil {
		sResp, err := client.Get(eng.StudioURL())
		if err != nil {
			t.Fatalf("GET %s failed: %v", eng.StudioURL(), err)
		}
		body, _ := io.ReadAll(sResp.Body)
		sResp.Body.Close()
		if sResp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 from /studio.html, got %d", sResp.StatusCode)
		}
		if !strings.Contains(string(body), "<html") {
			t.Fatalf("expected HTML response from /studio.html")
		}
	} else {
		pResp, err := client.Get(eng.BaseURL + "/.gitkeep")
		if err != nil {
			t.Fatalf("GET /.gitkeep failed: %v", err)
		}
		pResp.Body.Close()
		if pResp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 from embedded /.gitkeep fallback, got %d", pResp.StatusCode)
		}
	}

	// 3. POST & GET /studio-api/session
	sessionPayload := map[string]any{
		"sessionId": "desktop-test-session",
		"nodes": []map[string]any{
			{
				"id":     "node-1",
				"prompt": "sunlit desk setup",
			},
		},
	}
	rawBody, err := json.Marshal(sessionPayload)
	if err != nil {
		t.Fatalf("marshal session failed: %v", err)
	}
	postReq, err := http.NewRequest(http.MethodPost, eng.BaseURL+"/studio-api/session?sessionId=desktop-test-session", bytes.NewReader(rawBody))
	if err != nil {
		t.Fatalf("build POST /studio-api/session failed: %v", err)
	}
	postReq.Header.Set("Content-Type", "application/json")
	postReq.Header.Set("Authorization", "Bearer "+eng.Token)
	postResp, err := client.Do(postReq)
	if err != nil {
		t.Fatalf("POST /studio-api/session failed: %v", err)
	}
	postBody, _ := io.ReadAll(postResp.Body)
	postResp.Body.Close()
	if postResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from POST /studio-api/session, got %d: %s", postResp.StatusCode, string(postBody))
	}

	getReq, err := http.NewRequest(http.MethodGet, eng.BaseURL+"/studio-api/session?sessionId=desktop-test-session", nil)
	if err != nil {
		t.Fatalf("build GET /studio-api/session failed: %v", err)
	}
	getReq.Header.Set("Authorization", "Bearer "+eng.Token)
	getResp, err := client.Do(getReq)
	if err != nil {
		t.Fatalf("GET /studio-api/session failed: %v", err)
	}
	defer getResp.Body.Close()
	if getResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from GET /studio-api/session, got %d", getResp.StatusCode)
	}
	var got struct {
		OK      bool           `json:"ok"`
		Session map[string]any `json:"session"`
	}
	if err := json.NewDecoder(getResp.Body).Decode(&got); err != nil {
		t.Fatalf("decode GET /studio-api/session failed: %v", err)
	}
	if !got.OK || got.Session == nil {
		t.Fatalf("expected valid session back, got %+v", got)
	}
	if sid, _ := got.Session["sessionId"].(string); sid != "desktop-test-session" {
		t.Fatalf("expected sessionId=desktop-test-session, got %q", sid)
	}
}

func TestTokenPersistenceAndPreferredPortFallback(t *testing.T) {
	dataDir := t.TempDir()

	eng1, err := Start(dataDir, 19871, "1.0.34-test")
	if err != nil {
		t.Fatalf("Start eng1 failed: %v", err)
	}
	token1 := eng1.Token
	base1 := eng1.BaseURL

	// Starting a second engine while preferred port 19871 is busy should reuse the same persisted token
	// and step to the next loopback port instead of failing.
	eng2, err := Start(dataDir, 19871, "1.0.34-test")
	if err != nil {
		eng1.Close()
		t.Fatalf("Start eng2 failed: %v", err)
	}
	defer eng2.Close()

	if eng2.Token != token1 {
		t.Fatalf("expected persisted desktop token %q across restarts, got %q", token1, eng2.Token)
	}
	if eng2.BaseURL == base1 {
		t.Fatalf("expected occupied port to step to fallback port, both bound %q", base1)
	}
	eng1.Close()
}

func TestLocalEngineTokenAndOriginEnforcement(t *testing.T) {
	eng, err := Start(t.TempDir(), 0, "1.0.34-test")
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer eng.Close()

	client := &http.Client{Timeout: 5 * time.Second}

	// 1. Missing token must fail with 401
	unauthResp, err := client.Get(eng.BaseURL + "/studio-api/session")
	if err != nil {
		t.Fatalf("GET without token failed: %v", err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthResp.StatusCode)
	}

	// 2. Wrong token must fail with 401
	badReq, _ := http.NewRequest(http.MethodGet, eng.BaseURL+"/studio-api/session", nil)
	badReq.Header.Set("Authorization", "Bearer wrong-desktop-token")
	badResp, err := client.Do(badReq)
	if err != nil {
		t.Fatalf("GET with wrong token failed: %v", err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong token, got %d", badResp.StatusCode)
	}

	// 3. Correct token + matching Origin succeeds with 200
	okReq, _ := http.NewRequest(http.MethodGet, eng.BaseURL+"/studio-api/session", nil)
	okReq.Header.Set("Authorization", "Bearer "+eng.Token)
	okReq.Header.Set("Origin", eng.BaseURL)
	okResp, err := client.Do(okReq)
	if err != nil {
		t.Fatalf("GET with valid token failed: %v", err)
	}
	okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with valid token and matching origin, got %d", okResp.StatusCode)
	}

	// 4. Correct token + foreign Origin must be rejected (403) without reflecting ACAO
	evilReq, _ := http.NewRequest(http.MethodGet, eng.BaseURL+"/studio-api/session", nil)
	evilReq.Header.Set("Authorization", "Bearer "+eng.Token)
	evilReq.Header.Set("Origin", "https://evil.example")
	evilResp, err := client.Do(evilReq)
	if err != nil {
		t.Fatalf("GET with foreign origin failed: %v", err)
	}
	evilResp.Body.Close()
	if evilResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for foreign origin, got %d", evilResp.StatusCode)
	}
	if acao := evilResp.Header.Get("Access-Control-Allow-Origin"); acao == "https://evil.example" || acao == "*" {
		t.Fatalf("unexpected CORS header for foreign origin: %q", acao)
	}
}
