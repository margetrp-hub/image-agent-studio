package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/executor"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/jobevents"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/providerconnections"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
)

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
