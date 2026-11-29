package production

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

var mdImagePattern = regexp.MustCompile(`!\[[^\]]*\]\((data:image/[^;\s)]+;base64,[A-Za-z0-9+/=\s]+|https?://[^\s)]+)\)`)

type parsedImageInput struct {
	Mime   string
	Buffer []byte
	Ext    string
	Name   string
}

type jobRuntime struct {
	APIKey                string
	APIKeySource          string
	PlatformProviderID    string
	ProviderLabel         string
	ConnectionID          string
	ConnectionFingerprint string
	GatewayBaseURL        string
	ProviderType          string
	Images                []parsedImageInput
	Mask                  *parsedImageInput
	Plan                  InvocationPlan
	CostAmount            int64
	CostUnit              int64
	CostQuantity          int
	Operation             string
}

type sseClient struct {
	ch        chan string
	sessionID string
}

type userJobQueue struct {
	running int
	items   []queuedJobItem
}

type queuedJobItem struct {
	auth         AuthContext
	jobID        string
	runtime      jobRuntime
	resumeTaskID string
}

type GenerationManager struct {
	cfg        Config
	store      *UserStore
	authStore  *sqliteauth.Store
	httpClient *http.Client

	mu                sync.Mutex
	sseClients        map[string]map[*sseClient]struct{}
	activeControllers map[string]context.CancelFunc
	queues            map[string]*userJobQueue
	shutdownCh        chan struct{}
	closed            bool
}

func NewGenerationManager(cfg Config, store *UserStore, authStore *sqliteauth.Store) *GenerationManager {
	return &GenerationManager{
		cfg:               cfg,
		store:             store,
		authStore:         authStore,
		httpClient:        netguard.NewSafeHTTPClient(cfg.AllowPrivateProviderURLs, cfg.GatewayFetchTimeout),
		sseClients:        make(map[string]map[*sseClient]struct{}),
		activeControllers: make(map[string]context.CancelFunc),
		queues:            make(map[string]*userJobQueue),
		shutdownCh:        make(chan struct{}),
	}
}

// Close closes SSE channels, drains un-dispatched queued jobs, and cancels active generation controllers during graceful shutdown.
func (g *GenerationManager) Close() {
	g.mu.Lock()
	if !g.closed {
		g.closed = true
		close(g.shutdownCh)
	}
	cancels := make([]context.CancelFunc, 0, len(g.activeControllers))
	for _, cancel := range g.activeControllers {
		if cancel != nil {
			cancels = append(cancels, cancel)
		}
	}
	var pending []queuedJobItem
	for userKey, q := range g.queues {
		if q != nil && len(q.items) > 0 {
			pending = append(pending, q.items...)
			q.items = nil
		}
		_ = userKey
	}
	g.mu.Unlock()

	for _, cancel := range cancels {
		cancel()
	}

	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	for _, item := range pending {
		unlock := g.store.userLocks.Acquire(item.auth.UserKey)
		jobs, err := g.store.ReadJobs(item.auth.UserDir)
		if err == nil {
			changed := false
			for _, j := range jobs {
				if strField(j, "id") == item.jobID && isActiveJobStatus(strField(j, "status")) {
					if billing, ok := j["billing"].(map[string]any); ok && billing != nil && g.authStore != nil && item.auth.User != nil {
						amt := int64(intField(billing, "amount", 0))
						if amt > 0 && strField(billing, "status") == "reserved" {
							if sum, rErr := g.authStore.RefundCredits(item.auth.User.ID, amt, "generation-refund:"+item.jobID, "generation:"+item.jobID, map[string]any{"jobId": item.jobID, "reason": "shutdown_before_dispatch"}); rErr == nil {
								billing["status"] = "refunded"
								billing["balanceAfter"] = sum.Balance
							}
						}
						j["billing"] = billing
					}
					j["status"] = "canceled"
					j["stage"] = "canceled"
					j["updatedAt"] = nowISO
					j["completedAt"] = nowISO
					j["error"] = map[string]any{
						"code":    "JOB_CANCELED_ON_SHUTDOWN",
						"message": "The queued job was canceled during server shutdown before dispatch.",
					}
					changed = true
					break
				}
			}
			if changed {
				_ = g.store.WriteJobs(item.auth.UserDir, jobs)
			}
		}
		unlock()
	}
}

// RecoverInterruptedJobs scans persisted user jobs at startup, marks interrupted active jobs unknown,
// and refunds credits for queued jobs that had not been dispatched before restart.
func (g *GenerationManager) RecoverInterruptedJobs() {
	usersRoot := filepath.Join(g.cfg.DataDir, "users")
	entries, err := os.ReadDir(usersRoot)
	if err != nil {
		return
	}
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		userDir := filepath.Join(usersRoot, entry.Name())
		unlock := g.store.userLocks.Acquire(entry.Name())
		_ = g.store.RecoverUserRestore(userDir)
		jobs, readErr := g.store.ReadJobs(userDir)
		if readErr == nil && len(jobs) > 0 {
			changed := false
			for _, j := range jobs {
				st := strField(j, "status")
				if !isActiveJobStatus(st) {
					continue
				}
				jid := strField(j, "id")
				if billing, ok := j["billing"].(map[string]any); ok && billing != nil {
					if st == "queued" && strField(billing, "status") == "reserved" && g.authStore != nil {
						uid := strField(billing, "userId")
						amt := int64(intField(billing, "amount", 0))
						if uid != "" && amt > 0 {
							if sum, rErr := g.authStore.RefundCredits(uid, amt, "generation-refund:"+jid, "generation:"+jid, map[string]any{"jobId": jid, "reason": "interrupted_queued_restart"}); rErr == nil {
								billing["status"] = "refunded"
								billing["balanceAfter"] = sum.Balance
							} else {
								billing["status"] = "unknown"
							}
						} else {
							billing["status"] = "unknown"
						}
					} else if strField(billing, "status") == "reserved" {
						billing["status"] = "unknown"
					}
					j["billing"] = billing
				}
				j["status"] = "unknown"
				j["stage"] = "unknown"
				j["updatedAt"] = nowISO
				j["completedAt"] = nowISO
				j["error"] = map[string]any{
					"code":    "INTERRUPTED_BY_RESTART",
					"message": "The job was interrupted when the service restarted and requires verification.",
				}
				changed = true
			}
			if changed {
				_ = g.store.WriteJobs(userDir, jobs)
			}
		}
		unlock()
	}
}

func (g *GenerationManager) emitStreamEvent(userKey, eventName string, payload map[string]any) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return
	}
	sessionID := strField(payload, "sessionId")
	msg := fmt.Sprintf("event: %s\ndata: %s\n\n", eventName, encoded)

	g.mu.Lock()
	defer g.mu.Unlock()
	for client := range g.sseClients[userKey] {
		if client.sessionID != "" && sessionID != "" && client.sessionID != sessionID {
			continue
		}
		select {
		case client.ch <- msg:
		default:
		}
	}
}

func (g *GenerationManager) ServeStream(w http.ResponseWriter, r *http.Request, auth AuthContext) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSONError(w, http.StatusInternalServerError, "STREAM_UNSUPPORTED", "")
		return
	}
	sessionID := strings.TrimSpace(r.URL.Query().Get("sessionId"))
	jobs, err := g.store.ReadJobs(auth.UserDir)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "STUDIO_HISTORY_FAILED", "")
		return
	}
	var filtered []map[string]any
	for _, job := range jobs {
		if sessionID == "" || strField(job, "sessionId") == sessionID {
			filtered = append(filtered, job)
		}
		if len(filtered) >= 40 {
			break
		}
	}
	if filtered == nil {
		filtered = []map[string]any{}
	}
	snapBytes, _ := json.Marshal(map[string]any{"ok": true, "jobs": filtered})

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprintf(w, "event: snapshot\ndata: %s\n\n", snapBytes)
	flusher.Flush()

	client := &sseClient{ch: make(chan string, 32), sessionID: sessionID}
	g.mu.Lock()
	if g.sseClients[auth.UserKey] == nil {
		g.sseClients[auth.UserKey] = make(map[*sseClient]struct{})
	}
	g.sseClients[auth.UserKey][client] = struct{}{}
	g.mu.Unlock()

	defer func() {
		g.mu.Lock()
		if set := g.sseClients[auth.UserKey]; set != nil {
			delete(set, client)
			if len(set) == 0 {
				delete(g.sseClients, auth.UserKey)
			}
		}
		g.mu.Unlock()
	}()

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-g.shutdownCh:
			return
		case <-r.Context().Done():
			return
		case msg := <-client.ch:
			_, _ = io.WriteString(w, msg)
			flusher.Flush()
		case <-heartbeat.C:
			_, _ = io.WriteString(w, ": keepalive\n\n")
			flusher.Flush()
		}
	}
}

func (g *GenerationManager) HasActiveJobs(userKey string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	q := g.queues[userKey]
	return q != nil && (q.running > 0 || len(q.items) > 0)
}

func (g *GenerationManager) Enqueue(auth AuthContext, job map[string]any, rt jobRuntime, resumeTaskID string) {
	jobID := strField(job, "id")
	rtKey := auth.UserKey + ":" + jobID

	g.mu.Lock()
	if _, active := g.activeControllers[rtKey]; active {
		g.mu.Unlock()
		return
	}
	q := g.queues[auth.UserKey]
	if q == nil {
		q = &userJobQueue{}
		g.queues[auth.UserKey] = q
	}
	for _, existing := range q.items {
		if existing.jobID == jobID {
			g.mu.Unlock()
			return
		}
	}
	q.items = append(q.items, queuedJobItem{auth: auth, jobID: jobID, runtime: rt, resumeTaskID: resumeTaskID})
	g.mu.Unlock()

	go g.drainQueue(auth.UserKey)
}

func (g *GenerationManager) drainQueue(userKey string) {
	for {
		g.mu.Lock()
		q := g.queues[userKey]
		if q == nil || len(q.items) == 0 || (g.cfg.JobConcurrency > 0 && q.running >= g.cfg.JobConcurrency) {
			g.mu.Unlock()
			return
		}
		item := q.items[0]
		q.items = q.items[1:]
		q.running++
		g.mu.Unlock()

		go func(qi queuedJobItem) {
			defer func() {
				g.mu.Lock()
				if q2 := g.queues[userKey]; q2 != nil {
					if q2.running > 0 {
						q2.running--
					}
				}
				g.mu.Unlock()
				g.drainQueue(userKey)
			}()
			g.runJob(qi.auth, qi.jobID, qi.runtime, qi.resumeTaskID)
		}(item)
	}
}

func (g *GenerationManager) Cancel(auth AuthContext, jobID string) (map[string]any, error) {
	rtKey := auth.UserKey + ":" + jobID

	g.mu.Lock()
	cancel := g.activeControllers[rtKey]
	queued := false
	if q := g.queues[auth.UserKey]; q != nil {
		filtered := q.items[:0]
		for _, it := range q.items {
			if it.jobID == jobID {
				queued = true
			} else {
				filtered = append(filtered, it)
			}
		}
		q.items = filtered
	}
	g.mu.Unlock()

	if cancel != nil {
		cancel()
	}

	unlock := g.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	if err := g.store.RecoverUserRestore(auth.UserDir); err != nil {
		return nil, err
	}
	jobs, err := g.store.ReadJobs(auth.UserDir)
	if err != nil {
		return nil, err
	}
	var current map[string]any
	for _, j := range jobs {
		if strField(j, "id") == jobID {
			current = j
			break
		}
	}
	if current == nil {
		return nil, errAPI(http.StatusNotFound, "GENERATION_JOB_NOT_FOUND", "")
	}
	if !isActiveJobStatus(strField(current, "status")) {
		return current, nil
	}

	upstreamUnknown := cancel != nil || !queued
	nextStatus := "canceled"
	errCode := "JOB_CANCELED"
	errMsg := "The queued job was canceled before dispatch."
	if upstreamUnknown {
		nextStatus = "unknown"
		errCode = "JOB_CANCELED_UPSTREAM_UNKNOWN"
		errMsg = "The job was canceled locally after dispatch. The upstream result and billing require reconciliation."
	}

	if billing, ok := current["billing"].(map[string]any); ok && billing != nil {
		if upstreamUnknown {
			billing["status"] = "unknown"
			billing["unknownReason"] = "canceled_after_dispatch"
		} else if !upstreamUnknown && g.authStore != nil && auth.User != nil {
			amt := int64(intField(billing, "amount", 0))
			if amt > 0 {
				if sum, rErr := g.authStore.RefundCredits(auth.User.ID, amt, "generation-refund:"+jobID, "generation:"+jobID, map[string]any{"jobId": jobID, "reason": "canceled_before_dispatch"}); rErr == nil {
					billing["status"] = "refunded"
					billing["balanceAfter"] = sum.Balance
				}
			}
		}
		current["billing"] = billing
	}

	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	current["status"] = nextStatus
	current["stage"] = nextStatus
	current["updatedAt"] = nowISO
	current["completedAt"] = nowISO
	current["error"] = map[string]any{"code": errCode, "message": errMsg}
	_ = g.store.WriteJobs(auth.UserDir, jobs)
	g.emitStreamEvent(auth.UserKey, "job", current)
	return current, nil
}

func (g *GenerationManager) updateJob(auth AuthContext, jobID string, patch map[string]any) map[string]any {
	unlock := g.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	jobs, err := g.store.ReadJobs(auth.UserDir)
	if err != nil {
		return nil
	}
	for i, j := range jobs {
		if strField(j, "id") == jobID {
			for k, v := range patch {
				j[k] = v
			}
			j["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
			jobs[i] = j
			_ = g.store.WriteJobs(auth.UserDir, jobs)
			g.emitStreamEvent(auth.UserKey, "job", j)
			return j
		}
	}
	return nil
}

func (g *GenerationManager) runJob(auth AuthContext, jobID string, rt jobRuntime, resumeTaskID string) {
	ctx, cancel := context.WithTimeout(context.Background(), g.cfg.JobTimeout)
	rtKey := auth.UserKey + ":" + jobID
	g.mu.Lock()
	g.activeControllers[rtKey] = cancel
	g.mu.Unlock()
	defer func() {
		cancel()
		g.mu.Lock()
		delete(g.activeControllers, rtKey)
		g.mu.Unlock()
	}()

	startedAtMS := time.Now().UnixMilli()
	initStatus := "dispatching"
	if resumeTaskID != "" {
		initStatus = "upstream"
	}
	job := g.updateJob(auth, jobID, map[string]any{
		"status":    initStatus,
		"stage":     initStatus,
		"startedAt": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"timing": map[string]any{
			"queuedAt":  startedAtMS,
			"startedAt": startedAtMS,
		},
	})
	if job == nil {
		return
	}

	var resultURLs []string
	var reqIDs []string
	var usage any
	var execErr error

	if strField(job, "mode") == "video" {
		resultURLs, reqIDs, usage, execErr = g.executeVideo(ctx, auth, job, rt, resumeTaskID)
	} else {
		resultURLs, reqIDs, usage, execErr = g.executeImage(ctx, auth, job, rt)
	}

	completedAtMS := time.Now().UnixMilli()
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")

	if execErr != nil {
		code := "GENERATION_JOB_FAILED"
		status := "failed"
		if ctx.Err() == context.DeadlineExceeded {
			code = "JOB_TIMEOUT"
			status = "unknown"
		} else if ctx.Err() == context.Canceled {
			code = "JOB_CANCELED_UPSTREAM_UNKNOWN"
			status = "unknown"
		}
		billing, _ := job["billing"].(map[string]any)
		if billing != nil {
			if status == "unknown" {
				billing["status"] = "unknown"
			} else if g.authStore != nil && auth.User != nil {
				amt := int64(intField(billing, "amount", 0))
				if amt > 0 {
					if sum, rErr := g.authStore.RefundCredits(auth.User.ID, amt, "generation-refund:"+jobID, "generation:"+jobID, map[string]any{"jobId": jobID, "reason": status}); rErr == nil {
						billing["status"] = "refunded"
						billing["balanceAfter"] = sum.Balance
					}
				}
			}
		}
		g.updateJob(auth, jobID, map[string]any{
			"status":      status,
			"stage":       status,
			"completedAt": nowISO,
			"billing":     billing,
			"timing": map[string]any{
				"startedAt":   startedAtMS,
				"completedAt": completedAtMS,
				"totalMs":     completedAtMS - startedAtMS,
			},
			"error": map[string]any{
				"code":    code,
				"message": sanitizeErrorText(execErr.Error(), rt.APIKey),
			},
		})
		return
	}

	billing, _ := job["billing"].(map[string]any)
	if billing != nil && g.authStore != nil && auth.User != nil {
		g.authStore.SettleGenerationCharge(auth.User.ID, jobID)
		billing["status"] = "charged"
	}

	nextJob := g.updateJob(auth, jobID, map[string]any{
		"status":      "succeeded",
		"stage":       "succeeded",
		"completedAt": nowISO,
		"completed":   len(resultURLs),
		"total":       max(1, len(resultURLs)),
		"resultUrls":  resultURLs,
		"requestIds":  reqIDs,
		"usage":       usage,
		"billing":     billing,
		"timing": map[string]any{
			"startedAt":   startedAtMS,
			"completedAt": completedAtMS,
			"totalMs":     completedAtMS - startedAtMS,
		},
		"error": nil,
	})
	if nextJob != nil {
		g.writeHistoryRecordForJob(auth, nextJob)
	}
}

func (g *GenerationManager) executeImage(ctx context.Context, auth AuthContext, job map[string]any, rt jobRuntime) ([]string, []string, any, error) {
	plan := rt.Plan
	count := max(1, intField(job, "count", 1))
	total := count
	if strField(job, "route") == "edits" && plan.PayloadFormat == "multipart" {
		g.updateJob(auth, strField(job, "id"), map[string]any{
			"status":            "gateway",
			"stage":             "gateway",
			"endpoint":          publicEndpoint(plan.Endpoint),
			"invocationAdapter": plan.Adapter,
		})
		endpoint := joinGatewayEndpoint(rt.GatewayBaseURL, plan.Endpoint)
		payload, reqID, err := g.postMultipart(ctx, endpoint, rt, plan.Body, strField(job, "clientRequestId"), false)
		if err != nil {
			return nil, nil, nil, err
		}
		items := normalizeImageItems(plan.Adapter, payload)
		if len(items) == 0 {
			return nil, nil, nil, fmt.Errorf("IMAGES_EDITS_RETURNED_NO_IMAGES")
		}
		g.updateJob(auth, strField(job, "id"), map[string]any{"status": "saving", "stage": "saving"})
		var urls []string
		for _, item := range items {
			stored, err := g.persistImageItem(ctx, auth, strField(job, "id"), item, len(urls), strField(job, "outputFormat"), rt)
			if err != nil {
				return nil, nil, nil, err
			}
			if stored != "" {
				urls = append(urls, stored)
				if rt.APIKeySource == "platform" && g.authStore != nil && auth.User != nil {
					_ = g.authStore.RecordGenerationOutput(auth.User.ID, strField(job, "id"), stored)
				}
			}
		}
		return urls, compactNonEmpty(reqID), payload["usage"], nil
	}

	var resultURLs []string
	var requestIDs []string
	var usage any
	for i := 0; i < total; i++ {
		clientReqID := fmt.Sprintf("%s-%d", strField(job, "clientRequestId"), i+1)
		g.updateJob(auth, strField(job, "id"), map[string]any{
			"status":            "gateway",
			"stage":             "gateway",
			"completed":         len(resultURLs),
			"total":             total,
			"endpoint":          publicEndpoint(plan.Endpoint),
			"invocationAdapter": plan.Adapter,
		})
		endpoint := joinGatewayEndpoint(rt.GatewayBaseURL, plan.Endpoint)
		payload, reqID, err := g.postJSON(ctx, endpoint, rt.APIKey, plan.Body, clientReqID, rt.ProviderType)
		if err != nil {
			return nil, nil, nil, err
		}
		items := normalizeImageItems(plan.Adapter, payload)
		if len(items) == 0 {
			return nil, nil, nil, fmt.Errorf("IMAGES_GENERATIONS_RETURNED_NO_IMAGES")
		}
		if reqID != "" {
			requestIDs = append(requestIDs, reqID)
		}
		for _, item := range items {
			stored, err := g.persistImageItem(ctx, auth, strField(job, "id"), item, len(resultURLs), strField(job, "outputFormat"), rt)
			if err != nil {
				return nil, nil, nil, err
			}
			if stored != "" {
				resultURLs = append(resultURLs, stored)
				if rt.APIKeySource == "platform" && g.authStore != nil && auth.User != nil {
					_ = g.authStore.RecordGenerationOutput(auth.User.ID, strField(job, "id"), stored)
				}
			}
		}
		if payload["usage"] != nil {
			usage = payload["usage"]
		}
	}
	return resultURLs, requestIDs, usage, nil
}

func (g *GenerationManager) executeVideo(ctx context.Context, auth AuthContext, job map[string]any, rt jobRuntime, resumeTaskID string) ([]string, []string, any, error) {
	plan := rt.Plan
	jobID := strField(job, "id")
	clientReqID := strField(job, "clientRequestId")

	var taskID, taskStatus, videoURL, taskErr string
	if resumeTaskID != "" {
		taskID = resumeTaskID
		taskStatus = "in_progress"
	} else {
		g.updateJob(auth, jobID, map[string]any{
			"status":            "gateway",
			"stage":             "gateway",
			"endpoint":          publicEndpoint(plan.Endpoint),
			"invocationAdapter": plan.Adapter,
		})
		createURL := joinGatewayEndpoint(rt.GatewayBaseURL, plan.Endpoint)
		var payload map[string]any
		var err error
		if plan.PayloadFormat == "multipart" {
			payload, _, err = g.postMultipart(ctx, createURL, rt, plan.Body, clientReqID, true)
		} else {
			payload, _, err = g.postJSON(ctx, createURL, rt.APIKey, plan.Body, clientReqID, rt.ProviderType)
		}
		if err != nil {
			return nil, nil, nil, err
		}
		taskID, taskStatus, videoURL, taskErr = extractVideoTask(payload)
	}

	if taskID == "" {
		return nil, nil, nil, fmt.Errorf("VIDEO_TASK_ID_MISSING")
	}
	if rt.APIKeySource == "platform" && resumeTaskID == "" && g.authStore != nil && auth.User != nil {
		_ = g.authStore.AttachGenerationTask(auth.User.ID, jobID, taskID)
	}
	g.updateJob(auth, jobID, map[string]any{
		"status":         chooseIf(taskStatus == "completed", "saving", "upstream"),
		"stage":          chooseIf(taskStatus == "completed", "saving", "upstream"),
		"requestIds":     []string{taskID},
		"upstreamTaskId": taskID,
	})

	transientFailures := 0
	for taskStatus != "completed" && taskStatus != "failed" {
		select {
		case <-ctx.Done():
			return nil, nil, nil, ctx.Err()
		case <-time.After(g.cfg.VideoPollInterval):
		}
		retrieveURL := joinGatewayEndpoint(rt.GatewayBaseURL, strings.ReplaceAll(plan.RetrieveEndpoint, "{id}", url.PathEscape(taskID)))
		payload, statusCode, err := g.getJSON(ctx, retrieveURL, rt.APIKey, clientReqID)
		if err != nil {
			transientFailures++
			isNotFoundOK := statusCode == http.StatusNotFound && transientFailures <= VideoPollNotFoundMaxRetry
			if !isNotFoundOK && (!isTransientHTTP(statusCode) || transientFailures > g.cfg.VideoPollMaxTransientFailure) {
				return nil, nil, nil, err
			}
			continue
		}
		transientFailures = 0
		nID, nStatus, nURL, nErr := extractVideoTask(payload)
		if nID != "" {
			taskID = nID
		}
		taskStatus = nStatus
		if nURL != "" {
			videoURL = nURL
		}
		if nErr != "" {
			taskErr = nErr
		}
		g.updateJob(auth, jobID, map[string]any{
			"status": chooseIf(taskStatus == "completed", "saving", chooseIf(taskStatus == "failed", "failed", "upstream")),
			"stage":  chooseIf(taskStatus == "completed", "saving", chooseIf(taskStatus == "failed", "failed", "upstream")),
		})
	}
	if taskStatus == "failed" {
		if taskErr == "" {
			taskErr = "VIDEO_GENERATION_FAILED"
		}
		return nil, nil, nil, fmt.Errorf("%s", taskErr)
	}
	if videoURL == "" && plan.ContentEndpoint != "" {
		videoURL = joinGatewayEndpoint(rt.GatewayBaseURL, strings.ReplaceAll(plan.ContentEndpoint, "{id}", url.PathEscape(taskID)))
	}
	if videoURL == "" {
		return nil, nil, nil, fmt.Errorf("VIDEO_GENERATION_RETURNED_NO_VIDEO")
	}

	resolved, err := resolveRelativeURL(rt.GatewayBaseURL, videoURL)
	if err != nil {
		return nil, nil, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, resolved, nil)
	if err != nil {
		return nil, nil, nil, err
	}
	if sameHTTPOrigin(resolved, rt.GatewayBaseURL) {
		req.Header.Set("Authorization", "Bearer "+rt.APIKey)
		if clientReqID != "" {
			req.Header.Set("X-Client-Request-ID", clientReqID)
		}
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, nil, nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, nil, fmt.Errorf("VIDEO_DOWNLOAD_HTTP_%d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, g.cfg.MaxVideoBytes+1))
	if err != nil || int64(len(data)) > g.cfg.MaxVideoBytes {
		return nil, nil, nil, fmt.Errorf("VIDEO_ASSET_TOO_LARGE")
	}
	stored, err := g.store.WriteAssetBuffer(auth.UserDir, jobID, data, "video/mp4", 0)
	if err != nil || stored == "" {
		return nil, nil, nil, fmt.Errorf("VIDEO_ASSET_SAVE_FAILED")
	}
	if rt.APIKeySource == "platform" && g.authStore != nil && auth.User != nil {
		_ = g.authStore.RecordGenerationOutput(auth.User.ID, jobID, stored)
	}
	return []string{stored}, []string{taskID}, nil, nil
}

func (g *GenerationManager) persistImageItem(ctx context.Context, auth AuthContext, recordID string, item map[string]any, index int, outputFormat string, rt jobRuntime) (string, error) {
	if b64 := firstNonEmpty(strField(item, "b64_json"), strField(item, "image_base64")); b64 != "" {
		clean := strings.NewReplacer(" ", "", "\n", "", "\r", "", "\t", "").Replace(b64)
		buf, err := base64.StdEncoding.DecodeString(clean)
		if err != nil || len(buf) == 0 {
			return "", fmt.Errorf("INVALID_BASE64_IMAGE")
		}
		mime := "image/png"
		if outputFormat == "jpeg" {
			mime = "image/jpeg"
		} else if outputFormat == "webp" {
			mime = "image/webp"
		}
		if len(buf) >= 3 && buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff {
			mime = "image/jpeg"
		} else if len(buf) >= 12 && string(buf[:4]) == "RIFF" && string(buf[8:12]) == "WEBP" {
			mime = "image/webp"
		}
		return g.store.WriteAssetBuffer(auth.UserDir, recordID, buf, mime, index)
	}
	rawURL := firstNonEmpty(strField(item, "url"), strField(item, "image_url"))
	if strings.HasPrefix(rawURL, "data:") {
		return g.store.StoreResultURL(auth.UserDir, recordID, rawURL, index)
	}
	if strings.HasPrefix(rawURL, "http://") || strings.HasPrefix(rawURL, "https://") {
		if err := netguard.ValidateOutboundURL(rawURL, g.cfg.AllowPrivateProviderURLs, true); err != nil {
			return "", fmt.Errorf("IMAGE_URL_NOT_ALLOWED")
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
		if err != nil {
			return "", fmt.Errorf("IMAGE_FETCH_FAILED")
		}
		resp, err := g.httpClient.Do(req)
		if err != nil {
			return "", fmt.Errorf("IMAGE_FETCH_FAILED")
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			ct := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
			if ct == "image/png" || ct == "image/jpeg" || ct == "image/webp" {
				if data, err := io.ReadAll(io.LimitReader(resp.Body, g.cfg.MaxImageBytes)); err == nil && len(data) > 0 {
					if stored, wErr := g.store.WriteAssetBuffer(auth.UserDir, recordID, data, ct, index); wErr == nil && stored != "" {
						return stored, nil
					}
				}
			}
		}
		return "", fmt.Errorf("IMAGE_PERSIST_FAILED")
	}
	return "", nil
}

func (g *GenerationManager) writeHistoryRecordForJob(auth AuthContext, job map[string]any) {
	urls, _ := job["resultUrls"].([]string)
	if len(urls) == 0 {
		return
	}
	record := map[string]any{
		"id":                 job["id"],
		"sessionId":          job["sessionId"],
		"createdAt":          job["createdAt"],
		"mode":               job["mode"],
		"providerId":         job["providerId"],
		"providerFamily":     job["providerFamily"],
		"apiKeySource":       job["apiKeySource"],
		"platformProviderId": strField(job, "platformProviderId"),
		"providerLabel":      job["providerLabel"],
		"prompt":             job["prompt"],
		"generationPrompt":   firstNonEmpty(strField(job, "generationPrompt"), strField(job, "prompt")),
		"workflow":           job["workflow"],
		"model":              job["model"],
		"size":               job["size"],
		"quality":            job["quality"],
		"outputFormat":       job["outputFormat"],
		"moderation":         job["moderation"],
		"aspect":             job["aspectRatio"],
		"aspectRatio":        job["aspectRatio"],
		"resolutionTier":     job["resolutionTier"],
		"videoAspect":        job["aspectRatio"],
		"videoAspectRatio":   job["aspectRatio"],
		"duration":           job["duration"],
		"videoDuration":      job["duration"],
		"width":              job["width"],
		"height":             job["height"],
		"fps":                job["fps"],
		"videoFps":           job["fps"],
		"videoMotion":        job["motion"],
		"videoStyle":         job["videoStyle"],
		"videoQuality":       job["videoQuality"],
		"negativePrompt":     job["negativePrompt"],
		"count":              job["count"],
		"resultUrls":         urls,
		"requestIds":         job["requestIds"],
		"timing":             job["timing"],
		"case":               nil,
	}
	unlock := g.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	records, _ := g.store.ReadRecords(auth.UserDir)
	filtered := make([]map[string]any, 0, len(records)+1)
	filtered = append(filtered, record)
	rid := strField(record, "id")
	for _, r := range records {
		if strField(r, "id") != rid {
			filtered = append(filtered, r)
		}
	}
	_ = g.store.WriteRecords(auth.UserDir, filtered)
}

func (g *GenerationManager) postJSON(ctx context.Context, endpoint, apiKey string, body any, clientReqID, providerType string) (map[string]any, string, error) {
	rawBody, err := json.Marshal(body)
	if err != nil {
		return nil, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBody))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	if providerType == "gemini-compatible" {
		req.Header.Set("X-Goog-Api-Key", apiKey)
	}
	req.Header.Set("Content-Type", "application/json")
	if clientReqID != "" {
		req.Header.Set("X-Client-Request-ID", clientReqID)
		req.Header.Set("X-Request-ID", clientReqID)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	return readGatewayJSON(resp, apiKey)
}

func (g *GenerationManager) postMultipart(ctx context.Context, endpoint string, rt jobRuntime, fields map[string]any, clientReqID string, videoRef bool) (map[string]any, string, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for k, v := range fields {
		if v == nil {
			continue
		}
		_ = writer.WriteField(k, fmt.Sprint(v))
	}
	if videoRef && len(rt.Images) > 0 {
		img := rt.Images[0]
		writeMultipartFile(writer, "input_reference", img.Name, img.Mime, img.Buffer)
	} else {
		for _, img := range rt.Images {
			writeMultipartFile(writer, "image", img.Name, img.Mime, img.Buffer)
		}
		if rt.Mask != nil {
			writeMultipartFile(writer, "mask", rt.Mask.Name, rt.Mask.Mime, rt.Mask.Buffer)
		}
	}
	_ = writer.Close()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &body)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+rt.APIKey)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if clientReqID != "" {
		req.Header.Set("X-Client-Request-ID", clientReqID)
		req.Header.Set("X-Request-ID", clientReqID)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	return readGatewayJSON(resp, rt.APIKey)
}

func (g *GenerationManager) getJSON(ctx context.Context, endpoint, apiKey, clientReqID string) (map[string]any, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Accept", "application/json")
	if clientReqID != "" {
		req.Header.Set("X-Client-Request-ID", clientReqID)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	payload, _, rErr := readGatewayJSON(resp, apiKey)
	return payload, resp.StatusCode, rErr
}

func writeMultipartFile(w *multipart.Writer, field, filename, mime string, data []byte) {
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, field, filename))
	h.Set("Content-Type", mime)
	part, err := w.CreatePart(h)
	if err == nil {
		_, _ = part.Write(data)
	}
}

func readGatewayJSON(resp *http.Response, apiKey string) (map[string]any, string, error) {
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	var payload map[string]any
	unmarshalErr := json.Unmarshal(raw, &payload)
	if unmarshalErr != nil {
		snippet := raw
		if len(snippet) > 8192 {
			snippet = snippet[:8192]
		}
		clean := sanitizeErrorText(string(snippet), apiKey)
		payload = map[string]any{"message": limitText(clean, 1200)}
	}
	reqID := firstNonEmpty(
		strField(payload, "request_id"),
		strField(payload, "id"),
		resp.Header.Get("x-request-id"),
		resp.Header.Get("openai-request-id"),
	)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := strField(payload, "message")
		if errObj, ok := payload["error"].(map[string]any); ok {
			msg = firstNonEmpty(strField(errObj, "message"), msg)
		}
		msg = limitText(redactSecret(sanitizeErrorText(msg, apiKey)), 320)
		if msg == "" || strings.HasPrefix(strings.ToLower(msg), "<html") || strings.HasPrefix(strings.ToLower(msg), "<!doctype") {
			msg = fmt.Sprintf("GATEWAY_HTTP_%d", resp.StatusCode)
		}
		return payload, reqID, errAPI(resp.StatusCode, msg, msg)
	}
	return payload, reqID, nil
}

func normalizeImageItems(adapter string, payload map[string]any) []map[string]any {
	if adapter == provider.AdapterGeminiImages {
		var items []map[string]any
		cands, _ := payload["candidates"].([]any)
		for _, c := range cands {
			cm, _ := c.(map[string]any)
			content, _ := cm["content"].(map[string]any)
			parts, _ := content["parts"].([]any)
			for _, p := range parts {
				pm, _ := p.(map[string]any)
				inline, _ := pm["inlineData"].(map[string]any)
				if inline == nil {
					inline, _ = pm["inline_data"].(map[string]any)
				}
				if b64 := strField(inline, "data"); b64 != "" {
					items = append(items, map[string]any{"b64_json": b64})
				}
			}
		}
		return items
	}
	if adapter != provider.AdapterOpenAIChatImage {
		arr, _ := payload["data"].([]any)
		var items []map[string]any
		for _, v := range arr {
			if m, ok := v.(map[string]any); ok {
				items = append(items, m)
			}
		}
		return items
	}
	var items []map[string]any
	choices, _ := payload["choices"].([]any)
	if len(choices) == 0 {
		return items
	}
	c0, _ := choices[0].(map[string]any)
	msg, _ := c0["message"].(map[string]any)
	content := msg["content"]
	var parts []any
	if arr, ok := content.([]any); ok {
		parts = arr
	} else {
		parts = []any{content}
	}
	for _, p := range parts {
		if str, ok := p.(string); ok {
			for _, m := range mdImagePattern.FindAllStringSubmatch(str, -1) {
				if strings.HasPrefix(m[1], "data:") {
					if idx := strings.Index(m[1], ","); idx > 0 {
						items = append(items, map[string]any{"b64_json": m[1][idx+1:]})
					}
				} else {
					items = append(items, map[string]any{"url": m[1]})
				}
			}
			continue
		}
		pm, _ := p.(map[string]any)
		if txt := strField(pm, "text"); txt != "" {
			for _, m := range mdImagePattern.FindAllStringSubmatch(txt, -1) {
				if strings.HasPrefix(m[1], "data:") {
					if idx := strings.Index(m[1], ","); idx > 0 {
						items = append(items, map[string]any{"b64_json": m[1][idx+1:]})
					}
				} else {
					items = append(items, map[string]any{"url": m[1]})
				}
			}
		}
		if iu, ok := pm["image_url"].(map[string]any); ok {
			if u := strField(iu, "url"); u != "" {
				items = append(items, map[string]any{"url": u})
			}
		} else if u := strField(pm, "url"); u != "" {
			items = append(items, map[string]any{"url": u})
		}
		inline, _ := pm["inline_data"].(map[string]any)
		if inline == nil {
			inline, _ = pm["inlineData"].(map[string]any)
		}
		if b64 := strField(inline, "data"); b64 != "" {
			items = append(items, map[string]any{"b64_json": b64})
		}
	}
	return items
}

func extractVideoTask(payload map[string]any) (id, status, videoURL, errMsg string) {
	src := payload
	if nested, ok := payload["data"].(map[string]any); ok {
		src = nested
	}
	id = firstNonEmpty(
		strField(src, "request_id"), strField(src, "requestId"),
		strField(src, "task_id"), strField(src, "taskId"),
		strField(src, "id"), strField(src, "video_id"), strField(src, "videoId"),
	)
	rawSt := strings.ToLower(firstNonEmpty(strField(src, "status"), strField(payload, "status")))
	switch rawSt {
	case "completed", "succeeded", "success", "done", "finished":
		status = "completed"
	case "failed", "fail", "error", "canceled", "cancelled":
		status = "failed"
	case "processing", "running", "generating", "in_progress", "in-progress":
		status = "in_progress"
	case "":
		status = "queued"
	default:
		status = rawSt
	}
	videoObj, _ := src["video"].(map[string]any)
	resObj, _ := src["result"].(map[string]any)
	videoURL = firstNonEmpty(
		strField(src, "url"), strField(src, "video_url"), strField(src, "videoUrl"),
		strField(src, "output_url"), strField(src, "outputUrl"),
		strField(videoObj, "url"), strField(videoObj, "video_url"),
		strField(resObj, "url"), strField(resObj, "video_url"),
	)
	if s, ok := src["error"].(string); ok {
		errMsg = s
	} else if em, ok := src["error"].(map[string]any); ok {
		errMsg = firstNonEmpty(strField(em, "message"), strField(em, "error"), strField(em, "code"))
	}
	return
}

func joinGatewayEndpoint(base, ep string) string {
	ep = strings.TrimSpace(ep)
	if strings.HasPrefix(ep, "http://") || strings.HasPrefix(ep, "https://") {
		return ep
	}
	return strings.TrimRight(base, "/") + "/" + strings.TrimLeft(ep, "/")
}

func publicEndpoint(ep string) string {
	if strings.HasPrefix(ep, "/v1/") || strings.HasPrefix(ep, "/v1beta/") {
		return ep
	}
	return "/v1/" + strings.TrimLeft(ep, "/")
}

func resolveRelativeURL(base, target string) (string, error) {
	bu, err := url.Parse(base)
	if err != nil {
		return "", err
	}
	tu, err := url.Parse(target)
	if err != nil {
		return "", err
	}
	res := bu.ResolveReference(tu)
	return res.String(), nil
}

func sameHTTPOrigin(a, b string) bool {
	ua, errA := url.Parse(a)
	ub, errB := url.Parse(b)
	return errA == nil && errB == nil && strings.EqualFold(ua.Scheme, ub.Scheme) && strings.EqualFold(ua.Host, ub.Host)
}

func isTransientHTTP(status int) bool {
	switch status {
	case 408, 409, 425, 429, 500, 502, 503, 504:
		return true
	default:
		return false
	}
}

func sanitizeErrorText(text, secret string) string {
	if secret != "" {
		text = strings.ReplaceAll(text, secret, "[REDACTED]")
	}
	return redactSecret(text)
}

func compactNonEmpty(items ...string) []string {
	var out []string
	for _, it := range items {
		if it != "" {
			out = append(out, it)
		}
	}
	return out
}

func chooseIf(cond bool, a, b string) string {
	if cond {
		return a
	}
	return b
}
