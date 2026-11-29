package httpapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/assets"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/executor"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/jobevents"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/providerconnections"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/workflow"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func (s *Server) beginExecution(userID, jobID, mode string) (context.Context, context.CancelFunc) {
	timeout := time.Duration(s.cfg.ExecutionTimeoutSeconds) * time.Second
	if mode == "video" {
		timeout = time.Duration(s.cfg.VideoExecutionTimeoutSeconds) * time.Second
	}
	if timeout <= 0 {
		timeout = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	key := userID + ":" + jobID
	s.executionMu.Lock()
	s.executionCancels[key] = cancel
	s.executionMu.Unlock()
	return ctx, func() {
		cancel()
		s.executionMu.Lock()
		delete(s.executionCancels, key)
		s.executionMu.Unlock()
	}
}

func (s *Server) executeVideoJob(ctx context.Context, finish context.CancelFunc, user store.PublicUser, job store.GenerationJob, plan provider.DispatchPlan, token string, client *http.Client) {
	defer finish()
	result, err := executor.ExecuteVideo(ctx, plan, token, client, executor.VideoOptions{
		ClientRequestID:     job.ID,
		PollInterval:        time.Duration(s.cfg.VideoPollIntervalMS) * time.Millisecond,
		MaxTransientRetries: s.cfg.VideoPollMaxTransientFailures,
		OnProgress: func(string) {
			current, found, getErr := s.store.GetJob(user, job.ID)
			if getErr != nil || !found || current.Status == store.JobStatusCanceled {
				return
			}
			s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusUpstream), current)
		},
	})
	if err != nil {
		current, _, _ := s.store.GetJob(user, job.ID)
		if current.Status == store.JobStatusCanceled {
			return
		}
		failure := executorErrorPayload(err)
		failed, _, transitionErr := s.store.TransitionJob(user, job.ID, store.JobStatusFailed, nil, failure)
		if transitionErr == nil {
			s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusFailed), failed)
		}
		return
	}

	saving, found, err := s.store.TransitionJob(user, job.ID, store.JobStatusSaving, nil, nil)
	if err != nil || !found {
		return
	}
	s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusSaving), saving)
	resultURL, err := s.persistGeneratedVideo(user, job.ID, result)
	if err != nil {
		failure := map[string]any{"code": "GENERATED_ASSET_SAVE_FAILED", "message": err.Error()}
		failed, _, _ := s.store.TransitionJob(user, job.ID, store.JobStatusFailed, nil, failure)
		s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusFailed), failed)
		return
	}
	completed, _, err := s.store.TransitionJob(user, job.ID, store.JobStatusCompleted, []string{resultURL}, nil)
	if err == nil {
		s.events.Publish(user.ID, job.ID, jobevents.EventType(store.JobStatusCompleted), completed)
	}
}

func (s *Server) cancelExecution(userID, jobID string) {
	s.executionMu.Lock()
	cancel := s.executionCancels[userID+":"+jobID]
	s.executionMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func executorErrorPayload(err error) map[string]any {
	payload := map[string]any{"code": "GENERATION_EXECUTION_FAILED", "message": err.Error()}
	var executionErr *executor.Error
	if errors.As(err, &executionErr) {
		payload["code"] = executionErr.Code
		if executionErr.UpstreamStatus != 0 {
			payload["upstreamStatus"] = executionErr.UpstreamStatus
		}
		if executionErr.UpstreamBody != "" {
			payload["upstreamBody"] = executionErr.UpstreamBody
		}
	}
	return payload
}

func (s *Server) persistGeneratedImages(user store.PublicUser, jobID string, result executor.Result) ([]string, error) {
	urls := make([]string, 0, len(result.Images))
	for index, image := range result.Images {
		if image.B64JSON == "" {
			if image.URL != "" {
				parsed, err := url.Parse(image.URL)
				if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil {
					return nil, errors.New("invalid generated image URL")
				}
				urls = append(urls, image.URL)
			}
			continue
		}
		if s.assets == nil {
			return nil, errors.New("asset store unavailable")
		}
		body, err := base64.StdEncoding.DecodeString(image.B64JSON)
		if err != nil {
			body, err = base64.RawStdEncoding.DecodeString(image.B64JSON)
		}
		if err != nil {
			return nil, errors.New("invalid base64 image")
		}
		mediaType := http.DetectContentType(body)
		if !allowedAssetMediaType(mediaType) || strings.HasPrefix(mediaType, "video/") {
			return nil, errors.New("unsupported generated image type")
		}
		filename := fmt.Sprintf("generated-%s-%d%s", jobID, index+1, mediaExtension(mediaType))
		asset, err := s.assets.Put(bytes.NewReader(body), assets.Metadata{Filename: filename, MediaType: mediaType})
		if err != nil {
			return nil, err
		}
		if _, err := s.store.AttachUserAsset(user, store.UserAsset{
			Digest: asset.Digest, Filename: filename, MediaType: mediaType, Size: asset.Size, CreatedAt: asset.CreatedAt,
		}); err != nil {
			return nil, err
		}
		urls = append(urls, "/studio-api/assets/"+asset.Digest)
	}
	if len(urls) == 0 {
		return nil, errors.New("no generated images")
	}
	return urls, nil
}

func (s *Server) persistGeneratedVideo(user store.PublicUser, jobID string, result executor.VideoResult) (string, error) {
	if s.assets == nil {
		return "", errors.New("asset store unavailable")
	}
	if len(result.Body) == 0 {
		return "", errors.New("generated video is empty")
	}
	mediaType := strings.ToLower(strings.TrimSpace(strings.Split(result.MediaType, ";")[0]))
	if !strings.HasPrefix(mediaType, "video/") || !allowedAssetMediaType(mediaType) {
		return "", errors.New("unsupported generated video type")
	}
	filename := fmt.Sprintf("generated-%s-1%s", jobID, mediaExtension(mediaType))
	asset, err := s.assets.Put(bytes.NewReader(result.Body), assets.Metadata{Filename: filename, MediaType: mediaType})
	if err != nil {
		return "", err
	}
	if _, err := s.store.AttachUserAsset(user, store.UserAsset{
		Digest: asset.Digest, Filename: filename, MediaType: mediaType, Size: asset.Size, CreatedAt: asset.CreatedAt,
	}); err != nil {
		return "", err
	}
	return "/studio-api/assets/" + asset.Digest, nil
}

func mediaExtension(mediaType string) string {
	switch strings.ToLower(strings.Split(mediaType, ";")[0]) {
	case "image/jpeg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "image/avif":
		return ".avif"
	case "video/webm":
		return ".webm"
	case "video/quicktime":
		return ".mov"
	case "video/mp4":
		return ".mp4"
	default:
		return ".png"
	}
}

func (s *Server) handleGenerationJobDispatchPlan(w http.ResponseWriter, r *http.Request, jobID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	if strings.Contains(jobID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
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
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "jobId": job.ID, "dispatchPlan": plan})
}

func (s *Server) handleGenerationJobContinuationPlan(w http.ResponseWriter, r *http.Request, jobID string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	if strings.Contains(jobID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
		return
	}
	var body workflow.ContinuationRequest
	if !decodeJSON(w, r, &body) {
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
	plan, err := workflow.BuildContinuationPlan(job, body)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "jobId": job.ID, "continuationPlan": plan})
}

func (s *Server) handleProviders(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	links, err := s.store.ListProviderLinksForUser(user)
	if err != nil {
		writeError(w, err)
		return
	}
	publicLinks := make([]store.PublicProviderLink, 0, len(links))
	for _, link := range links {
		publicLinks = append(publicLinks, store.PublicProvider(link))
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "providers": publicLinks})
}

func (s *Server) handleProviderConnections(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		connections, err := s.store.ListProviderConnections(user)
		if err != nil {
			writeError(w, err)
			return
		}
		public := make([]providerconnections.PublicConnection, 0, len(connections))
		for _, connection := range connections {
			public = append(public, providerconnections.Public(connection))
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connections": public})
	case http.MethodPost:
		if s.vault == nil {
			writeJSON(w, http.StatusFailedDependency, map[string]any{"ok": false, "error": "PROVIDER_ENCRYPTION_NOT_CONFIGURED"})
			return
		}
		var input providerconnections.Input
		if !decodeJSON(w, r, &input) {
			return
		}
		connection, err := s.connectionFromInput(user, input, providerconnections.Connection{})
		if err != nil {
			writeError(w, err)
			return
		}
		created, err := s.store.CreateProviderConnection(user, connection)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "connection": providerconnections.Public(created)})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleProviderConnection(w http.ResponseWriter, r *http.Request, connectionPath string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	connectionID := connectionPath
	models := false
	if id, suffix, found := strings.Cut(connectionPath, "/"); found {
		if suffix != "models" || strings.Contains(suffix, "/") {
			writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
			return
		}
		connectionID = id
		models = true
	}
	if connectionID == "" || providerconnections.CleanID(connectionID) != connectionID {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "PROVIDER_CONNECTION_NOT_FOUND"})
		return
	}
	existing, found, err := s.store.GetProviderConnection(user, connectionID)
	if err != nil {
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "PROVIDER_CONNECTION_NOT_FOUND"})
		return
	}
	if models {
		s.handleProviderConnectionModels(w, r, existing)
		return
	}

	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connection": providerconnections.Public(existing)})
	case http.MethodPut:
		if s.vault == nil {
			writeJSON(w, http.StatusFailedDependency, map[string]any{"ok": false, "error": "PROVIDER_ENCRYPTION_NOT_CONFIGURED"})
			return
		}
		var input providerconnections.Input
		if !decodeJSON(w, r, &input) {
			return
		}
		connection, err := s.connectionFromInput(user, input, existing)
		if err != nil {
			writeError(w, err)
			return
		}
		updated, err := s.store.UpdateProviderConnection(user, connectionID, connection)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connection": providerconnections.Public(updated)})
	case http.MethodDelete:
		if err := s.store.DeleteProviderConnection(user, connectionID); err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) connectionFromInput(user store.PublicUser, input providerconnections.Input, existing providerconnections.Connection) (providerconnections.Connection, error) {
	id := providerconnections.CleanID(input.ID)
	if existing.ID != "" {
		id = existing.ID
	} else if id == "" {
		id = providerconnections.NewID()
	}
	credentials := providerconnections.Credentials{}
	if existing.ID != "" {
		opened, err := providerconnections.Open(s.vault, existing)
		if err != nil {
			return providerconnections.Connection{}, err
		}
		credentials = opened
	}
	if input.APIKey != nil {
		credentials.APIKey = strings.TrimSpace(*input.APIKey)
	}
	if input.AccessToken != nil {
		credentials.AccessToken = strings.TrimSpace(*input.AccessToken)
	}
	envelope, err := providerconnections.Seal(s.vault, user.ID, id, credentials)
	if err != nil {
		return providerconnections.Connection{}, err
	}
	return providerconnections.Normalize(providerconnections.Connection{
		ID: id, OwnerID: user.ID, ProviderType: input.ProviderType, Label: input.Label,
		Enabled: input.Enabled, BaseURL: input.BaseURL, ModelBaseURL: input.ModelBaseURL,
		AccountMode: input.AccountMode, APIKeyConfigured: credentials.APIKey != "",
		AccessTokenConfigured: credentials.AccessToken != "", Credentials: envelope,
	}), nil
}
