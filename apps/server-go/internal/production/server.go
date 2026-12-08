package production

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

type preloadedBodyKey struct{}

type responseWriterKey struct{}

var promptLenKeys = map[string]bool{
	"prompt": true, "basePrompt": true, "rawPrompt": true,
	"generationPrompt": true, "negativePrompt": true,
	"rootPrompt": true, "finalPrompt": true,
}

type Server struct {
	cfg        Config
	authStore  *sqliteauth.Store
	store      *UserStore
	gen        *GenerationManager
	httpClient *http.Client

	ipLimiter      *sqliteauth.FailureLimiter
	accountLimiter *sqliteauth.FailureLimiter

	authGate      capacityGate
	secondaryGate capacityGate
	guestGate     capacityGate

	startupErr error
}

func NewServer(cfg Config) *Server {
	s := &Server{
		cfg:        cfg,
		store:      NewUserStore(cfg),
		httpClient: netguard.NewSafeHTTPClient(cfg.AllowPrivateProviderURLs, 15*time.Second),
	}

	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		s.startupErr = err
		return s
	}
	_ = os.Chmod(cfg.DataDir, 0o700)

	if cfg.AuthMode == "standalone" {
		store, err := sqliteauth.Open(sqliteauth.StoreOptions{
			DatabasePath:          cfg.AuthDatabasePath,
			SessionTTL:            cfg.AuthSessionTTL,
			PasswordIterations:    cfg.AuthPasswordIterations,
			MinimumPasswordLength: cfg.AuthPasswordMinLength,
			LoginMaxFailures:      cfg.AuthLoginMaxFailures,
			LoginFailureWindow:    cfg.AuthLoginFailureWindow,
			MasterKey:             cfg.MasterKey,
			AllowPrivateURLs:      cfg.AllowPrivateProviderURLs,
			BillingDefaults:       sqliteauth.BillingSettings{CreditsEnabled: cfg.CreditsEnabled},
			HTTPClient:            netguard.NewSafeHTTPClient(cfg.AllowPrivateProviderURLs, 30*time.Second),
		})
		if err != nil {
			s.startupErr = err
			return s
		}
		s.authStore = store
		maxIP := max(10, cfg.AuthLoginMaxFailures*2)
		s.ipLimiter = sqliteauth.NewFailureLimiter(maxIP, cfg.AuthLoginFailureWindow, 10_000, nil)
		s.accountLimiter = sqliteauth.NewFailureLimiter(cfg.AuthLoginMaxFailures, cfg.AuthLoginFailureWindow, 10_000, nil)
	}

	if cfg.AuthMode == "local" && strings.TrimSpace(cfg.LocalWorkspaceToken) == "" && !isLoopbackHost(cfg.Host) && s.hasNonLoopbackAllowedOrigin() {
		tokenPath := filepath.Join(cfg.DataDir, ".local-workspace-token")
		token := ""
		if raw, err := os.ReadFile(tokenPath); err == nil {
			if candidate := strings.TrimSpace(string(raw)); len(candidate) >= 16 {
				token = candidate
				_ = os.Chmod(tokenPath, 0o600)
			}
		}
		if token == "" {
			buf := make([]byte, 32)
			if _, err := rand.Read(buf); err == nil {
				token = hex.EncodeToString(buf)
				_ = atomicWriteFile(tokenPath, []byte(token+"\n"))
			}
		}
		if token != "" {
			s.cfg.LocalWorkspaceToken = token
			slog.Warn("persisted STUDIO_LOCAL_WORKSPACE_TOKEN for non-loopback origin local mode", "host", cfg.Host, "tokenFile", tokenPath)
		}
	}

	s.gen = NewGenerationManager(s.cfg, s.store, s.authStore)
	s.gen.RecoverInterruptedJobs()
	if cfg.AuthMode == "standalone" {
		go s.cleanupExpiredGuestSessions(24 * time.Hour)
	}
	return s
}

func (s *Server) StartupError() error {
	return s.startupErr
}

func (s *Server) AuthStore() *sqliteauth.Store {
	return s.authStore
}

// BeginShutdown closes active SSE streams and cancels active generation workers before HTTP Shutdown.
func (s *Server) BeginShutdown() {
	if s.gen != nil {
		s.gen.BeginShutdown()
	}
}

func (s *Server) Close() error {
	if s.gen != nil {
		s.gen.Close()
	}
	if s.authStore != nil {
		return s.authStore.Close()
	}
	return nil
}

func (s *Server) applySecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Permitted-Cross-Domain-Policies", "none")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.applySecurityHeaders(w)
	p := r.URL.Path
	if s.cfg.BasePath != "" && strings.HasPrefix(p, s.cfg.BasePath+"/") {
		trimmed := strings.TrimPrefix(p, s.cfg.BasePath)
		if strings.HasPrefix(trimmed, "/studio-api") {
			p = trimmed
		}
	}
	if !strings.HasPrefix(p, "/studio-api") {
		if s.serveStatic(w, r) {
			return
		}
		writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "")
		return
	}

	corsAllowed := s.applyCORS(w, r)
	if r.Method == http.MethodOptions {
		if corsAllowed {
			w.WriteHeader(http.StatusNoContent)
		} else {
			w.WriteHeader(http.StatusForbidden)
		}
		return
	}
	if !corsAllowed {
		writeJSONError(w, http.StatusForbidden, "ORIGIN_NOT_ALLOWED", "")
		return
	}

	parts := splitPathParts(p)
	if strings.Join(parts, "/") == "studio-api/health" {
		s.handleHealth(w)
		return
	}

	if len(parts) < 2 || parts[0] != "studio-api" {
		writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "")
		return
	}
	switch parts[1] {
	case "gateway", "auth", "history", "session", "generation-jobs", "model-sync", "prompt", "library", "library-assets", "community-prompts", "prompt-presets", "video-inspirations", "backup", "agent":
	default:
		writeJSONError(w, http.StatusNotFound, "NOT_FOUND", "")
		return
	}

	r = r.WithContext(context.WithValue(r.Context(), responseWriterKey{}, w))
	err := s.routeAPI(w, r, parts)
	if err != nil {
		status, code, retryAfter, details := toErrorStatus(err)
		if retryAfter > 0 {
			sec := max(int64(1), (retryAfter+999)/1000)
			w.Header().Set("Retry-After", fmt.Sprintf("%d", sec))
		}
		payload := map[string]any{"ok": false, "error": code}
		if status < 500 && len(details) > 0 {
			payload["details"] = details
		}
		writeJSON(w, status, payload)
	}
}

func (s *Server) handleHealth(w http.ResponseWriter) {
	if s.startupErr != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "STORAGE_UNHEALTHY"})
		return
	}
	if info, err := os.Stat(s.cfg.DataDir); err != nil || !info.IsDir() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "STORAGE_UNHEALTHY"})
		return
	}
	if s.authStore != nil {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		err := s.authStore.Ping(ctx)
		cancel()
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "STORAGE_UNHEALTHY"})
			return
		}
	}

	providerType := ""
	providerConfigured := false
	providerMode := "server"
	if s.cfg.AuthMode == "standalone" {
		providerType = NormalizeProviderType(s.cfg.ProviderType)
		providerConfigured = !s.cfg.UserProviderOnly && s.cfg.ProviderBaseURL != "" && s.cfg.ProviderAPIKey != ""
		if s.cfg.UserProviderOnly {
			providerMode = "per-user"
		}
	}
	creditsEnabled := false
	if s.authStore != nil {
		creditsEnabled = s.authStore.GetBillingSettings().CreditsEnabled
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                 true,
		"service":            "image-agent-studio-history",
		"legacyService":      "ai-image-workbench-history",
		"runtime":            "go",
		"version":            s.cfg.Version,
		"authMode":           s.cfg.AuthMode,
		"gatewayConfigured":  s.cfg.AuthMode == "gateway" && s.cfg.AIGatewayBaseURL != "",
		"providerType":       providerType,
		"providerConfigured": providerConfigured,
		"videoConfigured":    providerConfigured,
		"providerMode":       providerMode,
		"userProviderOnly":   s.cfg.UserProviderOnly,
		"creditsEnabled":     creditsEnabled,
		"jobConcurrency":     s.cfg.JobConcurrency,
		"startedAt":          s.cfg.StartedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
	})
}

func (s *Server) routeAPI(w http.ResponseWriter, r *http.Request, parts []string) error {
	if parts[1] == "gateway" {
		return s.handleGatewayRoute(w, r, parts)
	}
	if parts[1] == "auth" {
		if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "embedded" {
			return s.handleEmbeddedAuthRoute(w, r)
		}
		return s.handleStandaloneAuthRoute(w, r, parts)
	}

	hasAuthHeader := strings.TrimSpace(r.Header.Get("Authorization")) != ""
	if !hasAuthHeader && r.Method == http.MethodGet && len(parts) == 2 && parts[1] == "library" {
		_, payload, err := s.store.ReadLibrary(nil)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, PaginateLibraryPayload(payload, r))
		return nil
	}
	if !hasAuthHeader && r.Method == http.MethodGet {
		if handled, err := s.handlePublicCatalogDetailRoute(w, parts); handled {
			return err
		}
	}
	if r.Method == http.MethodGet && parts[1] == "library-assets" {
		s.store.ServeLibraryAsset(w, r, parts)
		return nil
	}

	auth, err := s.authenticate(r)
	if err != nil {
		if guestAuth, ok := s.authenticateGuestBYOK(r, parts); ok {
			auth = guestAuth
		} else {
			return err
		}
	}
	if auth.IsGuest && r.Method == http.MethodPost {
		if gErr := s.guestGate.acquire(time.Minute, 120, 12); gErr != nil {
			return errAPI(http.StatusTooManyRequests, "GUEST_RATE_LIMITED", "")
		}
		defer s.guestGate.release()
	}

	isStream := parts[1] == "generation-jobs" && len(parts) == 3 && parts[2] == "stream"
	isJobCancel := parts[1] == "generation-jobs" && len(parts) == 3 && r.Method == http.MethodDelete
	needsUserLock := !isStream && !isJobCancel && (parts[1] == "history" || parts[1] == "session" || parts[1] == "community-prompts" || parts[1] == "backup" || parts[1] == "generation-jobs" || parts[1] == "library")
	if needsUserLock && r.Method == http.MethodPost {
		var preErr error
		r, preErr = s.preloadJSONBody(w, r, s.cfg.MaxBodyBytes)
		if preErr != nil {
			return preErr
		}
	}
	if needsUserLock {
		unlock := s.store.userLocks.Acquire(auth.UserKey)
		defer unlock()
		if err := s.store.RecoverUserRestore(auth.UserDir); err != nil {
			return err
		}
	}

	if r.Method == http.MethodGet && len(parts) == 3 && parts[1] == "agent" && parts[2] == "context" {
		return s.handleAgentContext(w, r, auth)
	}
	if r.Method == http.MethodGet && parts[1] == "community-prompts" && len(parts) == 5 && parts[3] == "assets" {
		p, ok := s.store.PublicCommunityAssetPath(auth, parts[2], parts[4])
		if !ok {
			return errAPI(http.StatusNotFound, "ASSET_NOT_FOUND", "")
		}
		s.store.ServeUserAsset(w, r, filepath.Dir(p), filepath.Base(p), true)
		return nil
	}
	if parts[1] == "prompt" {
		return s.handlePromptRoute(w, r, parts, auth)
	}
	if r.Method == http.MethodPost && len(parts) == 2 && parts[1] == "model-sync" {
		return s.handleModelSyncRoute(w, r, auth)
	}

	if handled, err := s.handleBackupAndSessionRoutes(w, r, parts, auth); handled {
		return err
	}
	if handled, err := s.handleGenerationJobsRoute(w, r, parts, auth, isStream); handled {
		return err
	}
	if handled, err := s.handleLibraryAndCommunityRoutes(w, r, parts, auth); handled {
		return err
	}
	if handled, err := s.handleHistoryRoutes(w, r, parts, auth); handled {
		return err
	}

	w.Header().Set("Allow", "GET, POST, DELETE, OPTIONS")
	return errAPI(http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "")
}

func (s *Server) handleAgentContext(w http.ResponseWriter, r *http.Request, auth AuthContext) error {
	reqSID := limitText(r.URL.Query().Get("sessionId"), 120)
	sess, _ := s.store.ReadSession(auth.UserDir, reqSID)
	jobs, _ := s.store.ReadJobs(auth.UserDir)
	recs, _ := s.store.ReadRecords(auth.UserDir)
	var sessOut any = nil
	if sess != nil {
		sessOut = map[string]any{
			"sessionId":        firstNonEmpty(strField(sess, "sessionId"), reqSID),
			"label":            strField(sess, "label"),
			"prompt":           limitText(strField(sess, "prompt"), 4000),
			"aspectRatio":      strField(sess, "aspectRatio"),
			"size":             strField(sess, "size"),
			"quality":          strField(sess, "quality"),
			"resolutionTier":   strField(sess, "resolutionTier"),
			"count":            intField(sess, "count", 1),
			"selectedModel":    strField(sess, "selectedModel"),
			"selectedCanvasId": strField(sess, "selectedCanvasId"),
			"updatedAt":        strField(sess, "updatedAt"),
		}
	}
	recentJobs := make([]map[string]any, 0, min(10, len(jobs)))
	for i := 0; i < len(jobs) && i < 10; i++ {
		j := jobs[i]
		rc := 0
		if arr, ok := j["resultUrls"].([]any); ok {
			rc = len(arr)
		}
		recentJobs = append(recentJobs, map[string]any{
			"id": j["id"], "sessionId": strField(j, "sessionId"), "status": j["status"],
			"stage": firstNonEmpty(strField(j, "stage"), strField(j, "status")),
			"mode":  firstNonEmpty(strField(j, "mode"), "image"), "model": strField(j, "model"),
			"prompt": limitText(strField(j, "prompt"), 500), "resultCount": rc,
			"createdAt": strField(j, "createdAt"), "updatedAt": strField(j, "updatedAt"),
		})
	}
	recentHist := make([]map[string]any, 0, min(10, len(recs)))
	for i := 0; i < len(recs) && i < 10; i++ {
		rec := recs[i]
		ac := 0
		if arr, ok := rec["resultUrls"].([]any); ok {
			ac = len(arr)
		}
		recentHist = append(recentHist, map[string]any{
			"id": rec["id"], "prompt": limitText(strField(rec, "prompt"), 500),
			"model": strField(rec, "model"), "aspect": strField(rec, "aspect"),
			"createdAt": strField(rec, "createdAt"), "assetCount": ac,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "serviceVersion": s.cfg.Version, "authMode": s.cfg.AuthMode, "readOnly": true,
		"user": auth.DisplayUserMap(), "session": sessOut, "recentJobs": recentJobs, "recentHistory": recentHist,
		"endpoints": map[string]any{
			"agentContext":         "/studio-api/agent/context",
			"generationJobs":       "/studio-api/generation-jobs",
			"generationJobsStream": "/studio-api/generation-jobs/stream",
			"reversePrompt":        "/studio-api/prompt/reverse",
			"critiquePrompt":       "/studio-api/prompt/critique",
			"library":              "/studio-api/library",
		},
	})
	return nil
}

func (s *Server) handleBackupAndSessionRoutes(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) (bool, error) {
	if r.Method == http.MethodGet && len(parts) == 2 && parts[1] == "backup" {
		backup, err := s.store.BuildUserBackup(auth, "manual")
		if err != nil {
			return true, err
		}
		stamp := strings.NewReplacer(":", "-", ".", "-").Replace(strField(backup, "createdAt"))
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="image-agent-studio-backup-%s.json"`, stamp))
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, backup)
		return true, nil
	}
	if r.Method == http.MethodPost && len(parts) == 3 && parts[1] == "backup" && parts[2] == "restore" {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return true, err
		}
		jobs, _ := s.store.ReadJobs(auth.UserDir)
		hasActive := s.gen.HasActiveJobs(auth.UserKey)
		if !hasActive {
			for _, j := range jobs {
				if isActiveJobStatus(strField(j, "status")) {
					hasActive = true
					break
				}
			}
		}
		if hasActive {
			return true, errAPI(http.StatusConflict, "BACKUP_RESTORE_JOBS_ACTIVE", "")
		}
		res, err := s.store.RestoreUserBackup(auth, body)
		if err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, res)
		return true, nil
	}
	if parts[1] == "session" && len(parts) == 2 {
		switch r.Method {
		case http.MethodGet:
			sid := limitText(r.URL.Query().Get("sessionId"), 120)
			sess, err := s.store.ReadSession(auth.UserDir, sid)
			if err != nil {
				return true, err
			}
			if sid != "" && sess == nil {
				leg, _ := s.store.ReadSession(auth.UserDir, "")
				if leg != nil && strField(leg, "sessionId") == sid {
					sess = leg
				}
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "session": sess})
			return true, nil
		case http.MethodPost:
			body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
			if err != nil {
				return true, err
			}
			reqSID := limitText(r.URL.Query().Get("sessionId"), 120)
			if strField(body, "sessionId") == "" && reqSID != "" {
				body["sessionId"] = reqSID
			}
			sess, err := s.store.SanitizeSession(auth, body)
			if err != nil {
				return true, err
			}
			sid := firstNonEmpty(strField(sess, "sessionId"), reqSID)
			if err := s.store.WriteSession(auth.UserDir, sess, sid); err != nil {
				return true, err
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "session": sess})
			return true, nil
		case http.MethodDelete:
			sid := limitText(r.URL.Query().Get("sessionId"), 120)
			if sp, err := s.store.SessionPath(auth.UserDir, sid); err == nil {
				_ = os.Remove(sp)
			}
			if aid, err := s.store.SessionAssetID(sid); err == nil {
				_ = os.RemoveAll(filepath.Join(auth.UserDir, "assets", aid))
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
			return true, nil
		}
	}
	return false, nil
}

func (s *Server) handleLibraryAndCommunityRoutes(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) (bool, error) {
	if r.Method == http.MethodGet && parts[1] == "library" && len(parts) == 2 {
		_, payload, err := s.store.ReadLibrary(&auth)
		if err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, PaginateLibraryPayload(payload, r))
		return true, nil
	}
	if r.Method == http.MethodGet && parts[1] == "library" && len(parts) == 3 {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return true, err
		}
		rawCases, _, err := s.store.ReadLibrary(&auth)
		if err != nil {
			return true, err
		}
		for _, item := range rawCases {
			if fmt.Sprint(item["id"]) == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "case": s.store.SanitizeLibraryDetail(item)})
				return true, nil
			}
		}
		return true, errAPI(http.StatusNotFound, "LIBRARY_ITEM_NOT_FOUND", "")
	}
	if parts[1] == "community-prompts" && len(parts) == 2 && r.Method == http.MethodGet {
		items, err := s.store.ReadVisibleCommunityPrompts(&auth)
		if err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "items": items})
		return true, nil
	}
	if parts[1] == "community-prompts" && len(parts) == 2 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return true, err
		}
		vis := strField(body, "visibility")
		if vis == "public" && body["publicationConfirmed"] != true {
			return true, errAPI(http.StatusBadRequest, "PUBLICATION_CONFIRMATION_REQUIRED", "")
		}
		prompt := multilineLimit(body["prompt"], PromptMaxLength)
		if prompt == "" {
			return true, errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
		}
		nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
		id := "share-" + newUUIDStr()
		img, imgErr := s.store.StoreSharedResultURL(auth.UserDir, id, strField(body, "image"))
		if imgErr != nil {
			return true, imgErr
		}
		if vis != "public" {
			vis = "private"
		}
		item := SanitizeCommunityPrompt(map[string]any{
			"id": id, "title": body["title"], "prompt": prompt,
			"generationPrompt": firstNonEmpty(strField(body, "generationPrompt"), prompt),
			"promptPreview":    firstNonEmpty(strField(body, "promptPreview"), prompt),
			"category":         firstNonEmpty(strField(body, "category"), "Community Prompts"),
			"note":             body["note"], "image": img, "imageAlt": body["imageAlt"],
			"generation": body["generation"], "tags": body["tags"],
			"visibility": vis, "createdAt": nowISO, "updatedAt": nowISO, "sourceName": "User shared",
		})
		if vis == "public" {
			published, pubErr := s.store.PublishPublicCommunityPrompt(auth, item)
			_ = os.RemoveAll(filepath.Join(auth.UserDir, "assets", id))
			if pubErr != nil {
				return true, pubErr
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": published})
			return true, nil
		}
		own, _ := s.store.ReadCommunityPrompts(auth.UserDir)
		saved, err := s.store.WriteCommunityPrompts(auth.UserDir, append([]map[string]any{item}, own...))
		if err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": saved[0]})
		return true, nil
	}
	if parts[1] == "community-prompts" && len(parts) == 3 && r.Method == http.MethodDelete {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return true, err
		}
		if err := s.store.WithdrawPublicCommunityPrompt(auth, id); err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return true, nil
	}
	if parts[1] == "community-prompts" && len(parts) == 4 && parts[3] == "reaction" && r.Method == http.MethodPost {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return true, err
		}
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return true, err
		}
		action := limitText(strField(body, "action"), 20)
		if item, found, rErr := s.store.ReactPublicCommunityPrompt(auth, id, action); rErr != nil {
			return true, rErr
		} else if found {
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": item})
			return true, nil
		}
		items, _ := s.store.ReadCommunityPrompts(auth.UserDir)
		idx := -1
		for i, it := range items {
			if fmt.Sprint(it["id"]) == id {
				idx = i
				break
			}
		}
		if idx < 0 {
			return true, errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
		}
		it := items[idx]
		reac, _ := it["reactions"].(map[string]any)
		if reac == nil {
			reac = map[string]any{"up": 0, "down": 0}
			it["reactions"] = reac
		}
		if action == "up" || action == "down" {
			prev := strField(it, "userReaction")
			if prev != "" && intField(reac, prev, 0) > 0 {
				reac[prev] = intField(reac, prev, 0) - 1
			}
			if prev == action {
				it["userReaction"] = ""
			} else {
				it["userReaction"] = action
				reac[action] = intField(reac, action, 0) + 1
			}
		} else if action == "copy" || action == "share" {
			f := "shared"
			if action == "copy" {
				f = "copied"
			}
			it[f] = intField(it, f, 0) + 1
		} else {
			return true, errAPI(http.StatusBadRequest, "ACTION_NOT_SUPPORTED", "")
		}
		it["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
		items[idx] = it
		_, _ = s.store.WriteCommunityPrompts(auth.UserDir, items)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": SanitizeCommunityPrompt(it)})
		return true, nil
	}
	if parts[1] == "prompt-presets" || parts[1] == "video-inspirations" {
		if r.Method == http.MethodGet && len(parts) == 3 {
			return s.handlePublicCatalogDetailRoute(w, parts)
		}
	}
	return false, nil
}

func (s *Server) handlePublicCatalogDetailRoute(w http.ResponseWriter, parts []string) (bool, error) {
	if len(parts) != 3 {
		return false, nil
	}
	switch parts[1] {
	case "library":
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return true, err
		}
		rawCases, _, err := s.store.ReadLibrary(nil)
		if err != nil {
			return true, err
		}
		for _, item := range rawCases {
			if fmt.Sprint(item["id"]) == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "case": s.store.SanitizeLibraryDetail(item)})
				return true, nil
			}
		}
		return true, errAPI(http.StatusNotFound, "LIBRARY_ITEM_NOT_FOUND", "")
	case "prompt-presets":
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return true, err
		}
		for _, p := range PromptPresets {
			if p["id"] == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "preset": p})
				return true, nil
			}
		}
		return true, errAPI(http.StatusNotFound, "PROMPT_PRESET_NOT_FOUND", "")
	case "video-inspirations":
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return true, err
		}
		for _, v := range VideoInspirations {
			if v["id"] == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "inspiration": v})
				return true, nil
			}
		}
		return true, errAPI(http.StatusNotFound, "VIDEO_INSPIRATION_NOT_FOUND", "")
	default:
		return false, nil
	}
}

func (s *Server) handleHistoryRoutes(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) (bool, error) {
	if auth.IsGuest && !(parts[1] == "history" && len(parts) == 5 && parts[3] == "assets" && r.Method == http.MethodGet) {
		return true, errAPI(http.StatusUnauthorized, "AUTH_REQUIRED", "")
	}
	if parts[1] == "history" && len(parts) == 2 && r.Method == http.MethodGet {
		recs, err := s.store.ReadRecords(auth.UserDir)
		if err != nil {
			return true, err
		}
		limit := parseLimitQuery(r, "limit", 30, s.cfg.HistoryLimit)
		offset := parseOffsetQuery(r, "offset")
		end := min(len(recs), offset+limit)
		start := min(len(recs), offset)
		page := recs[start:end]
		if page == nil {
			page = []map[string]any{}
		}
		var nextOffset any = nil
		if end < len(recs) {
			nextOffset = end
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "records": page, "total": len(recs), "nextOffset": nextOffset,
		})
		return true, nil
	}
	if parts[1] == "history" && len(parts) == 2 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return true, err
		}
		rec, err := s.store.SanitizeRecord(auth, body)
		if err != nil {
			return true, err
		}
		recs, _ := s.store.ReadRecords(auth.UserDir)
		next := make([]map[string]any, 0, len(recs)+1)
		next = append(next, rec)
		rid := strField(rec, "id")
		for _, rItem := range recs {
			if strField(rItem, "id") != rid {
				next = append(next, rItem)
			}
		}
		if err := s.store.WriteRecords(auth.UserDir, next); err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "record": rec})
		return true, nil
	}
	if parts[1] == "history" && len(parts) == 2 && r.Method == http.MethodDelete {
		recs, _ := s.store.ReadRecords(auth.UserDir)
		for _, rItem := range recs {
			if rid := strField(rItem, "id"); recordIDPattern.MatchString(rid) {
				_ = s.store.RemoveRecordAssets(auth.UserDir, rid)
			}
		}
		_ = s.store.WriteRecords(auth.UserDir, []map[string]any{})
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return true, nil
	}
	if parts[1] == "history" && len(parts) == 3 && r.Method == http.MethodDelete {
		rid := parts[2]
		if !recordIDPattern.MatchString(rid) {
			return true, errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
		}
		_ = s.store.RemoveRecordAssets(auth.UserDir, rid)
		recs, _ := s.store.ReadRecords(auth.UserDir)
		filtered := make([]map[string]any, 0, len(recs))
		for _, rItem := range recs {
			if strField(rItem, "id") != rid {
				filtered = append(filtered, rItem)
			}
		}
		_ = s.store.WriteRecords(auth.UserDir, filtered)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return true, nil
	}
	if parts[1] == "history" && len(parts) == 5 && parts[3] == "assets" && r.Method == http.MethodGet {
		rid := parts[2]
		if !recordIDPattern.MatchString(rid) {
			return true, errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
		}
		s.store.ServeUserAsset(w, r, filepath.Join(auth.UserDir, "assets", rid), parts[4], false)
		return true, nil
	}
	return false, nil
}

func (s *Server) preloadJSONBody(w http.ResponseWriter, r *http.Request, maxBytes int64) (*http.Request, error) {
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(60 * time.Second))
	body, err := s.readJSONBody(r, maxBytes)
	_ = rc.SetReadDeadline(time.Time{})
	if err != nil {
		return r, err
	}
	return r.WithContext(context.WithValue(r.Context(), preloadedBodyKey{}, body)), nil
}

func isLoopbackHost(host string) bool {
	trimmed := strings.TrimSpace(host)
	if trimmed == "" {
		return false
	}
	if h, _, err := net.SplitHostPort(trimmed); err == nil {
		trimmed = h
	}
	trimmed = strings.ToLower(strings.Trim(trimmed, "[]"))
	return trimmed == "127.0.0.1" || trimmed == "localhost" || trimmed == "::1"
}

func isLoopbackOrPrivateIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip4 := ip.To4(); ip4 != nil {
		ip = ip4
	}
	return ip.IsLoopback() || ip.IsPrivate()
}

func (s *Server) hasNonLoopbackAllowedOrigin() bool {
	for _, origin := range s.cfg.AllowedOrigins {
		u, err := url.Parse(strings.TrimSpace(origin))
		if err != nil || u.Host == "" {
			continue
		}
		if !isLoopbackHost(u.Host) {
			return true
		}
	}
	return false
}

func (s *Server) readJSONBody(r *http.Request, maxBytes int64) (map[string]any, error) {
	if cached, ok := r.Context().Value(preloadedBodyKey{}).(map[string]any); ok && cached != nil {
		return cached, nil
	}
	if w, ok := r.Context().Value(responseWriterKey{}).(http.ResponseWriter); ok && w != nil {
		rc := http.NewResponseController(w)
		_ = rc.SetReadDeadline(time.Now().Add(60 * time.Second))
		defer func() { _ = rc.SetReadDeadline(time.Time{}) }()
	}
	if maxBytes <= 0 {
		maxBytes = s.cfg.MaxBodyBytes
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > maxBytes {
		return nil, errAPI(http.StatusRequestEntityTooLarge, "BODY_TOO_LARGE", "")
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return map[string]any{}, nil
	}
	var payload map[string]any
	if err := json.Unmarshal(trimmed, &payload); err != nil {
		return nil, errAPI(http.StatusBadRequest, "INVALID_JSON", "")
	}
	if payload == nil {
		payload = map[string]any{}
	}
	if err := validatePromptLengths(payload); err != nil {
		return nil, err
	}
	return payload, nil
}

func validatePromptLengths(root map[string]any) error {
	stack := []any{root}
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		m, ok := cur.(map[string]any)
		if !ok {
			continue
		}
		for k, v := range m {
			if promptLenKeys[k] {
				if s, ok := v.(string); ok && len(s) > PromptMaxLength {
					return errAPI(http.StatusBadRequest, "PROMPT_TOO_LONG", "")
				}
			}
			if sub, ok := v.(map[string]any); ok {
				stack = append(stack, sub)
			} else if arr, ok := v.([]any); ok {
				stack = append(stack, arr...)
			}
		}
	}
	return nil
}

func splitPathParts(p string) []string {
	var parts []string
	for _, seg := range strings.Split(p, "/") {
		if seg != "" {
			parts = append(parts, seg)
		}
	}
	return parts
}

func bearerToken(r *http.Request) string {
	h := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(h) > 7 && strings.EqualFold(h[:7], "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func cleanLibraryID(raw string) (string, error) {
	dec, err := url.PathUnescape(raw)
	if err != nil {
		return "", errAPI(http.StatusBadRequest, "INVALID_PATH", "")
	}
	dec = strings.TrimSpace(dec)
	if !libraryIDPattern.MatchString(dec) {
		return "", errAPI(http.StatusBadRequest, "INVALID_ID", "")
	}
	return dec, nil
}

func cleanJobID(raw string) string {
	v := strings.TrimSpace(raw)
	if !jobIDPattern.MatchString(v) {
		return ""
	}
	return v
}

func rawString(v any) string {
	s, _ := v.(string)
	return s
}

func asIntVal(v any) (int64, bool) {
	switch x := v.(type) {
	case int:
		return int64(x), true
	case int64:
		return x, true
	case float64:
		return int64(x), true
	case json.Number:
		n, err := x.Int64()
		return n, err == nil
	default:
		return 0, false
	}
}

func newUUIDStr() string {
	return newHexID(4) + "-" + newHexID(2) + "-4" + newHexID(2)[1:] + "-8" + newHexID(2)[1:] + "-" + newHexID(6)
}
