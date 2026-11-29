package production

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

var promptLenKeys = map[string]bool{
	"prompt": true, "basePrompt": true, "rawPrompt": true,
	"generationPrompt": true, "negativePrompt": true,
	"rootPrompt": true, "finalPrompt": true,
}

var gwUserIDPattern = regexp.MustCompile(`^[1-9]\d*$`)

type Server struct {
	cfg        Config
	authStore  *sqliteauth.Store
	store      *UserStore
	gen        *GenerationManager
	httpClient *http.Client

	ipLimiter      *sqliteauth.FailureLimiter
	accountLimiter *sqliteauth.FailureLimiter

	loginMu       sync.Mutex
	loginAttempts []int64
	loginInFlight int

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

	s.gen = NewGenerationManager(cfg, s.store, s.authStore)
	return s
}

func (s *Server) StartupError() error {
	return s.startupErr
}

func (s *Server) AuthStore() *sqliteauth.Store {
	return s.authStore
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
	if !hasAuthHeader && r.Method == http.MethodGet && len(parts) == 3 && parts[1] == "library" {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return err
		}
		rawCases, _, err := s.store.ReadLibrary(nil)
		if err != nil {
			return err
		}
		for _, item := range rawCases {
			if fmt.Sprint(item["id"]) == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "case": s.store.SanitizeLibraryDetail(item)})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "LIBRARY_ITEM_NOT_FOUND", "")
	}
	if r.Method == http.MethodGet && parts[1] == "library-assets" {
		s.store.ServeLibraryAsset(w, r, parts)
		return nil
	}

	auth, err := s.authenticate(r)
	if err != nil {
		return err
	}

	isStream := parts[1] == "generation-jobs" && len(parts) == 3 && parts[2] == "stream"
	if !isStream {
		switch parts[1] {
		case "history", "session", "community-prompts", "backup", "generation-jobs", "library":
			unlock := s.store.userLocks.Acquire(auth.UserKey)
			defer unlock()
			if err := s.store.RecoverUserRestore(auth.UserDir); err != nil {
				return err
			}
		}
	}

	if r.Method == http.MethodGet && len(parts) == 3 && parts[1] == "agent" && parts[2] == "context" {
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
				"mode": firstNonEmpty(strField(j, "mode"), "image"), "model": strField(j, "model"),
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
				"library":              "/studio-api/library",
			},
		})
		return nil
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
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		if s.cfg.AuthMode == "standalone" && strField(body, "apiKeySource") == "platform" {
			cat, err := s.authStore.PlatformCatalog(s.authStore.GetBillingSettings().CreditsEnabled)
			if err != nil {
				return err
			}
			pid := strField(body, "platformProviderId")
			for _, p := range cat.Providers {
				if p.ID == pid {
					writeJSON(w, http.StatusOK, map[string]any{"ok": true, "models": map[string]any{"data": p.Models}})
					return nil
				}
			}
			return errAPI(http.StatusForbidden, "PLATFORM_PROVIDER_UNAVAILABLE", "")
		}
		var apiKey, base, pType string
		if s.cfg.AuthMode == "standalone" {
			rt, err := s.resolveStandaloneProvider(body, auth.UserID())
			if err != nil {
				return err
			}
			apiKey, base, pType = rt.APIKey, rt.GatewayBaseURL, rt.ProviderType
		} else {
			apiKey = strField(body, "apiKey")
			pType = s.gatewayRuntimeType(firstNonEmpty(strField(body, "providerType"), strField(body, "providerId")))
			base = s.resolveGatewayBase(strField(body, "gatewayBaseUrl"), pType)
		}
		if apiKey == "" {
			return errAPI(http.StatusBadRequest, "MODEL_SYNC_API_KEY_REQUIRED", "")
		}
		modelsPayload, err := s.fetchGatewayModels(r.Context(), apiKey, base, pType)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "models": annotateGatewayModels(modelsPayload, pType)})
		return nil
	}

	if r.Method == http.MethodGet && len(parts) == 2 && parts[1] == "backup" {
		backup, err := s.store.BuildUserBackup(auth, "manual")
		if err != nil {
			return err
		}
		stamp := strings.NewReplacer(":", "-", ".", "-").Replace(strField(backup, "createdAt"))
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="image-agent-studio-backup-%s.json"`, stamp))
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, backup)
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 3 && parts[1] == "backup" && parts[2] == "restore" {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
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
			return errAPI(http.StatusConflict, "BACKUP_RESTORE_JOBS_ACTIVE", "")
		}
		res, err := s.store.RestoreUserBackup(auth, body)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, res)
		return nil
	}

	if parts[1] == "session" && len(parts) == 2 {
		switch r.Method {
		case http.MethodGet:
			sid := limitText(r.URL.Query().Get("sessionId"), 120)
			sess, err := s.store.ReadSession(auth.UserDir, sid)
			if err != nil {
				return err
			}
			if sid != "" && sess == nil {
				leg, _ := s.store.ReadSession(auth.UserDir, "")
				if leg != nil && strField(leg, "sessionId") == sid {
					sess = leg
				}
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "session": sess})
			return nil
		case http.MethodPost:
			body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
			if err != nil {
				return err
			}
			reqSID := limitText(r.URL.Query().Get("sessionId"), 120)
			if strField(body, "sessionId") == "" && reqSID != "" {
				body["sessionId"] = reqSID
			}
			sess, err := s.store.SanitizeSession(auth, body)
			if err != nil {
				return err
			}
			sid := firstNonEmpty(strField(sess, "sessionId"), reqSID)
			if err := s.store.WriteSession(auth.UserDir, sess, sid); err != nil {
				return err
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "session": sess})
			return nil
		case http.MethodDelete:
			sid := limitText(r.URL.Query().Get("sessionId"), 120)
			if sp, err := s.store.SessionPath(auth.UserDir, sid); err == nil {
				_ = os.Remove(sp)
			}
			if aid, err := s.store.SessionAssetID(sid); err == nil {
				_ = os.RemoveAll(filepath.Join(auth.UserDir, "assets", aid))
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
			return nil
		}
	}

	if isStream && r.Method == http.MethodGet {
		s.gen.ServeStream(w, r, auth)
		return nil
	}
	if parts[1] == "generation-jobs" && len(parts) == 2 && r.Method == http.MethodGet {
		sid := limitText(r.URL.Query().Get("sessionId"), 120)
		limit := parseLimitQuery(r, "limit", 40, s.cfg.JobLimit)
		jobs, err := s.store.ReadJobs(auth.UserDir)
		if err != nil {
			return err
		}
		var out []map[string]any
		for _, j := range jobs {
			if sid == "" || strField(j, "sessionId") == sid {
				out = append(out, j)
			}
			if len(out) >= limit {
				break
			}
		}
		if out == nil {
			out = []map[string]any{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "jobs": out})
		return nil
	}
	if parts[1] == "generation-jobs" && len(parts) == 2 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		job, rt, err := s.buildJobAndRuntime(body, auth)
		if err != nil {
			return err
		}
		jobs, err := s.store.ReadJobs(auth.UserDir)
		if err != nil {
			return err
		}
		jid := strField(job, "id")
		for _, existing := range jobs {
			if strField(existing, "id") == jid {
				writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": existing, "duplicate": true})
				return nil
			}
		}
		fp := strField(job, "fingerprint")
		if fp != "" {
			for _, existing := range jobs {
				if strField(existing, "fingerprint") == fp && strField(existing, "sessionId") == strField(job, "sessionId") && isActiveJobStatus(strField(existing, "status")) {
					writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": existing, "duplicate": true})
					return nil
				}
			}
		}
		if s.cfg.AuthMode == "standalone" && s.authStore != nil && auth.User != nil {
			cost := rt.CostAmount
			unit := rt.CostUnit
			qty := rt.CostQuantity
			op := rt.Operation
			if rt.APIKeySource != "platform" {
				c, u, q, _ := s.authStore.CalculateJobCost(strField(job, "mode"), strField(job, "route"), intField(job, "count", 1))
				cost, unit, qty = c, u, q
				op = strField(job, "mode")
			}
			if cost > 0 {
				meta := map[string]any{
					"jobId": jid, "mode": strField(job, "mode"), "route": strField(job, "route"),
					"model": strField(job, "model"), "operation": op, "unit": unit, "quantity": qty,
					"source": rt.APIKeySource, "platformProviderId": rt.PlatformProviderID,
					"connectionFingerprint": rt.ConnectionFingerprint,
				}
				resv, err := s.authStore.ReserveCredits(auth.User.ID, cost, "generation:"+jid, meta, false)
				if err != nil {
					return err
				}
				job["billing"] = map[string]any{
					"amount": cost, "unit": unit, "quantity": qty, "source": rt.APIKeySource,
					"status": "reserved", "chargeReference": "generation:" + jid,
					"refundReference": "generation-refund:" + jid, "balanceAfter": resv.Balance,
				}
			}
		}
		nextJobs := append([]map[string]any{job}, jobs...)
		if err := s.store.WriteJobs(auth.UserDir, nextJobs); err != nil {
			if billing, ok := job["billing"].(map[string]any); ok && s.authStore != nil && auth.User != nil {
				_, _ = s.authStore.RefundCredits(auth.User.ID, int64(intField(billing, "amount", 0)), "generation-refund:"+jid, "generation:"+jid, nil)
			}
			return err
		}
		s.gen.emitStreamEvent(auth.UserKey, "job", job)
		s.gen.Enqueue(auth, job, rt, "")
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": job})
		return nil
	}
	if parts[1] == "generation-jobs" && len(parts) == 3 && r.Method == http.MethodGet {
		jid := cleanJobID(parts[2])
		if jid == "" {
			return errAPI(http.StatusBadRequest, "JOB_ID_INVALID", "")
		}
		jobs, _ := s.store.ReadJobs(auth.UserDir)
		for _, j := range jobs {
			if strField(j, "id") == jid {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": j})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "GENERATION_JOB_NOT_FOUND", "")
	}
	if parts[1] == "generation-jobs" && len(parts) == 3 && r.Method == http.MethodDelete {
		jid := cleanJobID(parts[2])
		if jid == "" {
			return errAPI(http.StatusBadRequest, "JOB_ID_INVALID", "")
		}
		job, err := s.gen.Cancel(auth, jid)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": job})
		return nil
	}

	if r.Method == http.MethodGet && parts[1] == "library" && len(parts) == 2 {
		_, payload, err := s.store.ReadLibrary(&auth)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, PaginateLibraryPayload(payload, r))
		return nil
	}
	if r.Method == http.MethodGet && parts[1] == "library" && len(parts) == 3 {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return err
		}
		rawCases, _, err := s.store.ReadLibrary(&auth)
		if err != nil {
			return err
		}
		for _, item := range rawCases {
			if fmt.Sprint(item["id"]) == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "case": s.store.SanitizeLibraryDetail(item)})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "LIBRARY_ITEM_NOT_FOUND", "")
	}

	if parts[1] == "community-prompts" && len(parts) == 2 && r.Method == http.MethodGet {
		items, err := s.store.ReadVisibleCommunityPrompts(&auth)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "items": items})
		return nil
	}
	if parts[1] == "community-prompts" && len(parts) == 2 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		vis := strField(body, "visibility")
		if vis == "public" && body["publicationConfirmed"] != true {
			return errAPI(http.StatusBadRequest, "PUBLICATION_CONFIRMATION_REQUIRED", "")
		}
		prompt := multilineLimit(body["prompt"], PromptMaxLength)
		if prompt == "" {
			return errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
		}
		nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
		id := "share-" + newUUIDStr()
		img, _ := s.store.StoreSharedResultURL(auth.UserDir, id, strField(body, "image"))
		if vis != "public" {
			vis = "private"
		}
		item := SanitizeCommunityPrompt(map[string]any{
			"id": id, "title": body["title"], "prompt": prompt,
			"generationPrompt": firstNonEmpty(strField(body, "generationPrompt"), prompt),
			"promptPreview":    firstNonEmpty(strField(body, "promptPreview"), prompt),
			"category":         firstNonEmpty(strField(body, "category"), "Community Prompts"),
			"note": body["note"], "image": img, "imageAlt": body["imageAlt"],
			"generation": body["generation"], "tags": body["tags"],
			"visibility": vis, "createdAt": nowISO, "updatedAt": nowISO, "sourceName": "User shared",
		})
		if vis == "public" {
			published, pubErr := s.store.PublishPublicCommunityPrompt(auth, item)
			_ = os.RemoveAll(filepath.Join(auth.UserDir, "assets", id))
			if pubErr != nil {
				return pubErr
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": published})
			return nil
		}
		own, _ := s.store.ReadCommunityPrompts(auth.UserDir)
		saved, err := s.store.WriteCommunityPrompts(auth.UserDir, append([]map[string]any{item}, own...))
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": saved[0]})
		return nil
	}
	if parts[1] == "community-prompts" && len(parts) == 3 && r.Method == http.MethodDelete {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return err
		}
		if err := s.store.WithdrawPublicCommunityPrompt(auth, id); err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return nil
	}
	if parts[1] == "community-prompts" && len(parts) == 4 && parts[3] == "reaction" && r.Method == http.MethodPost {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return err
		}
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		action := limitText(strField(body, "action"), 20)
		if item, found, rErr := s.store.ReactPublicCommunityPrompt(auth, id, action); rErr != nil {
			return rErr
		} else if found {
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": item})
			return nil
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
			return errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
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
			return errAPI(http.StatusBadRequest, "ACTION_NOT_SUPPORTED", "")
		}
		it["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
		items[idx] = it
		_, _ = s.store.WriteCommunityPrompts(auth.UserDir, items)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "item": SanitizeCommunityPrompt(it)})
		return nil
	}

	if parts[1] == "prompt-presets" && len(parts) == 3 && r.Method == http.MethodGet {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return err
		}
		for _, p := range PromptPresets {
			if p["id"] == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "preset": p})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "PROMPT_PRESET_NOT_FOUND", "")
	}
	if parts[1] == "video-inspirations" && len(parts) == 3 && r.Method == http.MethodGet {
		id, err := cleanLibraryID(parts[2])
		if err != nil {
			return err
		}
		for _, v := range VideoInspirations {
			if v["id"] == id {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "inspiration": v})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "VIDEO_INSPIRATION_NOT_FOUND", "")
	}

	if parts[1] == "history" && len(parts) == 2 && r.Method == http.MethodGet {
		recs, err := s.store.ReadRecords(auth.UserDir)
		if err != nil {
			return err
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
		return nil
	}
	if parts[1] == "history" && len(parts) == 2 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		rec, err := s.store.SanitizeRecord(auth, body)
		if err != nil {
			return err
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
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "record": rec})
		return nil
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
		return nil
	}
	if parts[1] == "history" && len(parts) == 3 && r.Method == http.MethodDelete {
		rid := parts[2]
		if !recordIDPattern.MatchString(rid) {
			return errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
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
		return nil
	}
	if parts[1] == "history" && len(parts) == 5 && parts[3] == "assets" && r.Method == http.MethodGet {
		rid := parts[2]
		if !recordIDPattern.MatchString(rid) {
			return errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
		}
		s.store.ServeUserAsset(w, r, filepath.Join(auth.UserDir, "assets", rid), parts[4], false)
		return nil
	}

	w.Header().Set("Allow", "GET, POST, DELETE, OPTIONS")
	return errAPI(http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "")
}

// --- Auth, Gateway, Embedded, Admin Routes ---

func (s *Server) handleGatewayRoute(w http.ResponseWriter, r *http.Request, parts []string) error {
	if s.cfg.AuthMode != "gateway" || r.Method != http.MethodGet {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	base := strings.TrimSuffix(s.cfg.AIGatewayBaseURL, "/v1")
	base = strings.TrimSuffix(base, "/api/v1")
	if len(parts) == 3 && parts[2] == "config" {
		gwBase := ""
		if base != "" {
			gwBase = base + "/v1"
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "type": s.cfg.GatewayType, "credentialMode": s.cfg.GatewayAuth,
			"configured": base != "", "siteUrl": base, "gatewayBaseUrl": gwBase,
		})
		return nil
	}
	auth, err := s.authenticate(r)
	if err != nil {
		return err
	}
	if len(parts) == 4 && (parts[2]+"/"+parts[3] == "auth/me" || parts[2]+"/"+parts[3] == "user/profile") {
		writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": auth.GwUser})
		return nil
	}
	if parts[2] == "keys" && (len(parts) == 3 || len(parts) == 4) {
		token := bearerToken(r)
		if s.cfg.GatewayAuth == "api-key" {
			item := map[string]any{"id": 1, "name": "当前 API Key", "status": "active", "key": token}
			if len(parts) == 3 {
				writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": []any{item}})
			} else {
				writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": item})
			}
			return nil
		}
		ep := "/api/v1/keys?page=1&page_size=50"
		if s.cfg.GatewayType == "newapi" {
			ep = "/api/token/?p=0&page_size=50"
		}
		payload, err := s.gatewayAccountRequest(r.Context(), ep, token, base, fmt.Sprint(auth.GwUser["id"]))
		if err != nil {
			return err
		}
		var list []map[string]any
		switch x := payload.(type) {
		case []any:
			for _, it := range x {
				if m, ok := it.(map[string]any); ok {
					list = append(list, m)
				}
			}
		case map[string]any:
			for _, k := range []string{"items", "list", "keys"} {
				if arr, ok := x[k].([]any); ok {
					for _, it := range arr {
						if m, ok := it.(map[string]any); ok {
							list = append(list, m)
						}
					}
					break
				}
			}
		}
		items := make([]map[string]any, 0, len(list))
		for _, it := range list {
			keyStr := firstNonEmpty(strField(it, "key"), strField(it, "plain"))
			if s.cfg.GatewayType != "sub2api" || strings.Contains(keyStr, "*") {
				keyStr = ""
			}
			items = append(items, map[string]any{"id": it["id"], "name": it["name"], "status": it["status"], "key": keyStr})
		}
		if len(parts) == 3 {
			writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": items})
			return nil
		}
		if !gwUserIDPattern.MatchString(parts[3]) {
			return errAPI(http.StatusBadRequest, "GATEWAY_KEY_ID_INVALID", "")
		}
		for _, it := range items {
			if fmt.Sprint(it["id"]) == parts[3] {
				if strField(it, "key") != "" {
					writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": it})
					return nil
				}
				dep := fmt.Sprintf("/api/v1/keys/%s", parts[3])
				meth := http.MethodGet
				if s.cfg.GatewayType == "newapi" {
					dep = fmt.Sprintf("/api/token/%s/key", parts[3])
					meth = http.MethodPost
				}
				det, dErr := s.gatewayRequestMethod(r.Context(), meth, dep, token, base, fmt.Sprint(auth.GwUser["id"]))
				if dErr != nil {
					return dErr
				}
				dm, _ := det.(map[string]any)
				sec := firstNonEmpty(strField(dm, "key"), strField(dm, "plain"))
				if sec == "" || strings.Contains(sec, "*") {
					return errAPI(http.StatusUnprocessableEntity, "GATEWAY_KEY_UNAVAILABLE", "")
				}
				it["key"] = sec
				writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": it})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "GATEWAY_KEY_NOT_FOUND", "")
	}
	return errAPI(http.StatusNotFound, "NOT_FOUND", "")
}

func (s *Server) handleEmbeddedAuthRoute(w http.ResponseWriter, r *http.Request) error {
	gwEmbedded := s.cfg.AuthMode == "gateway" && s.cfg.GatewayType == "sub2api" && s.cfg.GatewayAuth == "account"
	if !gwEmbedded && (s.cfg.AuthMode != "standalone" || s.authStore == nil) {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	maxBytes := maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes)
	body, err := s.readJSONBody(r, maxBytes)
	if err != nil {
		return err
	}
	parentOrigin := strings.TrimRight(strField(body, "parentOrigin"), "/")
	if gwEmbedded || len(s.cfg.EmbedOrigins) > 0 {
		allowed := false
		for _, o := range s.cfg.EmbedOrigins {
			if o == parentOrigin {
				allowed = true
				break
			}
		}
		if !allowed {
			return errAPI(http.StatusForbidden, "EMBED_ORIGIN_NOT_ALLOWED", "")
		}
	}
	token := strings.TrimSpace(strField(body, "token"))
	if token == "" || len(token) > 4096 {
		return errAPI(http.StatusUnauthorized, "EMBED_TOKEN_REQUIRED", "")
	}

	if gwEmbedded {
		base := strings.TrimSuffix(strings.TrimSuffix(s.cfg.AIGatewayBaseURL, "/v1"), "/api/v1")
		u, err := s.fetchGatewayProfile(r.Context(), base, token, "")
		if err != nil {
			return err
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
			"session": map[string]any{
				"accessToken": token, "user": u, "gatewayType": s.cfg.GatewayType,
				"credentialMode": s.cfg.GatewayAuth, "gatewaySiteUrl": base,
				"gatewayBaseUrl": base + "/v1",
			},
		})
		return nil
	}

	if s.cfg.EmbedGatewayBaseURL == "" {
		return errAPI(http.StatusServiceUnavailable, "GATEWAY_AUTH_NOT_CONFIGURED", "")
	}
	payload, err := s.gatewayAccountRequest(r.Context(), "/api/v1/auth/me", token, s.cfg.EmbedGatewayBaseURL, "")
	if err != nil {
		var ae *APIError
		if errors.As(err, &ae) && ae.Status == http.StatusNotFound {
			payload, err = s.gatewayAccountRequest(r.Context(), "/api/v1/user/profile", token, s.cfg.EmbedGatewayBaseURL, "")
		}
		if err != nil {
			var ae2 *APIError
			if errors.As(err, &ae2) && ae2.Status == http.StatusUnauthorized {
				return errAPI(http.StatusUnauthorized, "EMBED_AUTH_INVALID", "")
			}
			return errAPI(http.StatusServiceUnavailable, "EMBED_AUTH_UNAVAILABLE", "")
		}
	}
	pm, _ := payload.(map[string]any)
	subUser, _ := pm["user"].(map[string]any)
	extUID := firstNonEmpty(strField(pm, "id"), strField(subUser, "id"), strField(pm, "email"), strField(pm, "username"))
	if extUID == "" {
		return errAPI(http.StatusUnauthorized, "EMBED_USER_ID_MISSING", "")
	}
	user, err := s.authStore.EnsureExternalUser("embedded-gateway", extUID)
	if err != nil {
		return err
	}
	sess, err := s.authStore.CreateSessionForUser(user.ID)
	if err != nil {
		return err
	}
	s.authStore.SecureDatabaseFiles()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "token": sess.Token, "tokenType": sess.TokenType,
		"expiresAt": sess.ExpiresAt, "user": sess.User,
	})
	return nil
}

func (s *Server) handleStandaloneAuthRoute(w http.ResponseWriter, r *http.Request, parts []string) error {
	if s.authStore == nil {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "config" {
		settings := s.authStore.GetBillingSettings()
		bonus := int64(0)
		if settings.CreditsEnabled {
			bonus = settings.RegistrationBonusCredits
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
			"registration": map[string]any{
				"enabled": s.cfg.AuthRegistrationMode == "open" && settings.RegistrationEnabled,
				"bonusCredits": bonus, "passwordMinLength": s.cfg.AuthPasswordMinLength,
			},
			"credits":  map[string]any{"enabled": settings.CreditsEnabled},
			"recharge": map[string]any{"enabled": settings.CreditsEnabled && settings.RechargeEnabled, "creditCodeEnabled": settings.CreditsEnabled && settings.CreditCodeEnabled, "shopUrl": settings.RechargeShopURL},
			"providerConnections": map[string]any{
				"enabled": settings.ProviderBindingEnabled && s.authStore.MasterKeyConfigured(),
				"providers": []string{"sub2api-compatible", "newapi-compatible"},
			},
		})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 4 && parts[2] == "password" && parts[3] == "reset" {
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ident := strField(body, "identifier")
		ipKey := s.clientIP(r)
		accKey := "reset:" + strings.ToLower(limitText(ident, 254))
		if err := s.requireLoginCapacity(ipKey, accKey); err != nil {
			return err
		}
		defer s.releaseLoginWork()
		user, err := s.authStore.ResetPassword(ident, strField(body, "token"), strField(body, "password"))
		if err != nil {
			if s.ipLimiter != nil {
				_, _ = s.ipLimiter.RecordFailure(ipKey)
			}
			if s.accountLimiter != nil {
				_, _ = s.accountLimiter.RecordFailure(accKey)
			}
			return err
		}
		if s.accountLimiter != nil {
			s.accountLimiter.Reset(accKey)
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": user})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "register" {
		settings := s.authStore.GetBillingSettings()
		if s.cfg.AuthRegistrationMode != "open" || !settings.RegistrationEnabled {
			return errAPI(http.StatusForbidden, "REGISTRATION_DISABLED", "")
		}
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ident := firstNonEmpty(strField(body, "email"), strField(body, "username"))
		ipKey := s.clientIP(r)
		accKey := strings.ToLower(limitText(ident, 254))
		if accKey == "" {
			accKey = "<invalid>"
		}
		if err := s.requireLoginCapacity(ipKey, accKey); err != nil {
			return err
		}
		defer s.releaseLoginWork()
		user, err := s.authStore.Register(strField(body, "email"), strField(body, "username"), rawString(body["password"]))
		if err != nil {
			return err
		}
		res, err := s.authStore.Login(user.Email, rawString(body["password"]), ipKey+":"+strings.ToLower(user.Email))
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{
			"ok": true, "token": res.Token, "tokenType": res.TokenType, "expiresAt": res.ExpiresAt, "user": res.User,
		})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "login" {
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ident := firstNonEmpty(strField(body, "identifier"), strField(body, "email"), strField(body, "username"))
		ipKey := s.clientIP(r)
		accKey := strings.ToLower(limitText(ident, 254))
		if accKey == "" {
			accKey = "<invalid>"
		}
		if err := s.requireLoginCapacity(ipKey, accKey); err != nil {
			return err
		}
		defer s.releaseLoginWork()
		res, err := s.authStore.Login(ident, rawString(body["password"]), ipKey+":"+accKey)
		if err != nil {
			var sae *sqliteauth.AuthError
			if errors.As(err, &sae) && (sae.Code == "INVALID_CREDENTIALS" || sae.Code == "ACCOUNT_DISABLED") {
				_, _ = s.ipLimiter.RecordFailure(ipKey)
				_, _ = s.accountLimiter.RecordFailure(accKey)
			}
			return err
		}
		s.accountLimiter.Reset(accKey)
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "token": res.Token, "tokenType": res.TokenType, "expiresAt": res.ExpiresAt, "user": res.User,
		})
		return nil
	}

	auth, err := s.authenticate(r)
	if err != nil {
		return err
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "platform-models" {
		cat, err := s.authStore.PlatformCatalog(s.authStore.GetBillingSettings().CreditsEnabled)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "creditsEnabled": cat.CreditsEnabled, "providers": cat.Providers})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "logout" {
		loggedOut, err := s.authStore.Logout(bearerToken(r))
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "loggedOut": loggedOut})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "me" {
		u, err := s.authStore.GetUserWithBilling(auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": u, "session": auth.Session})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "credits" {
		c, err := s.authStore.GetCreditSummary(auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credits": c})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 4 && parts[2] == "credits" && parts[3] == "transactions" {
		lim := parseLimitQuery(r, "limit", 50, 200)
		c, err := s.authStore.GetCreditSummary(auth.User.ID)
		if err != nil {
			return err
		}
		txs, err := s.authStore.ListCreditTransactions(auth.User.ID, lim)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credits": c, "transactions": txs})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 4 && parts[2] == "credits" && parts[3] == "redeem" {
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ipKey := s.clientIP(r)
		accKey := "redeem:" + auth.User.ID
		if err := s.requireLoginCapacity(ipKey, accKey); err != nil {
			return err
		}
		defer s.releaseLoginWork()
		res, err := s.authStore.RedeemCreditCode(auth.User.ID, strField(body, "code"))
		if err != nil {
			if s.ipLimiter != nil {
				_, _ = s.ipLimiter.RecordFailure(ipKey)
			}
			if s.accountLimiter != nil {
				_, _ = s.accountLimiter.RecordFailure(accKey)
			}
			return err
		}
		if s.accountLimiter != nil {
			s.accountLimiter.Reset(accKey)
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credits": res})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "provider-connections" {
		conns, err := s.authStore.ListProviderConnections(auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connections": conns})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "provider-connections" {
		if !s.authStore.GetBillingSettings().ProviderBindingEnabled {
			return errAPI(http.StatusForbidden, "PROVIDER_BINDING_DISABLED", "")
		}
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		conn, err := s.authStore.BindProviderConnection(r.Context(), sqliteauth.BindProviderConnectionInput{
			UserID:       auth.User.ID,
			ProviderType: strField(body, "providerType"),
			BaseURL:      strField(body, "baseUrl"),
			Identifier:   strField(body, "identifier"),
			Username:     strField(body, "username"),
			Password:     rawString(body["password"]),
			AccessToken:  strField(body, "accessToken"),
			APIKey:       strField(body, "apiKey"),
		})
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "connection": conn})
		return nil
	}
	if r.Method == http.MethodDelete && len(parts) == 4 && parts[2] == "provider-connections" {
		cid, err := url.PathUnescape(parts[3])
		if err != nil {
			return errAPI(http.StatusBadRequest, "INVALID_PATH", "")
		}
		if err := s.authStore.RemoveProviderConnection(auth.User.ID, cid); err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": true})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 5 && parts[2] == "provider-connections" && parts[4] == "test" {
		cid, err := url.PathUnescape(parts[3])
		if err != nil {
			return errAPI(http.StatusBadRequest, "INVALID_PATH", "")
		}
		conn, err := s.authStore.TestProviderConnection(r.Context(), auth.User.ID, cid)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connection": conn})
		return nil
	}

	if parts[2] != "admin" {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	if auth.User == nil || auth.User.Role != "admin" {
		return errAPI(http.StatusForbidden, "ADMIN_REQUIRED", "")
	}

	if r.Method == http.MethodGet && len(parts) == 4 && parts[3] == "system" {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
			"system": map[string]any{
				"registrationMode":          s.cfg.AuthRegistrationMode,
				"passwordMinLength":         s.cfg.AuthPasswordMinLength,
				"sessionTtlMs":              s.cfg.AuthSessionTTL.Milliseconds(),
				"providerSecretsConfigured": s.authStore.MasterKeyConfigured(),
				"allowPrivateProviderUrls":  s.cfg.AllowPrivateProviderURLs,
				"userProviderOnly":          s.cfg.UserProviderOnly,
				"jobConcurrency":            s.cfg.JobConcurrency,
				"jobTimeoutMs":              s.cfg.JobTimeout.Milliseconds(),
				"maxImageBytes":             s.cfg.MaxImageBytes,
				"maxVideoBytes":             s.cfg.MaxVideoBytes,
				"storage":                   "sqlite",
				"runtime":                   "go",
			},
		})
		return nil
	}

	if parts[3] == "providers" {
		if r.Method == http.MethodGet && len(parts) == 4 {
			list, err := s.authStore.ListPlatformProviders()
			if err != nil {
				return err
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "providers": list})
			return nil
		}
		if r.Method == http.MethodPost && (len(parts) == 4 || len(parts) == 5) {
			body, err := s.readJSONBody(r, 1024*1024)
			if err != nil {
				return err
			}
			pid := ""
			if len(parts) == 5 {
				pid, _ = url.PathUnescape(parts[4])
			}
			p, err := s.authStore.SavePlatformProvider(body, pid)
			if err != nil {
				return err
			}
			s.authStore.SecureDatabaseFiles()
			st := http.StatusOK
			if len(parts) == 4 {
				st = http.StatusCreated
			}
			writeJSON(w, st, map[string]any{"ok": true, "provider": p})
			return nil
		}
		if r.Method == http.MethodDelete && len(parts) == 5 {
			pid, _ := url.PathUnescape(parts[4])
			if err := s.authStore.RemovePlatformProvider(pid); err != nil {
				return err
			}
			s.authStore.SecureDatabaseFiles()
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": true})
			return nil
		}
		if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "models" {
			pid, _ := url.PathUnescape(parts[4])
			p, err := s.authStore.SyncPlatformProvider(r.Context(), pid)
			if err != nil {
				return err
			}
			s.authStore.SecureDatabaseFiles()
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "provider": p})
			return nil
		}
		return errAPI(http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "")
	}

	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "update" && parts[4] == "status" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "update": s.readManualUpdateStatus()})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 4 && parts[3] == "update" {
		upd, err := s.requestManualUpdate()
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "update": upd})
		return nil
	}

	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "billing" && parts[4] == "settings" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "settings": s.authStore.GetBillingSettings()})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 5 && parts[3] == "billing" && parts[4] == "settings" {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		set, err := s.authStore.UpdateBillingSettings(body, auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "settings": set})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "billing" && parts[4] == "stats" {
		stats, err := s.authStore.GetBillingStats()
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "stats": stats})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "billing" && parts[4] == "codes" {
		codes, err := s.authStore.ListCreditCodes(parseLimitQuery(r, "limit", 200, 500))
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "codes": codes})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 5 && parts[3] == "billing" && parts[4] == "codes" {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		amt, _ := asIntVal(body["amount"])
		code, err := s.authStore.CreateCreditCode(amt, strField(body, "code"), strField(body, "expiresAt"), strField(body, "note"), auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "code": code})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 7 && parts[3] == "billing" && parts[4] == "codes" && parts[6] == "disable" {
		cid, _ := url.PathUnescape(parts[5])
		code, err := s.authStore.DisableCreditCode(cid)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "code": code})
		return nil
	}

	if parts[3] != "users" {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	if r.Method == http.MethodGet && len(parts) == 4 {
		users, err := s.authStore.ListUsersWithBilling(true)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "users": users})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 4 {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		role := firstNonEmpty(strings.ToLower(strField(body, "role")), "user")
		u, err := s.authStore.CreateUser(strField(body, "email"), strField(body, "username"), rawString(body["password"]), role)
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "user": u})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "disable" {
		uid, _ := url.PathUnescape(parts[4])
		u, err := s.authStore.DisableUser(uid)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": u})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "password-reset" {
		uid, _ := url.PathUnescape(parts[4])
		tok, exp, u, err := s.authStore.CreatePasswordResetToken(uid, auth.User.ID, sqliteauth.DefaultResetTTL)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "token": tok, "expiresAt": exp, "user": u})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "credits" {
		uid, _ := url.PathUnescape(parts[4])
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		amt, _ := asIntVal(body["amount"])
		c, err := s.authStore.AdjustCredits(uid, amt, strField(body, "reason"), strField(body, "referenceId"))
		if err != nil {
			return err
		}
		u, _ := s.authStore.GetUserWithBilling(uid)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": u, "credits": c})
		return nil
	}

	w.Header().Set("Allow", "GET, POST, OPTIONS")
	return errAPI(http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "")
}

// --- Helpers: Auth, Prompt Routes, Job Building, CORS, Static ---

func (s *Server) authenticate(r *http.Request) (AuthContext, error) {
	token := bearerToken(r)
	if token == "" {
		return AuthContext{}, errAPI(http.StatusUnauthorized, "AUTH_REQUIRED", "")
	}
	if s.cfg.AuthMode == "standalone" {
		res, err := s.authStore.VerifySession(token)
		if err != nil {
			return AuthContext{}, err
		}
		uk, udir, err := s.store.StandaloneAuthDir(res.User.ID)
		if err != nil {
			return AuthContext{}, err
		}
		u := res.User
		sess := res.Session
		return AuthContext{User: &u, Session: &sess, UserKey: uk, UserDir: udir}, nil
	}
	if s.cfg.AuthMode == "local" {
		key := sha256Hex("local:" + token)
		return AuthContext{
			GwUser:  map[string]any{"id": "local-workspace", "username": "Local Workspace"},
			UserKey: key,
			UserDir: filepath.Join(s.cfg.DataDir, "users", key),
		}, nil
	}
	base := strings.TrimSuffix(strings.TrimSuffix(s.cfg.AIGatewayBaseURL, "/v1"), "/api/v1")
	u, err := s.fetchGatewayProfile(r.Context(), base, token, r.Header.Get("New-Api-User"))
	if err != nil {
		return AuthContext{}, err
	}
	idStr := fmt.Sprint(u["id"])
	storageIdent := idStr
	if s.cfg.GatewayType == "newapi" && s.cfg.GatewayAuth == "account" {
		storageIdent = fmt.Sprintf("newapi:%s:%s", base, idStr)
	}
	key := sha256Hex(storageIdent)
	return AuthContext{
		GwUser:  u,
		UserKey: key,
		UserDir: filepath.Join(s.cfg.DataDir, "users", key),
	}, nil
}

func (s *Server) fetchGatewayProfile(ctx context.Context, base, token, newApiUser string) (map[string]any, error) {
	if s.cfg.GatewayAuth == "api-key" {
		if _, err := s.gatewayAccountRequest(ctx, "/v1/models", token, base, ""); err != nil {
			return nil, err
		}
		keyHash := sha256Hex(s.cfg.GatewayType + ":" + base + "\x00" + token)
		return map[string]any{"id": "gateway-key:" + keyHash, "username": "API Key 工作区"}, nil
	}
	var payload any
	var err error
	if s.cfg.GatewayType == "newapi" {
		payload, err = s.gatewayAccountRequest(ctx, "/api/user/self", token, base, newApiUser)
	} else {
		payload, err = s.gatewayAccountRequest(ctx, "/api/v1/auth/me", token, base, "")
		if err != nil {
			var ae *APIError
			if errors.As(err, &ae) && ae.Status == http.StatusNotFound {
				payload, err = s.gatewayAccountRequest(ctx, "/api/v1/user/profile", token, base, "")
			}
		}
	}
	if err != nil {
		return nil, err
	}
	m, _ := payload.(map[string]any)
	sub, _ := m["user"].(map[string]any)
	uid := firstNonEmpty(strField(m, "id"), strField(sub, "id"))
	if uid == "" {
		if v, ok := m["id"]; ok && v != nil && fmt.Sprint(v) != "<nil>" {
			uid = fmt.Sprint(v)
		} else if v, ok := sub["id"]; ok && v != nil && fmt.Sprint(v) != "<nil>" {
			uid = fmt.Sprint(v)
		}
	}
	if uid == "" {
		return nil, errAPI(http.StatusUnauthorized, "GATEWAY_USER_ID_MISSING", "")
	}
	return map[string]any{
		"id":       uid,
		"username": firstNonEmpty(strField(m, "username"), strField(sub, "username")),
		"email":    strField(m, "email"),
		"balance":  m["balance"],
	}, nil
}

func (s *Server) gatewayAccountRequest(ctx context.Context, ep, token, base, userID string) (any, error) {
	return s.gatewayRequestMethod(ctx, http.MethodGet, ep, token, base, userID)
}

func (s *Server) gatewayRequestMethod(ctx context.Context, method, ep, token, base, userID string) (any, error) {
	if base == "" {
		return nil, errAPI(http.StatusServiceUnavailable, "GATEWAY_AUTH_NOT_CONFIGURED", "")
	}
	if err := netguard.ValidateOutboundURL(base, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return nil, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	if token == "" || len(token) > 4096 {
		return nil, errAPI(http.StatusUnauthorized, "AUTH_REQUIRED", "")
	}
	req, err := http.NewRequestWithContext(ctx, method, base+ep, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	if s.cfg.GatewayType == "newapi" && userID != "" {
		req.Header.Set("New-Api-User", userID)
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, errAPI(http.StatusServiceUnavailable, "GATEWAY_AUTH_UNAVAILABLE", "")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		code := "GATEWAY_AUTH_UNAVAILABLE"
		if resp.StatusCode == 401 || resp.StatusCode == 403 {
			code = "GATEWAY_AUTH_INVALID"
		}
		return nil, errAPI(resp.StatusCode, code, "")
	}
	var payload map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, errAPI(http.StatusBadGateway, "GATEWAY_RESPONSE_INVALID", "")
	}
	if payload["success"] == false {
		return nil, errAPI(http.StatusUnauthorized, "GATEWAY_AUTH_INVALID", "")
	}
	if codeVal, ok := payload["code"]; ok {
		if n, isNum := asIntVal(codeVal); isNum && n != 0 {
			return nil, errAPI(http.StatusUnauthorized, "GATEWAY_AUTH_INVALID", "")
		}
		return payload["data"], nil
	}
	if payload["success"] == true {
		return payload["data"], nil
	}
	return payload, nil
}

func (s *Server) resolveStandaloneProvider(reqMap map[string]any, userID string) (jobRuntime, error) {
	src := strField(reqMap, "apiKeySource")
	if src == "platform" && s.authStore != nil {
		mode := firstNonEmpty(strField(reqMap, "mode"), "image")
		route := strField(reqMap, "route")
		qty := intField(reqMap, "n", intField(reqMap, "count", 1))
		plat, err := s.authStore.PlatformProviderRuntime(
			strField(reqMap, "platformProviderId"),
			strField(reqMap, "model"),
			mode, route, qty,
			s.authStore.GetBillingSettings().CreditsEnabled,
		)
		if err != nil {
			return jobRuntime{}, err
		}
		return jobRuntime{
			APIKey: plat.APIKey, GatewayBaseURL: plat.GatewayBaseURL, ProviderType: plat.ProviderType,
			ConnectionFingerprint: plat.ConnectionFingerprint, APIKeySource: "platform",
			PlatformProviderID: plat.PlatformProviderID, ProviderLabel: plat.ProviderLabel,
			CostAmount: plat.CostAmount, CostUnit: plat.CostUnit, CostQuantity: plat.CostQuantity, Operation: plat.Operation,
		}, nil
	}
	if src == "linked" && s.authStore != nil {
		cid := limitText(firstNonEmpty(strField(reqMap, "providerConnectionId"), strField(reqMap, "providerProfileId")), 160)
		if cid == "" || userID == "" {
			return jobRuntime{}, errAPI(http.StatusBadRequest, "PROVIDER_CONNECTION_REQUIRED", "")
		}
		if !s.authStore.GetBillingSettings().ProviderBindingEnabled {
			return jobRuntime{}, errAPI(http.StatusForbidden, "PROVIDER_BINDING_DISABLED", "")
		}
		conn, err := s.authStore.GetProviderConnectionRuntime(userID, cid)
		if err != nil {
			return jobRuntime{}, err
		}
		pType := NormalizeProviderType(firstNonEmpty(strField(reqMap, "providerType"), strField(reqMap, "providerId"), conn.ProviderType))
		normalized := NormalizeGatewayBaseURL(conn.GatewayBaseURL, pType)
		if err := netguard.ValidateOutboundURL(normalized, s.cfg.AllowPrivateProviderURLs, false); err != nil {
			return jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
		}
		return jobRuntime{
			APIKey: conn.APIKey, GatewayBaseURL: normalized,
			ConnectionID: conn.ConnectionID, APIKeySource: "linked", ProviderType: pType,
		}, nil
	}
	manual := s.cfg.AuthMode == "standalone" && (s.cfg.UserProviderOnly || src == "manual")
	apiKey := s.cfg.ProviderAPIKey
	baseURL := s.cfg.ProviderBaseURL
	if manual {
		apiKey = strField(reqMap, "apiKey")
		baseURL = strField(reqMap, "gatewayBaseUrl")
	}
	if apiKey == "" || baseURL == "" {
		code := "STUDIO_PROVIDER_NOT_CONFIGURED"
		if manual {
			code = "MANUAL_PROVIDER_NOT_CONFIGURED"
		}
		return jobRuntime{}, errAPI(http.StatusServiceUnavailable, code, "")
	}
	pTypeRaw := s.cfg.ProviderType
	if manual {
		pTypeRaw = firstNonEmpty(strField(reqMap, "providerType"), strField(reqMap, "providerId"))
	}
	pType := NormalizeProviderType(pTypeRaw)
	srcTag := "legacy-env"
	if manual {
		srcTag = "manual"
	}
	normalized := NormalizeGatewayBaseURL(baseURL, pType)
	if err := netguard.ValidateOutboundURL(normalized, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	return jobRuntime{
		APIKey: apiKey, APIKeySource: srcTag,
		GatewayBaseURL: normalized,
		ProviderType:   pType,
	}, nil
}

func (s *Server) buildJobAndRuntime(body map[string]any, auth AuthContext) (map[string]any, jobRuntime, error) {
	reqMap := make(map[string]any, len(body))
	for k, v := range body {
		reqMap[k] = v
	}
	if nested, ok := body["request"].(map[string]any); ok {
		for k, v := range nested {
			reqMap[k] = v
		}
	}
	rawMode := strField(reqMap, "mode")
	mode := "image"
	if rawMode == "video" {
		mode = "video"
	} else if rawMode == "edit" || rawMode == "mask" {
		mode = rawMode
	}
	route := "edits"
	if mode == "video" {
		route = "video"
	} else if mode == "image" && strField(reqMap, "route") != "edits" {
		route = "generations"
	}

	var imgs []parsedImageInput
	if arr, ok := body["images"].([]any); ok {
		for i, item := range arr {
			if len(imgs) >= 4 {
				break
			}
			var du, name string
			switch x := item.(type) {
			case string:
				du = x
			case map[string]any:
				du = strField(x, "dataUrl")
				name = strField(x, "name")
			}
			if mime, buf, ok := decodeImageDataURL(du, s.cfg.MaxImageBytes); ok {
				ext := assetExt(mime)
				if name == "" {
					name = fmt.Sprintf("reference-%d.%s", i+1, ext)
				}
				imgs = append(imgs, parsedImageInput{Mime: mime, Buffer: buf, Ext: ext, Name: name})
			}
		}
	}

	var rt jobRuntime
	var err error
	if s.cfg.AuthMode == "standalone" {
		if strField(reqMap, "apiKeySource") == "platform" && mode != "video" && len(imgs) > 0 {
			route = "edits"
		}
		rt, err = s.resolveStandaloneProvider(map[string]any{
			"apiKeySource":       strField(reqMap, "apiKeySource"),
			"platformProviderId": strField(reqMap, "platformProviderId"),
			"providerConnectionId": strField(reqMap, "providerConnectionId"),
			"providerProfileId":  strField(reqMap, "providerProfileId"),
			"providerType":       firstNonEmpty(strField(reqMap, "providerType"), strField(reqMap, "providerId")),
			"apiKey":             firstNonEmpty(strField(body, "apiKey"), strField(reqMap, "apiKey")),
			"gatewayBaseUrl":     firstNonEmpty(strField(body, "gatewayBaseUrl"), strField(reqMap, "gatewayBaseUrl")),
			"model":              strField(reqMap, "model"),
			"mode":               mode,
			"route":              route,
			"n":                  intField(reqMap, "n", intField(reqMap, "count", 1)),
		}, auth.UserID())
		if err != nil {
			return nil, jobRuntime{}, err
		}
	} else {
		pType := s.gatewayRuntimeType(firstNonEmpty(strField(reqMap, "providerFamily"), strField(reqMap, "providerId")))
		rt = jobRuntime{
			APIKey:         firstNonEmpty(strField(body, "apiKey"), strField(reqMap, "apiKey")),
			GatewayBaseURL: s.resolveGatewayBase(firstNonEmpty(strField(body, "gatewayBaseUrl"), strField(reqMap, "gatewayBaseUrl")), pType),
			ProviderType:   pType,
		}
		if rt.APIKey == "" {
			return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "GENERATION_JOB_API_KEY_REQUIRED", "")
		}
	}
	rt.Images = imgs
	if mObj, ok := body["mask"].(map[string]any); ok {
		if mime, buf, ok2 := decodeImageDataURL(strField(mObj, "dataUrl"), s.cfg.MaxImageBytes); ok2 {
			rt.Mask = &parsedImageInput{Mime: mime, Buffer: buf, Ext: assetExt(mime), Name: firstNonEmpty(strField(mObj, "name"), "mask."+assetExt(mime))}
		}
	}
	if route == "edits" && len(rt.Images) == 0 {
		return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "REFERENCE_IMAGE_REQUIRED", "")
	}

	jid := cleanJobID(firstNonEmpty(strField(reqMap, "id"), strField(body, "id")))
	if jid == "" {
		jid = "job-" + newUUIDStr()
	}
	clientReqID := cleanJobID(firstNonEmpty(strField(reqMap, "clientRequestId"), strField(body, "clientRequestId")))
	if clientReqID == "" {
		clientReqID = "req-" + newUUIDStr()
	}
	count := intField(reqMap, "n", intField(reqMap, "count", 1))
	maxCount := 10
	if mode == "video" {
		maxCount = 1
	} else if strField(reqMap, "apiKeySource") == "platform" {
		maxCount = 4
	}
	if count < 1 || count > maxCount {
		return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_GENERATION_COUNT", "")
	}

	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	job := map[string]any{
		"id":                 jid,
		"clientRequestId":    clientReqID,
		"sessionId":          limitText(firstNonEmpty(strField(reqMap, "sessionId"), strField(body, "sessionId")), 120),
		"parentCanvasNodeId": limitText(firstNonEmpty(strField(reqMap, "parentCanvasNodeId"), strField(body, "parentCanvasNodeId")), 120),
		"status":             "queued",
		"stage":              "queued",
		"createdAt":          nowISO,
		"updatedAt":          nowISO,
		"mode":               mode,
		"route":              route,
		"providerId":         firstNonEmpty(strField(reqMap, "providerId"), rt.ProviderType),
		"providerFamily":     firstNonEmpty(strField(reqMap, "providerFamily"), rt.ProviderType),
		"apiKeySource":       rt.APIKeySource,
		"platformProviderId": rt.PlatformProviderID,
		"providerLabel":      rt.ProviderLabel,
		"model":              limitText(strField(reqMap, "model"), 160),
		"prompt":             multilineLimit(reqMap["prompt"], PromptMaxLength),
		"generationPrompt":   firstNonEmpty(multilineLimit(reqMap["generationPrompt"], PromptMaxLength), multilineLimit(reqMap["prompt"], PromptMaxLength)),
		"workflow":           reqMap["workflow"],
		"size":               firstNonEmpty(strField(reqMap, "size"), "auto"),
		"quality":            firstNonEmpty(strField(reqMap, "quality"), "auto"),
		"outputFormat":       firstNonEmpty(strField(reqMap, "outputFormat"), strField(reqMap, "output_format"), "png"),
		"moderation":         firstNonEmpty(strField(reqMap, "moderation"), "auto"),
		"aspectRatio":        firstNonEmpty(strField(reqMap, "aspectRatio"), strField(reqMap, "videoAspect")),
		"resolutionTier":     strField(reqMap, "resolutionTier"),
		"duration":           intField(reqMap, "duration", intField(reqMap, "videoDuration", 5)),
		"width":              intField(reqMap, "width", 0),
		"height":             intField(reqMap, "height", 0),
		"fps":                intField(reqMap, "fps", intField(reqMap, "videoFps", 0)),
		"motion":             firstNonEmpty(strField(reqMap, "motion"), strField(reqMap, "videoMotion")),
		"videoStyle":         firstNonEmpty(strField(reqMap, "style"), strField(reqMap, "videoStyle")),
		"videoQuality":       firstNonEmpty(strField(reqMap, "videoQuality"), strField(reqMap, "quality")),
		"negativePrompt":     multilineLimit(reqMap["negativePrompt"], PromptMaxLength),
		"count":              count,
		"completed":          0,
		"total":              count,
		"resultUrls":         []string{},
	}

	var dataURLs []string
	for _, img := range rt.Images {
		dataURLs = append(dataURLs, fmt.Sprintf("data:%s;base64,%s", img.Mime, base64.StdEncoding.EncodeToString(img.Buffer)))
	}
	plan, err := BuildJobInvocationPlan(rt.ProviderType, job, dataURLs)
	if err != nil {
		return nil, jobRuntime{}, err
	}
	rt.Plan = plan
	job["endpoint"] = publicEndpoint(plan.Endpoint)
	job["invocationAdapter"] = plan.Adapter

	// Authoritative server fingerprint for job deduplication
	fpRaw, _ := json.Marshal(map[string]any{
		"sessionId":          job["sessionId"],
		"parentCanvasNodeId": job["parentCanvasNodeId"],
		"mode":               mode,
		"route":              route,
		"count":              count,
		"gateway":            rt.GatewayBaseURL,
		"prompt":             job["generationPrompt"],
		"model":              job["model"],
		"batchId":            strField(reqMap, "batchId"),
		"batchIndex":         intField(reqMap, "batchIndex", 0),
	})
	job["fingerprint"] = "v2:" + sha256Hex(string(fpRaw))
	return job, rt, nil
}

func (s *Server) handlePromptRoute(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) error {
	if r.Method != http.MethodPost || len(parts) != 3 {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
	if err != nil {
		return err
	}
	if strField(body, "apiKeySource") == "platform" {
		return errAPI(http.StatusBadRequest, "PLATFORM_PROMPT_NOT_SUPPORTED", "")
	}

	var rt jobRuntime
	if s.cfg.AuthMode == "standalone" {
		rt, err = s.resolveStandaloneProvider(body, auth.UserID())
		if err != nil {
			return err
		}
	} else {
		pType := s.gatewayRuntimeType(firstNonEmpty(strField(body, "providerType"), strField(body, "providerId")))
		rt = jobRuntime{
			APIKey:         strField(body, "apiKey"),
			GatewayBaseURL: s.resolveGatewayBase(strField(body, "gatewayBaseUrl"), pType),
		}
		if rt.APIKey == "" {
			return errAPI(http.StatusBadRequest, "GENERATION_JOB_API_KEY_REQUIRED", "")
		}
	}
	chatModel := firstNonEmpty(strField(body, "model"), s.cfg.ProviderChatModel, "gpt-4o-mini")

	var messages []map[string]any
	switch parts[2] {
	case "optimize":
		prompt := multilineLimit(body["prompt"], PromptMaxLength)
		if prompt == "" {
			return errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
		}
		inst := limitText(strField(body, "instruction"), 4000)
		userMsg := "Original prompt:\n" + prompt
		if inst != "" {
			userMsg = inst + "\n\n" + userMsg
		}
		messages = []map[string]any{
			{"role": "system", "content": "You are an image prompt editor. Return only the improved image generation prompt, with no preamble or quotation marks."},
			{"role": "user", "content": userMsg},
		}
	case "assistant":
		if arr, ok := body["messages"].([]any); ok {
			for _, it := range arr {
				if m, ok := it.(map[string]any); ok {
					messages = append(messages, m)
				}
			}
		}
		if inst := limitText(firstNonEmpty(strField(body, "userInstruction"), strField(body, "instruction")), 4000); inst != "" {
			messages = append(messages, map[string]any{"role": "user", "content": inst})
		} else if p := multilineLimit(body["prompt"], PromptMaxLength); len(messages) == 0 && p != "" {
			messages = append(messages, map[string]any{"role": "user", "content": "Current prompt:\n" + p})
		}
		if len(messages) == 0 {
			return errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
		}
	case "reverse":
		rawImg := firstNonEmpty(strField(body, "imageDataUrl"), strField(body, "imageUrl"))
		if rawImg == "" {
			return errAPI(http.StatusBadRequest, "IMAGE_REQUIRED", "")
		}
		lang := strField(body, "language")
		sysPrompt := "你是资深图像提示词逆向分析师。请仔细观察参考图中的主体细节、姿态服饰、构图视角、景深镜头、光影气氛、色彩搭配与材质风格。仅输出一段可直接用于生成的高质量提示词（简体中文为主，可保留必要英文光学/风格专有名词），不要添加任何前缀说明或 Markdown 代码块。"
		if strings.HasPrefix(lang, "en") {
			sysPrompt = "You are a senior AI visual prompt analyst. Inspect the attached reference image carefully and return ONLY one polished, high-detail English image generation prompt ready to paste."
		}
		messages = []map[string]any{
			{"role": "system", "content": sysPrompt},
			{"role": "user", "content": []any{
				map[string]any{"type": "text", "text": firstNonEmpty(strField(body, "hint"), "请精确反推还原这张图片的高质量图像生成提示词。")},
				map[string]any{"type": "image_url", "image_url": map[string]any{"url": rawImg}},
			}},
		}
	default:
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}

	if err := netguard.ValidateOutboundURL(rt.GatewayBaseURL, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	payload, _, err := s.gen.postJSON(r.Context(), rt.GatewayBaseURL+"/chat/completions", rt.APIKey, map[string]any{
		"model": chatModel, "messages": messages, "temperature": 0.7, "stream": false,
	}, "studio-prompt-"+newUUIDStr(), "")
	if err != nil {
		return err
	}
	textOut := extractChatCompletionText(payload)
	if textOut == "" {
		return errAPI(http.StatusBadGateway, "STUDIO_PROVIDER_EMPTY_RESPONSE", "")
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "prompt": textOut, "text": textOut, "model": chatModel})
	return nil
}

func (s *Server) fetchGatewayModels(ctx context.Context, apiKey, base, providerType string) (any, error) {
	if err := netguard.ValidateOutboundURL(base, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return nil, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	ep := base + "/models"
	if providerType == "gemini-compatible" {
		ep = base + "/v1beta/models"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ep, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	if providerType == "gemini-compatible" {
		req.Header.Set("X-Goog-Api-Key", apiKey)
	}
	resp, err := s.gen.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	payload, _, err := readGatewayJSON(resp, apiKey)
	if err != nil {
		return nil, err
	}
	return payload, nil
}

func annotateGatewayModels(payload any, providerType string) any {
	m, ok := payload.(map[string]any)
	if !ok {
		return payload
	}
	annotateArr := func(arr []any) []map[string]any {
		out := make([]map[string]any, 0, len(arr))
		for _, item := range arr {
			var model map[string]any
			if s, ok := item.(string); ok {
				model = map[string]any{"id": s}
			} else if mm, ok := item.(map[string]any); ok {
				model = make(map[string]any, len(mm)+2)
				for k, v := range mm {
					model[k] = v
				}
			} else {
				continue
			}
			id := strings.TrimPrefix(firstNonEmpty(strField(model, "id"), strField(model, "name"), strField(model, "model")), "models/")
			model["id"] = id
			model["discoveryStatus"] = "discovered"
			model["invocations"] = map[string]any{
				"image": sqliteauth.ResolveInvocationCompat(providerType, id, "image"),
				"video": sqliteauth.ResolveInvocationCompat(providerType, id, "video"),
			}
			out = append(out, model)
		}
		return out
	}
	if arr, ok := m["data"].([]any); ok {
		m["data"] = annotateArr(arr)
	} else if arr, ok := m["models"].([]any); ok {
		m["models"] = annotateArr(arr)
	}
	return m
}

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	var fsys fs.FS
	if s.cfg.StaticFS != nil {
		fsys = s.cfg.StaticFS
	} else if s.cfg.StaticDir != "" {
		fsys = os.DirFS(s.cfg.StaticDir)
	} else {
		return false
	}

	reqPath := r.URL.Path
	if s.cfg.BasePath != "" {
		if reqPath == s.cfg.BasePath {
			http.Redirect(w, r, s.cfg.BasePath+"/", http.StatusFound)
			return true
		}
		if reqPath == "/" {
			http.Redirect(w, r, s.cfg.BasePath+"/", http.StatusFound)
			return true
		}
		reqPath = strings.TrimPrefix(reqPath, s.cfg.BasePath)
	} else if reqPath == "/studio" {
		http.Redirect(w, r, "/studio/", http.StatusFound)
		return true
	}

	p := strings.TrimPrefix(reqPath, "/")
	p = strings.TrimPrefix(p, "studio/")
	if p == "" || p == "studio" {
		p = "studio.html"
	}
	clean := path.Clean(p)
	if strings.HasPrefix(clean, "..") || strings.HasPrefix(clean, "images/") || clean == "images" {
		return false
	}
	f, err := fsys.Open(clean)
	if err != nil && clean == "studio.html" {
		clean = "index.html"
		f, err = fsys.Open(clean)
	}
	if err != nil {
		return false
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		return false
	}
	ext := strings.ToLower(filepath.Ext(clean))
	if ct := mime.TypeByExtension(ext); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if strings.HasPrefix(clean, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if ext == ".html" {
		w.Header().Set("Cache-Control", "no-cache")
		if s.cfg.AuthMode == "local" && (clean == "studio.html" || clean == "index.html") {
			if raw, readErr := io.ReadAll(io.LimitReader(f, 4<<20)); readErr == nil {
				injected := bytes.Replace(raw, []byte("<head>"), []byte(`<head><meta name="studio-auth-mode" content="local">`), 1)
				http.ServeContent(w, r, clean, stat.ModTime(), bytes.NewReader(injected))
				return true
			}
		}
	}
	if rs, ok := f.(io.ReadSeeker); ok {
		http.ServeContent(w, r, clean, stat.ModTime(), rs)
		return true
	}
	_, _ = io.Copy(w, f)
	return true
}

func (s *Server) applyCORS(w http.ResponseWriter, r *http.Request) bool {
	origin := strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
	if origin == "" {
		return true
	}
	allowed := false
	for _, candidate := range s.cfg.AllowedOrigins {
		if candidate == origin {
			allowed = true
			break
		}
	}
	if !allowed {
		if u, err := url.Parse(origin); err == nil {
			reqScheme := "http"
			if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
				reqScheme = "https"
			}
			if r.Host != "" && strings.EqualFold(u.Scheme, reqScheme) && strings.EqualFold(u.Host, r.Host) {
				allowed = true
			} else if s.cfg.AuthMode == "local" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost") {
				allowed = true
			}
		}
	}
	if !allowed {
		return false
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, New-Api-User, X-Client-Request-ID")
	return true
}

func (s *Server) requireLoginCapacity(ipKey, accKey string) error {
	ipRes, _ := s.ipLimiter.Check(ipKey)
	if !ipRes.Allowed {
		ae := errAPI(http.StatusTooManyRequests, "LOGIN_RATE_LIMITED", "")
		ae.RetryAfterMS = ipRes.RetryAfterMS
		return ae
	}
	accRes, _ := s.accountLimiter.Check(accKey)
	if !accRes.Allowed {
		ae := errAPI(http.StatusTooManyRequests, "LOGIN_RATE_LIMITED", "")
		ae.RetryAfterMS = accRes.RetryAfterMS
		return ae
	}

	nowTS := time.Now().UnixMilli()
	s.loginMu.Lock()
	defer s.loginMu.Unlock()
	cutoff := nowTS - s.cfg.AuthLoginFailureWindow.Milliseconds()
	kept := s.loginAttempts[:0]
	for _, ts := range s.loginAttempts {
		if ts > cutoff {
			kept = append(kept, ts)
		}
	}
	s.loginAttempts = kept
	if len(s.loginAttempts) >= s.cfg.AuthGlobalLoginMaxAttempts || s.loginInFlight >= s.cfg.AuthLoginMaxConcurrency {
		ae := errAPI(http.StatusTooManyRequests, "LOGIN_BUSY", "")
		ae.RetryAfterMS = 5000
		return ae
	}
	s.loginAttempts = append(s.loginAttempts, nowTS)
	s.loginInFlight++
	return nil
}

func (s *Server) releaseLoginWork() {
	s.loginMu.Lock()
	if s.loginInFlight > 0 {
		s.loginInFlight--
	}
	s.loginMu.Unlock()
}

func (s *Server) readJSONBody(r *http.Request, maxBytes int64) (map[string]any, error) {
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

func (s *Server) readManualUpdateStatus() map[string]any {
	if raw, err := os.ReadFile(s.cfg.ManualUpdateStatusFile); err == nil {
		var m map[string]any
		if json.Unmarshal(raw, &m) == nil && m != nil {
			return m
		}
	}
	return map[string]any{
		"state": "idle", "currentVersion": s.cfg.Version, "targetVersion": "",
		"message": "尚未检查更新。", "updatedAt": "",
	}
}

func (s *Server) requestManualUpdate() (map[string]any, error) {
	if err := os.MkdirAll(s.cfg.ManualUpdateDir, 0o755); err != nil {
		return nil, errAPI(http.StatusServiceUnavailable, "UPDATE_SERVICE_UNAVAILABLE", "")
	}
	f, err := os.OpenFile(s.cfg.ManualUpdateRequestFile, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o640)
	if err != nil {
		if os.IsExist(err) {
			return nil, errAPI(http.StatusConflict, "UPDATE_ALREADY_RUNNING", "")
		}
		return nil, errAPI(http.StatusServiceUnavailable, "UPDATE_SERVICE_UNAVAILABLE", "")
	}
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	b, _ := json.Marshal(map[string]any{"requestedAt": nowISO})
	_, _ = f.Write(b)
	_ = f.Close()
	st := s.readManualUpdateStatus()
	st["state"] = "queued"
	st["message"] = "更新请求已提交，等待 VPS 更新服务执行。"
	st["updatedAt"] = nowISO
	return st, nil
}

func (s *Server) gatewayRuntimeType(val string) string {
	if s.cfg.AuthMode == "gateway" && (val == "" || val == "gateway-account") {
		return NormalizeProviderType(s.cfg.GatewayType + "-compatible")
	}
	return NormalizeProviderType(val)
}

func (s *Server) resolveGatewayBase(requested, providerType string) string {
	base := NormalizeGatewayBaseURL(firstNonEmpty(requested, s.cfg.AIGatewayBaseURL), providerType)
	return base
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

func (s *Server) isTrustedProxy(ip net.IP) bool {
	if ip == nil || len(s.cfg.TrustedProxies) == 0 {
		return false
	}
	for _, network := range s.cfg.TrustedProxies {
		if network.Contains(ip) {
			return true
		}
	}
	return false
}

func (s *Server) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || host == "" {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	remoteIP := net.ParseIP(host)
	if remoteIP != nil && s.isTrustedProxy(remoteIP) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				cand := strings.TrimSpace(parts[i])
				if cand == "" {
					continue
				}
				parsed := net.ParseIP(cand)
				if parsed != nil && !s.isTrustedProxy(parsed) {
					return parsed.String()
				}
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if parsed := net.ParseIP(xri); parsed != nil {
				return parsed.String()
			}
		}
	}
	return firstNonEmpty(host, "unknown")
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

func extractChatCompletionText(payload map[string]any) string {
	choices, _ := payload["choices"].([]any)
	if len(choices) == 0 {
		return ""
	}
	c0, _ := choices[0].(map[string]any)
	msg, _ := c0["message"].(map[string]any)
	switch x := msg["content"].(type) {
	case string:
		return strings.TrimSpace(x)
	case []any:
		var sb strings.Builder
		for _, item := range x {
			if s, ok := item.(string); ok {
				sb.WriteString(s)
			} else if m, ok := item.(map[string]any); ok {
				sb.WriteString(strField(m, "text"))
			}
		}
		return strings.TrimSpace(sb.String())
	default:
		return ""
	}
}

func newUUIDStr() string {
	return newHexID(4) + "-" + newHexID(2) + "-4" + newHexID(2)[1:] + "-8" + newHexID(2)[1:] + "-" + newHexID(6)
}
