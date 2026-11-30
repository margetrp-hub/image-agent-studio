package sqliteauth

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"sync"
	"time"
)

type failureEntry struct {
	key        string
	timestamps []int64
	elem       *list.Element
}

// FailureLimiter mirrors createLoginFailureLimiter in scripts/studio-service/standaloneAuth.js.
type FailureLimiter struct {
	mu          sync.Mutex
	maxFailures int
	windowMS    int64
	maxKeys     int
	now         func() int64
	entries     map[string]*failureEntry
	order       *list.List
	lastSweep   int64
}

type FailureCheckResult struct {
	Allowed      bool
	Remaining    int
	RetryAfterMS int64
}

func NewFailureLimiter(maxFailures int, window time.Duration, maxKeys int, now func() int64) *FailureLimiter {
	if maxFailures < 1 {
		maxFailures = 5
	}
	if window <= 0 {
		window = 15 * time.Minute
	}
	if maxKeys < 1 {
		maxKeys = 10_000
	}
	if now == nil {
		now = func() int64 { return time.Now().UnixMilli() }
	}
	return &FailureLimiter{
		maxFailures: maxFailures,
		windowMS:    window.Milliseconds(),
		maxKeys:     maxKeys,
		now:         now,
		entries:     make(map[string]*failureEntry),
		order:       list.New(),
	}
}

func (l *FailureLimiter) hashedKey(value string) (string, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "", newAuthError("INVALID_RATE_LIMIT_KEY", "A login rate-limit key is required.", http.StatusBadRequest)
	}
	sum := sha256.Sum256([]byte(trimmed))
	return hex.EncodeToString(sum[:]), nil
}

func (l *FailureLimiter) removeEntryLocked(entry *failureEntry) {
	if entry == nil {
		return
	}
	if entry.elem != nil {
		l.order.Remove(entry.elem)
		entry.elem = nil
	}
	delete(l.entries, entry.key)
}

func (l *FailureLimiter) activeLocked(key string, currentTime int64) []int64 {
	entry, ok := l.entries[key]
	if !ok {
		return nil
	}
	cutoff := currentTime - l.windowMS
	filtered := entry.timestamps[:0]
	for _, ts := range entry.timestamps {
		if ts > cutoff {
			filtered = append(filtered, ts)
		}
	}
	if len(filtered) > 0 {
		entry.timestamps = filtered
		return filtered
	}
	l.removeEntryLocked(entry)
	return nil
}

func (l *FailureLimiter) sweepExpiredLocked(currentTime int64) {
	if currentTime-l.lastSweep < 60_000 {
		return
	}
	l.lastSweep = currentTime
	for k := range l.entries {
		l.activeLocked(k, currentTime)
	}
}

func (l *FailureLimiter) resultLocked(failures []int64, currentTime int64) FailureCheckResult {
	allowed := len(failures) < l.maxFailures
	remaining := l.maxFailures - len(failures)
	if remaining < 0 {
		remaining = 0
	}
	var retryAfter int64
	if !allowed && len(failures) > 0 {
		retryAfter = failures[0] + l.windowMS - currentTime
		if retryAfter < 1 {
			retryAfter = 1
		}
	}
	return FailureCheckResult{Allowed: allowed, Remaining: remaining, RetryAfterMS: retryAfter}
}

func (l *FailureLimiter) Check(value string) (FailureCheckResult, error) {
	key, err := l.hashedKey(value)
	if err != nil {
		return FailureCheckResult{}, err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	nowTS := l.now()
	return l.resultLocked(l.activeLocked(key, nowTS), nowTS), nil
}

func (l *FailureLimiter) RecordFailure(value string) (FailureCheckResult, error) {
	key, err := l.hashedKey(value)
	if err != nil {
		return FailureCheckResult{}, err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	nowTS := l.now()
	active := l.activeLocked(key, nowTS)
	entry, exists := l.entries[key]
	if !exists {
		l.sweepExpiredLocked(nowTS)
		for len(l.entries) >= l.maxKeys && l.order.Len() > 0 {
			if front := l.order.Front(); front != nil {
				l.removeEntryLocked(front.Value.(*failureEntry))
			}
		}
		entry = &failureEntry{key: key}
		entry.elem = l.order.PushBack(entry)
		l.entries[key] = entry
	} else if entry.elem != nil {
		l.order.MoveToBack(entry.elem)
	}
	entry.timestamps = append(active, nowTS)
	return l.resultLocked(entry.timestamps, nowTS), nil
}

func (l *FailureLimiter) Reset(value string) bool {
	key, err := l.hashedKey(value)
	if err != nil {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	entry, existed := l.entries[key]
	if existed {
		l.removeEntryLocked(entry)
	}
	return existed
}
