package production

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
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
	done      chan struct{}
	sessionID string
}

const (
	maxSSEPerUser = 16
	maxSSEGlobal  = 1024
)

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
	wg                sync.WaitGroup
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

// BeginShutdown stops accepting new queued jobs, closes SSE streams, and cancels in-flight jobs
// so httpServer.Shutdown can drain connections promptly without waiting for keepalives.
func (g *GenerationManager) BeginShutdown() {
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
	g.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

// Close waits (up to 8s) for in-flight workers to flush job state and refunds un-dispatched queued jobs.
func (g *GenerationManager) Close() {
	g.BeginShutdown()

	done := make(chan struct{})
	go func() {
		g.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(8 * time.Second):
		slog.Warn("generation workers timed out waiting to flush during shutdown")
	}

	g.mu.Lock()
	var pending []queuedJobItem
	for _, q := range g.queues {
		if q != nil && len(q.items) > 0 {
			pending = append(pending, q.items...)
			q.items = nil
		}
	}
	g.mu.Unlock()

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
						bStatus := strField(billing, "status")
						if amt > 0 && (bStatus == "reserved" || bStatus == "reserving") {
							if sum, rErr := g.authStore.RefundCredits(item.auth.User.ID, amt, "generation-refund:"+item.jobID, "generation:"+item.jobID, map[string]any{"jobId": item.jobID, "reason": "shutdown_before_dispatch"}); rErr == nil {
								billing["status"] = "refunded"
								billing["balanceAfter"] = sum.Balance
								delete(billing, "refundPending")
							} else {
								slog.Error("shutdown refund failed; marking job refundPending for startup reconciliation", "jobId", item.jobID, "userId", item.auth.User.ID, "error", rErr)
								billing["refundPending"] = true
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
				if err := g.store.WriteJobs(item.auth.UserDir, jobs); err != nil {
					slog.Warn("failed to persist shutdown job cancellation", "userDir", item.auth.UserDir, "error", err)
				}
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
				billing, _ := j["billing"].(map[string]any)
				refundPending := false
				if billing != nil {
					refundPending, _ = billing["refundPending"].(bool)
				}
				if (st == "canceled" || st == "failed" || st == "unknown") && refundPending && billing != nil && g.authStore != nil {
					jid := strField(j, "id")
					uid := strField(billing, "userId")
					amt := int64(intField(billing, "amount", 0))
					bStatus := strField(billing, "status")
					if uid != "" && amt > 0 && (bStatus == "reserved" || bStatus == "reserving") {
						if sum, rErr := g.authStore.RefundCredits(uid, amt, "generation-refund:"+jid, "generation:"+jid, map[string]any{"jobId": jid, "reason": "reconcile_pending_refund"}); rErr == nil {
							billing["status"] = "refunded"
							billing["balanceAfter"] = sum.Balance
							delete(billing, "refundPending")
							j["billing"] = billing
							j["updatedAt"] = nowISO
							changed = true
						}
					} else {
						delete(billing, "refundPending")
						j["billing"] = billing
						changed = true
					}
					continue
				}
				if !isActiveJobStatus(st) {
					continue
				}
				jid := strField(j, "id")
				if billing != nil {
					bStatus := strField(billing, "status")
					if st == "queued" && (bStatus == "reserved" || bStatus == "reserving") && g.authStore != nil {
						uid := strField(billing, "userId")
						amt := int64(intField(billing, "amount", 0))
						if uid != "" && amt > 0 {
							if sum, rErr := g.authStore.RefundCredits(uid, amt, "generation-refund:"+jid, "generation:"+jid, map[string]any{"jobId": jid, "reason": "interrupted_queued_restart"}); rErr == nil {
								billing["status"] = "refunded"
								billing["balanceAfter"] = sum.Balance
								delete(billing, "refundPending")
							} else {
								slog.Error("startup queued refund failed; marking job refundPending for reconciliation", "jobId", jid, "userId", uid, "error", rErr)
								billing["refundPending"] = true
							}
						} else {
							billing["status"] = "unknown"
						}
					} else if bStatus == "reserved" || bStatus == "reserving" {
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
				if err := g.store.WriteJobs(userDir, jobs); err != nil {
					slog.Warn("failed to persist interrupted job recovery", "userDir", userDir, "error", err)
				}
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

	rc := http.NewResponseController(w)
	client := &sseClient{ch: make(chan string, 32), done: make(chan struct{}), sessionID: sessionID}
	g.mu.Lock()
	if g.closed {
		g.mu.Unlock()
		writeJSONError(w, http.StatusServiceUnavailable, "SERVER_SHUTTING_DOWN", "")
		return
	}
	totalSSE := 0
	for _, set := range g.sseClients {
		totalSSE += len(set)
	}
	if totalSSE >= maxSSEGlobal || len(g.sseClients[auth.UserKey]) >= maxSSEPerUser {
		g.mu.Unlock()
		writeJSONError(w, http.StatusTooManyRequests, "STREAM_LIMIT_REACHED", "")
		return
	}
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

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if _, wErr := fmt.Fprintf(w, "event: snapshot\ndata: %s\n\n", snapBytes); wErr != nil {
		return
	}
	flusher.Flush()

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-g.shutdownCh:
			return
		case <-client.done:
			return
		case <-r.Context().Done():
			return
		case msg := <-client.ch:
			_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if _, wErr := io.WriteString(w, msg); wErr != nil {
				return
			}
			flusher.Flush()
		case <-heartbeat.C:
			_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if _, wErr := io.WriteString(w, ": keepalive\n\n"); wErr != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// CancelUserJobs closes active SSE streams and cancels active/queued jobs for a disabled user.
func (g *GenerationManager) CancelUserJobs(userKey string) {
	if g == nil || userKey == "" {
		return
	}
	g.mu.Lock()
	if set := g.sseClients[userKey]; set != nil {
		for c := range set {
			select {
			case <-c.done:
			default:
				close(c.done)
			}
		}
	}
	if q := g.queues[userKey]; q != nil {
		q.items = nil
		if q.running == 0 {
			delete(g.queues, userKey)
		}
	}
	prefix := userKey + ":"
	var cancels []context.CancelFunc
	for rtKey, cancel := range g.activeControllers {
		if strings.HasPrefix(rtKey, prefix) && cancel != nil {
			cancels = append(cancels, cancel)
		}
	}
	g.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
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
	if g.closed {
		g.mu.Unlock()
		return
	}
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
		if g.closed || q == nil || len(q.items) == 0 || (g.cfg.JobConcurrency > 0 && q.running >= g.cfg.JobConcurrency) {
			if q != nil && q.running == 0 && len(q.items) == 0 {
				delete(g.queues, userKey)
			}
			g.mu.Unlock()
			return
		}
		item := q.items[0]
		q.items = q.items[1:]
		q.running++
		ctx, cancel := context.WithTimeout(context.Background(), g.cfg.JobTimeout)
		rtKey := item.auth.UserKey + ":" + item.jobID
		g.activeControllers[rtKey] = cancel
		g.wg.Add(1)
		g.mu.Unlock()

		go func(qi queuedJobItem, taskCtx context.Context, taskCancel context.CancelFunc) {
			defer func() {
				taskCancel()
				g.mu.Lock()
				delete(g.activeControllers, qi.auth.UserKey+":"+qi.jobID)
				if q2 := g.queues[userKey]; q2 != nil {
					if q2.running > 0 {
						q2.running--
					}
					if q2.running == 0 && len(q2.items) == 0 {
						delete(g.queues, userKey)
					}
				}
				g.mu.Unlock()
				g.wg.Done()
				g.drainQueue(userKey)
			}()
			g.runJob(taskCtx, qi.auth, qi.jobID, qi.runtime, qi.resumeTaskID)
		}(item, ctx, cancel)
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
					delete(billing, "refundPending")
				} else {
					slog.Error("cancel refund failed; marking job refundPending for startup reconciliation", "jobId", jobID, "userId", auth.User.ID, "error", rErr)
					billing["refundPending"] = true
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
	if wErr := g.store.WriteJobs(auth.UserDir, jobs); wErr != nil {
		slog.Warn("failed to write generation jobs", "jobId", jobID, "error", wErr)
	}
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
			if wErr := g.store.WriteJobs(auth.UserDir, jobs); wErr != nil {
				slog.Warn("failed to write generation jobs", "jobId", jobID, "error", wErr)
			}
			g.emitStreamEvent(auth.UserKey, "job", j)
			return j
		}
	}
	return nil
}

func (g *GenerationManager) runJob(ctx context.Context, auth AuthContext, jobID string, rt jobRuntime, resumeTaskID string) {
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
						delete(billing, "refundPending")
					} else {
						slog.Error("failed job refund failed; marking job refundPending for startup reconciliation", "jobId", jobID, "userId", auth.User.ID, "error", rErr)
						billing["refundPending"] = true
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
	nextJob := g.finalizeSuccessJob(auth, jobID, billing, map[string]any{
		"status":      "succeeded",
		"stage":       "succeeded",
		"completedAt": nowISO,
		"completed":   len(resultURLs),
		"total":       max(1, len(resultURLs)),
		"resultUrls":  resultURLs,
		"requestIds":  reqIDs,
		"usage":       usage,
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

func (g *GenerationManager) finalizeSuccessJob(auth AuthContext, jobID string, billing map[string]any, patch map[string]any) map[string]any {
	unlock := g.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	jobs, err := g.store.ReadJobs(auth.UserDir)
	if err != nil {
		return nil
	}
	for i, j := range jobs {
		if strField(j, "id") == jobID {
			if !isActiveJobStatus(strField(j, "status")) {
				return nil
			}
			if billing != nil && g.authStore != nil && auth.User != nil {
				if err := g.authStore.SettleGenerationCharge(auth.User.ID, jobID); err != nil {
					slog.Warn("failed to settle platform charge", "jobId", jobID, "error", err)
				}
				billing["status"] = "charged"
				j["billing"] = billing
			}
			for k, v := range patch {
				j[k] = v
			}
			j["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
			jobs[i] = j
			if wErr := g.store.WriteJobs(auth.UserDir, jobs); wErr != nil {
				slog.Warn("failed to write generation jobs", "jobId", jobID, "error", wErr)
			}
			g.emitStreamEvent(auth.UserKey, "job", j)
			return j
		}
	}
	return nil
}
