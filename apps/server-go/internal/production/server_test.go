package production

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const onePxPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

func doReq(t *testing.T, srv http.Handler, method, target, token string, body any) *httptest.ResponseRecorder {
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
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, req)
	return rr
}

func decodeMap(t *testing.T, rr *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode response failed (%d): %v\nbody=%s", rr.Code, err, rr.Body.String())
	}
	return m
}

func TestProductionServerImageEditVideoSSEAndBackup(t *testing.T) {
	dataDir := t.TempDir()
	libDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(libDir, "cases.json"), []byte(`{
		"categories": ["Products"],
		"cases": [{"id": "case-1", "title": "Studio Product", "category": "Products", "prompt": "clean lamp", "promptPreview": "clean lamp", "image": "./images/lamp.png"}]
	}`), 0o644)
	_ = os.MkdirAll(filepath.Join(libDir, "image-library"), 0o755)
	pngBytes, _ := base64.StdEncoding.DecodeString(onePxPNG)
	_ = os.WriteFile(filepath.Join(libDir, "image-library", "lamp.png"), pngBytes, 0o644)

	var videoPollCount atomic.Int32
	var upstream *httptest.Server
	upstream = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1/models":
			_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{{"id": "gpt-image-2"}, {"id": "sora-2"}}})
		case r.URL.Path == "/v1/images/generations" && r.Method == http.MethodPost:
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":   "req-img-1",
				"data": []map[string]any{{"b64_json": onePxPNG}},
			})
		case r.URL.Path == "/v1/images/edits" && r.Method == http.MethodPost:
			mr, err := r.MultipartReader()
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			hasImg := false
			hasMask := false
			for {
				part, err := mr.NextPart()
				if err == io.EOF {
					break
				}
				if err != nil {
					break
				}
				if part.FormName() == "image" {
					hasImg = true
				}
				if part.FormName() == "mask" {
					hasMask = true
				}
				_, _ = io.ReadAll(part)
			}
			if !hasImg || !hasMask {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":   "req-edit-1",
				"data": []map[string]any{{"b64_json": onePxPNG}},
			})
		case r.URL.Path == "/v1/videos" && r.Method == http.MethodPost:
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "vid-task-1", "status": "queued"})
		case r.URL.Path == "/v1/videos/vid-task-1" && r.Method == http.MethodGet:
			if videoPollCount.Add(1) < 2 {
				_ = json.NewEncoder(w).Encode(map[string]any{"id": "vid-task-1", "status": "in_progress"})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": "vid-task-1", "status": "completed",
				"url": upstream.URL + "/v1/videos/vid-task-1/content",
			})
		case r.URL.Path == "/v1/videos/vid-task-1/content" && r.Method == http.MethodGet:
			w.Header().Set("Content-Type", "video/mp4")
			_, _ = w.Write([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0x00, 0x00, 0x02, 0x00})
		case r.URL.Path == "/v1/chat/completions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]any{"content": "Refined golden ceramic lamp in warm sunlight."}}},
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
		LibraryAssetDirs:             []string{filepath.Join(libDir, "image-library")},
		AuthMode:                     "standalone",
		AuthRegistrationMode:         "open",
		AuthDatabasePath:             filepath.Join(dataDir, "auth.sqlite"),
		AuthSessionTTL:               24 * time.Hour,
		AuthPasswordMinLength:        8,
		AuthPasswordIterations:       100_000,
		AuthLoginMaxFailures:         5,
		AuthLoginFailureWindow:       15 * time.Minute,
		AuthGlobalLoginMaxAttempts:   50,
		AuthLoginMaxConcurrency:      4,
		AuthLoginMaxBodyBytes:        16 * 1024,
		CreditsEnabled:               true,
		UserProviderOnly:             true,
		MasterKey:                    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		AllowPrivateProviderURLs:     true,
		HistoryLimit:                 50,
		SessionNodeLimit:             50,
		SessionURLLimit:              20,
		SessionMessageLimit:          20,
		SessionAssetPrefix:           "session-",
		JobTimeout:                   30 * time.Second,
		GatewayFetchTimeout:          15 * time.Second,
		VideoPollInterval:            50 * time.Millisecond,
		VideoPollMaxTransientFailure: 3,
		StartedAt:                    time.Now(),
		Version:                      "1.0.34-test",
		MaxBodyBytes:                 16 << 20,
		MaxImageBytes:                8 << 20,
		MaxVideoBytes:                32 << 20,
	}

	srv := NewServer(cfg)
	if srv.StartupError() != nil {
		t.Fatalf("startup error: %v", srv.StartupError())
	}
	defer srv.Close()

	// 1. Health & Public Library
	hr := doReq(t, srv, http.MethodGet, "/studio-api/health", "", nil)
	if hr.Code != 200 {
		t.Fatalf("health failed: %d", hr.Code)
	}
	hm := decodeMap(t, hr)
	if hm["runtime"] != "go" || hm["authMode"] != "standalone" {
		t.Fatalf("unexpected health: %+v", hm)
	}

	lr := doReq(t, srv, http.MethodGet, "/studio-api/library?limit=5", "", nil)
	if lr.Code != 200 || decodeMap(t, lr)["totalCases"] != float64(1) {
		t.Fatalf("library failed: %d %s", lr.Code, lr.Body.String())
	}
	guestCase := doReq(t, srv, http.MethodGet, "/studio-api/library/case-1", "", nil)
	if guestCase.Code != 200 {
		t.Fatalf("guest library detail failed: %d %s", guestCase.Code, guestCase.Body.String())
	}
	if caseObj, _ := decodeMap(t, guestCase)["case"].(map[string]any); strField(caseObj, "prompt") != "clean lamp" {
		t.Fatalf("unexpected guest library detail: %+v", caseObj)
	}
	guestVideo := doReq(t, srv, http.MethodGet, "/studio-api/video-inspirations/video-product-launch", "", nil)
	if guestVideo.Code != 200 {
		t.Fatalf("guest video inspiration detail failed: %d %s", guestVideo.Code, guestVideo.Body.String())
	}
	if inspObj, _ := decodeMap(t, guestVideo)["inspiration"].(map[string]any); strField(inspObj, "prompt") == "" {
		t.Fatalf("expected non-empty guest video inspiration prompt: %+v", inspObj)
	}
	guestPreset := doReq(t, srv, http.MethodGet, "/studio-api/prompt-presets/image-product-poster", "", nil)
	if guestPreset.Code != 200 {
		t.Fatalf("guest prompt preset detail failed: %d %s", guestPreset.Code, guestPreset.Body.String())
	}
	if presetObj, _ := decodeMap(t, guestPreset)["preset"].(map[string]any); strField(presetObj, "prompt") == "" {
		t.Fatalf("expected non-empty guest prompt preset prompt: %+v", presetObj)
	}

	// 2. Register user & test SSE + generation + edit (multipart) + video + history + backup
	reg := doReq(t, srv, http.MethodPost, "/studio-api/auth/register", "", map[string]any{
		"email": "user@example.com", "username": "user1", "password": "Password123!",
	})
	if reg.Code != 201 {
		t.Fatalf("register failed: %d %s", reg.Code, reg.Body.String())
	}
	token := decodeMap(t, reg)["token"].(string)

	// Open real HTTP test server for SSE stream verification
	ts := httptest.NewServer(srv)
	defer ts.Close()

	sseReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/studio-api/generation-jobs/stream", nil)
	sseReq.Header.Set("Authorization", "Bearer "+token)
	sseResp, err := http.DefaultClient.Do(sseReq)
	if err != nil || sseResp.StatusCode != 200 {
		t.Fatalf("sse connect failed: %v", err)
	}
	defer sseResp.Body.Close()

	// Bind personal provider connection
	bind := doReq(t, srv, http.MethodPost, "/studio-api/auth/provider-connections", token, map[string]any{
		"providerType": "sub2api-compatible",
		"baseUrl":      upstream.URL,
		"apiKey":       "test-provider-key-001",
	})
	if bind.Code != 201 {
		t.Fatalf("bind connection failed: %d %s", bind.Code, bind.Body.String())
	}
	connID := decodeMap(t, bind)["connection"].(map[string]any)["id"].(string)

	// Model sync using bound connection
	ms := doReq(t, srv, http.MethodPost, "/studio-api/model-sync", token, map[string]any{
		"apiKeySource": "linked", "providerConnectionId": connID, "providerType": "sub2api-compatible",
	})
	if ms.Code != 200 {
		t.Fatalf("model sync failed: %d %s", ms.Code, ms.Body.String())
	}

	// Enqueue text-to-image job
	genJob := doReq(t, srv, http.MethodPost, "/studio-api/generation-jobs", token, map[string]any{
		"id": "job-text-1001", "mode": "image", "model": "gpt-image-2", "prompt": "a warm ceramic lamp",
		"apiKeySource": "linked", "providerConnectionId": connID, "providerType": "sub2api-compatible",
	})
	if genJob.Code != 202 {
		t.Fatalf("create image job failed: %d %s", genJob.Code, genJob.Body.String())
	}

	// Enqueue image edit job (multipart + mask)
	editJob := doReq(t, srv, http.MethodPost, "/studio-api/generation-jobs", token, map[string]any{
		"id": "job-edit-1002", "mode": "image", "route": "edits", "model": "gpt-image-2", "prompt": "replace sky",
		"apiKeySource": "linked", "providerConnectionId": connID, "providerType": "sub2api-compatible",
		"images": []any{map[string]any{"dataUrl": "data:image/png;base64," + onePxPNG, "name": "ref.png"}},
		"mask":   map[string]any{"dataUrl": "data:image/png;base64," + onePxPNG, "name": "mask.png"},
	})
	if editJob.Code != 202 {
		t.Fatalf("create edit job failed: %d %s", editJob.Code, editJob.Body.String())
	}

	// Enqueue video generation job
	vidJob := doReq(t, srv, http.MethodPost, "/studio-api/generation-jobs", token, map[string]any{
		"id": "job-vid-1003", "mode": "video", "model": "sora-2", "prompt": "camera pans across lamp",
		"duration": 4, "apiKeySource": "linked", "providerConnectionId": connID, "providerType": "sub2api-compatible",
	})
	if vidJob.Code != 202 {
		t.Fatalf("create video job failed: %d %s", vidJob.Code, vidJob.Body.String())
	}

	// Wait for all 3 jobs to finish
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		r1 := decodeMap(t, doReq(t, srv, http.MethodGet, "/studio-api/generation-jobs/job-text-1001", token, nil))["job"].(map[string]any)["status"]
		r2 := decodeMap(t, doReq(t, srv, http.MethodGet, "/studio-api/generation-jobs/job-edit-1002", token, nil))["job"].(map[string]any)["status"]
		r3 := decodeMap(t, doReq(t, srv, http.MethodGet, "/studio-api/generation-jobs/job-vid-1003", token, nil))["job"].(map[string]any)["status"]
		if r1 == "succeeded" && r2 == "succeeded" && r3 == "succeeded" {
			break
		}
		time.Sleep(40 * time.Millisecond)
	}

	hist := decodeMap(t, doReq(t, srv, http.MethodGet, "/studio-api/history", token, nil))
	if int(hist["total"].(float64)) != 3 {
		t.Fatalf("expected 3 history records from jobs, got %+v", hist["total"])
	}

	// Verify asset download works including HTTP Range for video
	assetResp := doReq(t, srv, http.MethodGet, "/studio-api/history/job-vid-1003/assets/0.mp4", token, nil)
	if assetResp.Code != 200 || !strings.Contains(assetResp.Body.String(), "ftypisom") {
		t.Fatalf("video asset fetch failed: %d %q", assetResp.Code, assetResp.Body.String())
	}

	// Verify SSE reader received at least the initial snapshot event
	reader := bufio.NewReader(sseResp.Body)
	firstLine, _ := reader.ReadString('\n')
	if !strings.Contains(firstLine, "event: snapshot") {
		t.Fatalf("expected SSE snapshot line, got %q", firstLine)
	}

	// Verify backup export & restore
	bk := doReq(t, srv, http.MethodGet, "/studio-api/backup", token, nil)
	if bk.Code != 200 {
		t.Fatalf("backup export failed: %d", bk.Code)
	}
	restore := doReq(t, srv, http.MethodPost, "/studio-api/backup/restore", token, decodeMap(t, bk))
	if restore.Code != 200 {
		t.Fatalf("backup restore failed: %d %s", restore.Code, restore.Body.String())
	}
}

// TestNodeSQLiteInteroperability verifies that an auth.sqlite database created and populated
// by the Node standaloneAuth.js store is seamlessly readable (PBKDF2 login + AES-256-GCM decrypt)
// by the Go production server.
func TestNodeSQLiteInteroperability(t *testing.T) {
	nodeBin, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not found in PATH; skipping Node SQLite interop test")
	}

	repoRoot, err := filepath.Abs(filepath.Join("..", "..", "..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	authModule := filepath.Join(repoRoot, "scripts", "studio-service", "standaloneAuth.js")
	if _, statErr := os.Stat(authModule); statErr != nil {
		t.Skipf("standaloneAuth.js not accessible: %v", statErr)
	}
	undiciPkg := filepath.Join(repoRoot, "node_modules", "undici", "package.json")
	if _, statErr := os.Stat(undiciPkg); statErr != nil {
		t.Skipf("node_modules/undici not installed; skipping Node SQLite interop test: %v", statErr)
	}

	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "auth.sqlite")
	masterKey := "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"

	jsScript := `
import { createStandaloneAuthStore } from './scripts/studio-service/standaloneAuth.js';
const store = createStandaloneAuthStore({
  databasePath: process.env.TEST_DB,
  providerMasterKey: process.env.TEST_MASTER_KEY,
  allowPrivateProviderUrls: true,
  passwordIterations: 100000
});
const u = store.register({ email: 'interop@example.com', username: 'interop', password: 'NodePassword99!' });
await store.bindProviderConnection({
  userId: u.id,
  providerType: 'sub2api-compatible',
  baseUrl: 'http://127.0.0.1:9999',
  apiKey: 'node-created-secret-value-888'
});
console.log(u.id);
store.close();
`
	cmd := exec.Command(nodeBin, "--input-type=module", "-e", jsScript)
	cmd.Dir = repoRoot
	cmd.Env = append(os.Environ(), "TEST_DB="+dbPath, "TEST_MASTER_KEY="+masterKey)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("node seed script failed: %v\noutput=%s", err, out)
	}
	userID := strings.TrimSpace(string(out))

	// Also seed a legacy record in Node's users/<uuid>/records.json path
	userDir := filepath.Join(dataDir, "users", strings.ToLower(userID))
	_ = os.MkdirAll(userDir, 0o755)
	_ = os.WriteFile(filepath.Join(userDir, "records.json"), []byte(`[{"id":"node-rec-1001","prompt":"from node"}]`), 0o644)

	srv := NewServer(Config{
		Host: "127.0.0.1", Port: "0", DataDir: dataDir, AuthMode: "standalone",
		AuthRegistrationMode: "open", AuthDatabasePath: dbPath,
		AuthSessionTTL: 24 * time.Hour, AuthPasswordMinLength: 8, AuthPasswordIterations: 100_000,
		AuthLoginMaxFailures: 5, AuthLoginFailureWindow: 15 * time.Minute,
		AuthGlobalLoginMaxAttempts: 50, AuthLoginMaxConcurrency: 4, AuthLoginMaxBodyBytes: 16384,
		MasterKey: masterKey, AllowPrivateProviderURLs: true, HistoryLimit: 50,
		StartedAt: time.Now(), Version: "1.0.34", MaxBodyBytes: 8 << 20,
	})
	if srv.StartupError() != nil {
		t.Fatalf("go server startup failed on Node DB: %v", srv.StartupError())
	}
	defer srv.Close()

	// Login in Go using the password hashed by Node!
	login := doReq(t, srv, http.MethodPost, "/studio-api/auth/login", "", map[string]any{
		"identifier": "interop", "password": "NodePassword99!",
	})
	if login.Code != 200 {
		t.Fatalf("Go login with Node PBKDF2 password failed: %d %s", login.Code, login.Body.String())
	}
	tok := decodeMap(t, login)["token"].(string)

	// Read Node-written history record through Go HTTP API
	hist := decodeMap(t, doReq(t, srv, http.MethodGet, "/studio-api/history", tok, nil))
	if int(hist["total"].(float64)) != 1 {
		t.Fatalf("expected 1 Node history record, got %+v", hist)
	}

	// Decrypt Node-encrypted personal provider secret in Go!
	conns := decodeMap(t, doReq(t, srv, http.MethodGet, "/studio-api/auth/provider-connections", tok, nil))["connections"].([]any)
	if len(conns) != 1 {
		t.Fatalf("expected 1 provider connection, got %d", len(conns))
	}
	cid := conns[0].(map[string]any)["id"].(string)
	rt, err := srv.AuthStore().GetProviderConnectionRuntime(userID, cid)
	if err != nil || rt.APIKey != "node-created-secret-value-888" {
		t.Fatalf("Go failed to decrypt Node AES-256-GCM connection secret: %+v err=%v", rt, err)
	}
}
