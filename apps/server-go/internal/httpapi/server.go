// Package httpapi provides the legacy JSON contract HTTP server.
// Deprecated: internal/httpapi (STUDIO_RUNTIME_MODE=legacy-httpapi) is frozen for
// backward-compatible upgrades only and is scheduled for retirement in v1.1.0.
// New deployments should use internal/production.
package httpapi

import (
	"context"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/assets"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/jobevents"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/secrets"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Server struct {
	cfg              config.Config
	store            *store.Store
	events           *jobevents.Stream
	assets           *assets.Store
	vault            *secrets.Vault
	initErr          error
	startedAt        time.Time
	executionMu      sync.Mutex
	executionCancels map[string]context.CancelFunc
	loginLimiter     *sqliteauth.FailureLimiter
	trustedProxies   []*net.IPNet
	recoveredJobs    int
}

func NewServer(cfg config.Config, studioStore *store.Store) *Server {
	server := &Server{
		cfg:              cfg,
		store:            studioStore,
		events:           jobevents.New(64, 16),
		startedAt:        time.Now().UTC(),
		executionCancels: make(map[string]context.CancelFunc),
		loginLimiter:     sqliteauth.NewFailureLimiter(10, 15*time.Minute, 10_000, nil),
		trustedProxies:   parseHTTPAPITrustedProxies(os.Getenv("STUDIO_TRUSTED_PROXIES")),
	}
	recovered, recoveryErr := studioStore.RecoverInterruptedJobs()
	server.recoveredJobs = len(recovered)
	if recoveryErr != nil {
		server.initErr = recoveryErr
	}
	if strings.TrimSpace(cfg.DataDir) != "" {
		assetStore, err := assets.New(filepath.Join(cfg.DataDir, "studio-go", "assets"), cfg.AssetMaxBytes)
		server.assets = assetStore
		if err != nil && server.initErr == nil {
			server.initErr = err
		}
	}
	if strings.TrimSpace(cfg.MasterKey) != "" {
		key, err := cfg.MasterKeyBytes()
		if err != nil {
			if server.initErr == nil {
				server.initErr = err
			}
		} else {
			vault, vaultErr := secrets.New(key, cfg.MasterKeyVersion)
			server.vault = vault
			if vaultErr != nil && server.initErr == nil {
				server.initErr = vaultErr
			}
		}
	}
	return server
}

func (s *Server) StartupError() error {
	return s.initErr
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !s.applyCORS(w, r) {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "ORIGIN_NOT_ALLOWED"})
		return
	}
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	path := strings.TrimRight(r.URL.Path, "/")
	if path == "" {
		path = "/"
	}

	switch {
	case r.Method == http.MethodGet && path == "/studio-api/health":
		s.handleHealth(w, r)
	case r.Method == http.MethodPost && path == "/studio-api/auth/bootstrap":
		s.handleBootstrap(w, r)
	case r.Method == http.MethodPost && path == "/studio-api/auth/register":
		s.handleRegister(w, r)
	case r.Method == http.MethodPost && path == "/studio-api/auth/login":
		s.handleLogin(w, r)
	case r.Method == http.MethodPost && path == "/studio-api/auth/logout":
		s.handleLogout(w, r)
	case r.Method == http.MethodGet && path == "/studio-api/auth/me":
		s.handleMe(w, r)
	case path == "/studio-api/session":
		s.handleSession(w, r)
	case path == "/studio-api/history":
		s.handleHistory(w, r)
	case strings.HasPrefix(path, "/studio-api/history/"):
		s.handleHistoryRecord(w, r, strings.TrimPrefix(path, "/studio-api/history/"))
	case path == "/studio-api/projects":
		s.handleProjects(w, r)
	case strings.HasPrefix(path, "/studio-api/projects/"):
		s.handleProject(w, r, strings.TrimPrefix(path, "/studio-api/projects/"))
	case path == "/studio-api/assets":
		s.handleAssets(w, r)
	case strings.HasPrefix(path, "/studio-api/assets/"):
		s.handleAsset(w, r, strings.TrimPrefix(path, "/studio-api/assets/"))
	case path == "/studio-api/generation-jobs":
		s.handleGenerationJobs(w, r)
	case strings.HasPrefix(path, "/studio-api/generation-jobs/") && strings.HasSuffix(path, "/dispatch-plan"):
		jobID := strings.TrimSuffix(strings.TrimPrefix(path, "/studio-api/generation-jobs/"), "/dispatch-plan")
		s.handleGenerationJobDispatchPlan(w, r, jobID)
	case strings.HasPrefix(path, "/studio-api/generation-jobs/") && strings.HasSuffix(path, "/continuation-plan"):
		jobID := strings.TrimSuffix(strings.TrimPrefix(path, "/studio-api/generation-jobs/"), "/continuation-plan")
		s.handleGenerationJobContinuationPlan(w, r, jobID)
	case strings.HasPrefix(path, "/studio-api/generation-jobs/") && strings.HasSuffix(path, "/events"):
		jobID := strings.TrimSuffix(strings.TrimPrefix(path, "/studio-api/generation-jobs/"), "/events")
		s.handleGenerationJobEvents(w, r, jobID)
	case strings.HasPrefix(path, "/studio-api/generation-jobs/") && strings.HasSuffix(path, "/execute"):
		jobID := strings.TrimSuffix(strings.TrimPrefix(path, "/studio-api/generation-jobs/"), "/execute")
		s.handleGenerationJobExecute(w, r, jobID)
	case strings.HasPrefix(path, "/studio-api/generation-jobs/") && strings.HasSuffix(path, "/retry"):
		jobID := strings.TrimSuffix(strings.TrimPrefix(path, "/studio-api/generation-jobs/"), "/retry")
		s.handleGenerationJobRetry(w, r, jobID)
	case strings.HasPrefix(path, "/studio-api/generation-jobs/"):
		s.handleGenerationJob(w, r, strings.TrimPrefix(path, "/studio-api/generation-jobs/"))
	case path == "/studio-api/providers":
		s.handleProviders(w, r)
	case strings.HasPrefix(path, "/studio-api/providers/") && strings.HasSuffix(path, "/models"):
		s.handleProviderModels(w, r, strings.TrimPrefix(path, "/studio-api/providers/"))
	case strings.HasPrefix(path, "/studio-api/providers/"):
		s.handleProviderModels(w, r, strings.TrimPrefix(path, "/studio-api/providers/"))
	case path == "/studio-api/provider-connections":
		s.handleProviderConnections(w, r)
	case strings.HasPrefix(path, "/studio-api/provider-connections/"):
		s.handleProviderConnection(w, r, strings.TrimPrefix(path, "/studio-api/provider-connections/"))
	case path == "/studio-api/admin/users":
		s.handleAdminUsers(w, r)
	case strings.HasPrefix(path, "/studio-api/admin/users/"):
		s.handleAdminUser(w, r, strings.TrimPrefix(path, "/studio-api/admin/users/"))
	case path == "/studio-api/admin/provider-links":
		s.handleAdminProviderLinks(w, r)
	default:
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
	}
}
