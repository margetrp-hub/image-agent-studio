package httpapi

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/assets"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/executor"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/jobevents"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	creativeproject "github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/project"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/providerconnections"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func (s *Server) handleProjects(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		projects, err := s.store.ListProjects(user)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "projects": projects})
	case http.MethodPost:
		var item creativeproject.Project
		if !decodeJSON(w, r, &item) {
			return
		}
		created, err := s.store.CreateProject(user, item)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "project": created})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleProject(w http.ResponseWriter, r *http.Request, projectID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if projectID == "" || strings.Contains(projectID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "PROJECT_NOT_FOUND"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		item, found, err := s.store.GetProject(user, projectID)
		if err != nil {
			writeError(w, err)
			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "PROJECT_NOT_FOUND"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "project": item})
	case http.MethodPut:
		var item creativeproject.Project
		if !decodeJSON(w, r, &item) {
			return
		}
		updated, err := s.store.UpdateProject(user, projectID, item)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "project": updated})
	case http.MethodDelete:
		archived, err := s.store.ArchiveProject(user, projectID)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "project": archived})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleAssets(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		items, err := s.store.ListUserAssets(user)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "assets": items})
	case http.MethodPost:
		if s.assets == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "ASSET_STORE_UNAVAILABLE"})
			return
		}
		limit := s.cfg.AssetMaxBytes
		if limit <= 0 {
			limit = 25 << 20
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit+(1<<20))
		if err := r.ParseMultipartForm(limit); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "ASSET_UPLOAD_INVALID"})
			return
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "ASSET_FILE_REQUIRED"})
			return
		}
		defer file.Close()
		metadata, reader, err := uploadMetadata(file, header, r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "ASSET_UPLOAD_INVALID"})
			return
		}
		asset, err := s.assets.Put(reader, metadata)
		if err != nil {
			if errors.Is(err, assets.ErrTooLarge) {
				writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"ok": false, "error": "ASSET_TOO_LARGE"})
				return
			}
			writeError(w, err)
			return
		}
		reference, err := s.store.AttachUserAsset(user, store.UserAsset{
			Digest: asset.Digest, Filename: asset.Metadata.Filename, MediaType: asset.Metadata.MediaType,
			Size: asset.Size, CreatedAt: asset.CreatedAt,
		})
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{
			"ok": true, "asset": reference, "url": "/studio-api/assets/" + asset.Digest,
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleAsset(w http.ResponseWriter, r *http.Request, digest string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet || digest == "" || strings.Contains(digest, "/") || s.assets == nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "ASSET_NOT_FOUND"})
		return
	}
	allowed, err := s.store.UserCanAccessAsset(user, digest)
	if err != nil {
		writeError(w, err)
		return
	}
	if !allowed {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "ASSET_NOT_FOUND"})
		return
	}
	asset, err := s.assets.Get(digest)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "ASSET_NOT_FOUND"})
		return
	}
	file, err := s.assets.Open(digest)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "ASSET_NOT_FOUND"})
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", asset.Metadata.MediaType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("ETag", `"sha256-`+asset.Digest+`"`)
	http.ServeContent(w, r, asset.Metadata.Filename, asset.CreatedAt, file)
}

func sniffAssetMediaType(prefix []byte, declared string) string {
	detected := strings.ToLower(strings.TrimSpace(strings.Split(http.DetectContentType(prefix), ";")[0]))
	if allowedAssetMediaType(detected) {
		return detected
	}
	if detected == "application/octet-stream" && len(prefix) >= 12 && string(prefix[4:8]) == "ftyp" {
		brand := string(prefix[8:12])
		if brand == "avif" || brand == "avis" {
			return "image/avif"
		}
		if brand == "qt  " {
			return "video/quicktime"
		}
		if brand == "isom" || brand == "mp41" || brand == "mp42" {
			return "video/mp4"
		}
	}
	_ = declared
	return detected
}

func uploadMetadata(file multipart.File, header *multipart.FileHeader, r *http.Request) (assets.Metadata, io.Reader, error) {
	prefix := make([]byte, 512)
	read, err := file.Read(prefix)
	if err != nil && !errors.Is(err, io.EOF) {
		return assets.Metadata{}, nil, err
	}
	prefix = prefix[:read]
	mediaType := sniffAssetMediaType(prefix, header.Header.Get("Content-Type"))
	if !allowedAssetMediaType(mediaType) {
		return assets.Metadata{}, nil, errors.New("unsupported asset media type")
	}
	width, _ := strconv.Atoi(r.FormValue("width"))
	height, _ := strconv.Atoi(r.FormValue("height"))
	metadata := assets.Metadata{
		Filename: filepath.Base(strings.TrimSpace(header.Filename)), MediaType: mediaType, Width: width, Height: height,
	}
	return metadata, io.MultiReader(bytes.NewReader(prefix), file), nil
}

func allowedAssetMediaType(value string) bool {
	value = strings.ToLower(strings.TrimSpace(strings.Split(value, ";")[0]))
	switch value {
	case "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm", "video/quicktime":
		return true
	default:
		return false
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if s.initErr != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "SERVICE_INITIALIZATION_FAILED"})
		return
	}
	if s.cfg.DataDir != "" {
		info, err := os.Stat(s.cfg.DataDir)
		if err != nil || !info.IsDir() {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "STORAGE_UNHEALTHY"})
			return
		}
	}
	userCount, err := s.store.UserCount()
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "STORAGE_UNHEALTHY"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                              true,
		"service":                         "image-agent-studio-go",
		"version":                         s.cfg.Version,
		"dataDir":                         s.cfg.DataDir,
		"users":                           userCount,
		"startedAt":                       s.startedAt.Format(time.RFC3339),
		"authMode":                        "studio-local",
		"registrationEnabled":             s.cfg.RegistrationEnabled,
		"assetStoreReady":                 s.assets != nil,
		"personalProviderEncryptionReady": s.vault != nil,
		"providerMode":                    "admin-provider-links",
		"recoveredInterruptedJobs":        s.recoveredJobs,
	})
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	count, err := s.store.UserCount()
	if err != nil {
		writeError(w, err)
		return
	}
	if count > 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "error": "BOOTSTRAP_ALREADY_DONE"})
		return
	}
	ipKey := "bootstrap:" + s.clientIP(r)
	if s.loginLimiter != nil {
		if res, _ := s.loginLimiter.Check(ipKey); !res.Allowed {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{"ok": false, "error": "LOGIN_RATE_LIMITED"})
			return
		}
	}
	if s.cfg.BootstrapToken != "" {
		provided := r.Header.Get("X-Studio-Bootstrap-Token")
		if len(provided) != len(s.cfg.BootstrapToken) || subtle.ConstantTimeCompare([]byte(provided), []byte(s.cfg.BootstrapToken)) != 1 {
			if s.loginLimiter != nil {
				_, _ = s.loginLimiter.RecordFailure(ipKey)
			}
			writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "BOOTSTRAP_TOKEN_REQUIRED"})
			return
		}
	}

	var body struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	user, err := s.store.CreateUser(body.Email, body.Password, body.DisplayName, store.RoleAdmin)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "user": store.Public(user)})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	ipKey := "httpapi-login:" + s.clientIP(r) + ":" + strings.ToLower(strings.TrimSpace(body.Email))
	if s.loginLimiter != nil {
		if res, _ := s.loginLimiter.Check(ipKey); !res.Allowed {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{"ok": false, "error": "LOGIN_RATE_LIMITED"})
			return
		}
	}
	session, user, err := s.store.Login(body.Email, body.Password)
	if err != nil {
		if s.loginLimiter != nil {
			_, _ = s.loginLimiter.RecordFailure(ipKey)
		}
		writeError(w, err)
		return
	}
	if s.loginLimiter != nil {
		s.loginLimiter.Reset(ipKey)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"token":     session.Token,
		"expiresAt": session.ExpiresAt,
		"user":      user,
	})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.RegistrationEnabled {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "REGISTRATION_DISABLED"})
		return
	}
	var body struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	user, err := s.store.CreateUser(body.Email, body.Password, body.DisplayName, store.RoleCreator)
	if err != nil {
		writeError(w, err)
		return
	}
	session, publicUser, err := s.store.Login(user.Email, body.Password)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"ok": true, "token": session.Token, "expiresAt": session.ExpiresAt, "user": publicUser,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	token := bearerToken(r)
	if token != "" {
		if err := s.store.Logout(token); err != nil {
			writeError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": user})
}

func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	sessionID := r.URL.Query().Get("sessionId")

	switch r.Method {
	case http.MethodGet:
		session, err := s.store.ReadStudioSession(user, sessionID)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "session": session})
	case http.MethodPost:
		var body map[string]any
		if !decodeJSONWithLimit(w, r, &body, 16<<20) {
			return
		}
		session, err := s.store.WriteStudioSession(user, sessionID, body)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "session": session})
	case http.MethodDelete:
		if err := s.store.DeleteStudioSession(user, sessionID); err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleHistory(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}

	switch r.Method {
	case http.MethodGet:
		limit := queryInt(r, "limit", 30)
		offset := queryInt(r, "offset", 0)
		page, err := s.store.ListHistory(user, limit, offset)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         true,
			"records":    page.Records,
			"total":      page.Total,
			"nextOffset": page.NextOffset,
		})
	case http.MethodPost:
		var body map[string]any
		if !decodeJSONWithLimit(w, r, &body, 16<<20) {
			return
		}
		record, err := s.store.AppendHistory(user, body, 200)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "record": record})
	case http.MethodDelete:
		if err := s.store.ClearHistory(user); err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleHistoryRecord(w http.ResponseWriter, r *http.Request, recordID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodDelete {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	if strings.Contains(recordID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
		return
	}
	if err := s.store.DeleteHistory(user, recordID); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleGenerationJobs(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}

	switch r.Method {
	case http.MethodGet:
		page, err := s.store.ListJobs(user, r.URL.Query().Get("sessionId"), queryInt(r, "limit", 40), queryInt(r, "offset", 0))
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         true,
			"jobs":       page.Jobs,
			"total":      page.Total,
			"nextOffset": page.NextOffset,
		})
	case http.MethodPost:
		var body map[string]any
		if !decodeJSONWithLimit(w, r, &body, 16<<20) {
			return
		}
		job, duplicate, err := s.store.CreateJob(user, body, 120)
		if err != nil {
			writeError(w, err)
			return
		}
		if !duplicate {
			s.events.Publish(user.ID, job.ID, jobevents.EventType("queued"), job)
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": job, "duplicate": duplicate})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleGenerationJob(w http.ResponseWriter, r *http.Request, jobID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if strings.Contains(jobID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
		return
	}

	switch r.Method {
	case http.MethodGet:
		job, found, err := s.store.GetJob(user, jobID)
		if err != nil {
			writeError(w, err)
			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": job})
	case http.MethodDelete:
		s.cancelExecution(user.ID, jobID)
		job, found, err := s.store.CancelJob(user, jobID)
		if err != nil {
			writeError(w, err)
			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
			return
		}
		s.events.Publish(user.ID, job.ID, jobevents.EventType("canceled"), job)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": job})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleGenerationJobRetry(w http.ResponseWriter, r *http.Request, jobID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	retry, found, err := s.store.RetryJob(user, jobID, 120)
	if err != nil {
		status := http.StatusConflict
		if errors.Is(err, store.ErrJobNotRetryable) {
			writeJSON(w, status, map[string]any{"ok": false, "error": "JOB_NOT_RETRYABLE"})
			return
		}
		if errors.Is(err, store.ErrJobRetryActive) {
			writeJSON(w, status, map[string]any{"ok": false, "error": "JOB_RETRY_ALREADY_ACTIVE", "job": retry})
			return
		}
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
		return
	}
	s.events.Publish(user.ID, retry.ID, jobevents.EventType(store.JobStatusQueued), retry)
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": retry})
}

func (s *Server) handleGenerationJobEvents(w http.ResponseWriter, r *http.Request, jobID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	if jobID == "" || strings.Contains(jobID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
		return
	}
	job, found, err := s.store.GetJob(user, jobID)
	if err != nil {
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "EVENT_STREAM_UNAVAILABLE"})
		return
	}

	afterSequence := uint64(0)
	lastEventID := strings.TrimSpace(r.Header.Get("Last-Event-ID"))
	if lastEventID == "" {
		lastEventID = strings.TrimSpace(r.URL.Query().Get("after"))
	}
	if value, parseErr := strconv.ParseUint(lastEventID, 10, 64); parseErr == nil {
		afterSequence = value
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	if !writeServerEvent(w, "", "snapshot", job) {
		return
	}
	flusher.Flush()

	events, unsubscribe := s.events.Subscribe(user.ID, job.ID, afterSequence)
	defer unsubscribe()
	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case event, open := <-events:
			if !open {
				return
			}
			if !writeServerEvent(w, strconv.FormatUint(event.Sequence, 10), string(event.Type), event) {
				return
			}
			flusher.Flush()
		case now := <-heartbeat.C:
			if !writeServerEvent(w, "", string(jobevents.EventTypeHeartbeat), map[string]any{"at": now.UTC()}) {
				return
			}
			flusher.Flush()
		}
	}
}

func writeServerEvent(w io.Writer, id, eventType string, data any) bool {
	body, err := json.Marshal(data)
	if err != nil {
		return false
	}
	if id != "" {
		if _, err := fmt.Fprintf(w, "id: %s\n", id); err != nil {
			return false
		}
	}
	if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", eventType, body); err != nil {
		return false
	}
	return true
}

func (s *Server) handleGenerationJobExecute(w http.ResponseWriter, r *http.Request, jobID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	if !s.cfg.ExecutionEnabled {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "GO_EXECUTION_DISABLED"})
		return
	}
	job, found, err := s.store.GetJob(user, jobID)
	if err != nil {
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
		return
	}
	link, token, _, found, err := s.resolveProvider(user, job.ProviderID)
	if err != nil {
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "PROVIDER_NOT_FOUND"})
		return
	}
	plan, err := provider.BuildGenerationPlan(link, job, token != "")
	if err != nil {
		writeError(w, err)
		return
	}
	if err := netguard.ValidateOutboundURL(plan.Endpoint, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "PROVIDER_URL_NOT_ALLOWED"})
		return
	}
	executionClient, err := newPersonalProviderHTTPClient(r.Context(), plan.Endpoint, s.cfg.AllowPrivateProviderURLs)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "PROVIDER_URL_NOT_ALLOWED"})
		return
	}

	job, found, claimed, err := s.store.ClaimJob(user, job.ID)
	if err != nil {
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "GENERATION_JOB_NOT_FOUND"})
		return
	}
	if !claimed {
		switch job.Status {
		case store.JobStatusCompleted:
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": job, "duplicate": true})
		case store.JobStatusDispatching, store.JobStatusUpstream, store.JobStatusSaving:
			writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": job, "duplicate": true})
		default:
			writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "error": "JOB_NOT_EXECUTABLE", "job": job})
		}
		return
	}
	s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusDispatching), job)
	job, _, err = s.store.TransitionJob(user, job.ID, store.JobStatusUpstream, nil, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusUpstream), job)
	if job.Mode == "video" {
		ctx, finish := s.beginExecution(user.ID, job.ID, job.Mode)
		go s.executeVideoJob(ctx, finish, user, job, plan, token, executionClient)
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": job})
		return
	}

	ctx, cancel := s.beginExecution(user.ID, job.ID, job.Mode)
	defer cancel()
	result, executeErr := executor.Execute(ctx, plan, token, executionClient)
	if executeErr != nil {
		current, _, _ := s.store.GetJob(user, job.ID)
		if current.Status == store.JobStatusCanceled {
			writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "error": "JOB_CANCELED", "job": current})
			return
		}
		failure := executorErrorPayload(executeErr)
		failed, _, transitionErr := s.store.TransitionJob(user, job.ID, store.JobStatusFailed, nil, failure)
		if transitionErr == nil {
			s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusFailed), failed)
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": failure["code"], "job": failed})
		return
	}

	needsSaving := false
	for _, image := range result.Images {
		if image.B64JSON != "" {
			needsSaving = true
			break
		}
	}
	if needsSaving {
		job, _, err = s.store.TransitionJob(user, job.ID, store.JobStatusSaving, nil, nil)
		if err != nil {
			writeError(w, err)
			return
		}
		s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusSaving), job)
	}
	resultURLs, err := s.persistGeneratedImages(user, job.ID, result)
	if err != nil {
		failure := map[string]any{"code": "GENERATED_ASSET_SAVE_FAILED", "message": err.Error()}
		failed, _, _ := s.store.TransitionJob(user, job.ID, store.JobStatusFailed, nil, failure)
		s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusFailed), failed)
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "GENERATED_ASSET_SAVE_FAILED", "job": failed})
		return
	}
	completed, _, err := s.store.TransitionJob(user, job.ID, store.JobStatusCompleted, resultURLs, nil)
	if err != nil {
		writeError(w, err)
		return
	}
	s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusCompleted), completed)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": completed})
}

func (s *Server) resolveProvider(user store.PublicUser, providerID string) (store.ProviderLink, string, bool, bool, error) {
	link, found, err := s.store.GetProviderLinkForUser(user, providerID)
	if err != nil {
		return store.ProviderLink{}, "", false, false, err
	}
	if found {
		return link, providerAuthToken(link), false, true, nil
	}
	connection, found, err := s.store.GetProviderConnection(user, providerID)
	if err != nil || !found || !connection.Enabled {
		return store.ProviderLink{}, "", true, false, err
	}
	if s.vault == nil {
		return store.ProviderLink{}, "", true, false, providerconnections.ErrSecretUnavailable
	}
	credentials, err := providerconnections.Open(s.vault, connection)
	if err != nil {
		return store.ProviderLink{}, "", true, false, err
	}
	token := credentials.APIKey
	if token == "" {
		token = credentials.AccessToken
	}
	return store.ProviderLink{
		ID: connection.ID, ProviderType: connection.ProviderType, Label: connection.Label,
		Enabled: connection.Enabled, BaseURL: connection.BaseURL, ModelBaseURL: connection.ModelBaseURL,
		AccountMode: connection.AccountMode,
	}, token, true, true, nil
}
