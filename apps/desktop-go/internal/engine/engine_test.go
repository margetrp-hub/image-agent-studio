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
	if cfg.RemoteURL == "" {
		t.Fatal("expected non-empty default RemoteURL")
	}
	if cfg.WindowWidth < 640 || cfg.WindowHeight < 480 {
		t.Fatalf("unexpected default window dimensions: %dx%d", cfg.WindowWidth, cfg.WindowHeight)
	}

	eng, err := Start(t.TempDir(), 0, "1.0.33-test")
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
	if ver, _ := health["version"].(string); ver != "1.0.33-test" {
		t.Fatalf("expected health.version=1.0.33-test, got %q", ver)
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
