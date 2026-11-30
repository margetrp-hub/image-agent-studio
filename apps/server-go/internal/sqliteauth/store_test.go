package sqliteauth

import (
	"context"
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestStoreWALReadPoolAndConcurrentReads(t *testing.T) {
	store, err := Open(StoreOptions{
		DatabasePath:          filepath.Join(t.TempDir(), "wal-pool.sqlite"),
		PasswordIterations:    100_000,
		MinimumPasswordLength: 8,
		BillingDefaults:       BillingSettings{CreditsEnabled: true},
	})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	if store.readDB == nil || store.readDB == store.db {
		t.Fatalf("expected file-backed sqliteauth store to maintain dedicated readDB pool")
	}
	if store.readDB.Stats().MaxOpenConnections < 4 {
		t.Fatalf("expected readDB MaxOpenConnections >= 4 for WAL concurrency, got %d", store.readDB.Stats().MaxOpenConnections)
	}

	user, err := store.CreateUser("pool@example.com", "poolreader", "strong-pool-pass-123", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	sess, err := store.Login("poolreader", "strong-pool-pass-123", "ip:pool")
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}

	const readers = 32
	errs := make(chan error, readers)
	for i := 0; i < readers; i++ {
		go func() {
			verified, vErr := store.VerifySession(sess.Token)
			if vErr != nil {
				errs <- vErr
				return
			}
			if verified.User.ID != user.ID {
				errs <- fmt.Errorf("unexpected user id %q", verified.User.ID)
				return
			}
			if _, sErr := store.GetCreditSummary(user.ID); sErr != nil {
				errs <- sErr
				return
			}
			if _, txErr := store.ListCreditTransactions(user.ID, 10); txErr != nil {
				errs <- txErr
				return
			}
			errs <- nil
		}()
	}
	for i := 0; i < readers; i++ {
		if err := <-errs; err != nil {
			t.Fatalf("concurrent WAL read pool query failed: %v", err)
		}
	}
}

func TestStoreAuthBillingAndEncryptedProviders(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "auth.sqlite")
	masterKey := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

	nowMS := time.Now().UnixMilli()
	store, err := Open(StoreOptions{
		DatabasePath:          dbPath,
		MasterKey:             masterKey,
		AllowPrivateURLs:      true,
		PasswordIterations:    100_000,
		MinimumPasswordLength: 8,
		BillingDefaults:       BillingSettings{CreditsEnabled: true},
		Now:                   func() int64 { return nowMS },
	})
	if err != nil {
		t.Fatalf("open store failed: %v", err)
	}
	defer store.Close()

	// Create admin and regular user via registration
	admin, err := store.CreateUser("admin@example.com", "admin", "StrongAdminPass123", "admin")
	if err != nil {
		t.Fatalf("create admin failed: %v", err)
	}
	if admin.Role != "admin" {
		t.Fatalf("expected admin role, got %q", admin.Role)
	}

	user, err := store.Register("creator@example.com", "creator", "StrongCreatorPass123")
	if err != nil {
		t.Fatalf("register failed: %v", err)
	}
	if user.Credits == nil || user.Credits.Balance != 200 {
		t.Fatalf("expected 200 registration bonus credits, got %+v", user.Credits)
	}

	// Verify login + session + logout
	loginRes, err := store.Login("creator", "StrongCreatorPass123", "ip:creator")
	if err != nil {
		t.Fatalf("login failed: %v", err)
	}
	verified, err := store.VerifySession(loginRes.Token)
	if err != nil || verified.User.ID != user.ID {
		t.Fatalf("verify session failed: %+v, err=%v", verified, err)
	}

	// Test credit code creation + redemption + job reserve/refund
	code, err := store.CreateCreditCode(500, "", "", "test recharge", admin.ID)
	if err != nil {
		t.Fatalf("create credit code failed: %v", err)
	}
	redeemed, err := store.RedeemCreditCode(user.ID, code.Code)
	if err != nil {
		t.Fatalf("redeem credit code failed: %v", err)
	}
	if redeemed["balance"] != int64(700) {
		t.Fatalf("expected 700 balance after redeem, got %v", redeemed["balance"])
	}

	resv, err := store.ReserveCredits(user.ID, 50, "generation:job-1", map[string]any{"source": "platform", "unit": 50, "quantity": 1}, false)
	if err != nil || resv.Balance != 650 {
		t.Fatalf("reserve credits failed: %+v, err=%v", resv, err)
	}
	refunded, err := store.RefundCredits(user.ID, 50, "generation-refund:job-1", "generation:job-1", map[string]any{"reason": "failed"})
	if err != nil || refunded.Balance != 700 {
		t.Fatalf("refund credits failed: %+v, err=%v", refunded, err)
	}

	// Test personal provider encryption/decryption roundtrip + HTTP test endpoint
	mockUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/models" && r.Header.Get("Authorization") == "Bearer test-provider-token-999" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{{"id": "gpt-image-2"}, {"id": "sora-2"}},
			})
			return
		}
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer mockUpstream.Close()

	conn, err := store.BindProviderConnection(context.Background(), BindProviderConnectionInput{
		UserID:       user.ID,
		ProviderType: "sub2api-compatible",
		BaseURL:      mockUpstream.URL,
		APIKey:       "test-provider-token-999",
	})
	if err != nil {
		t.Fatalf("bind provider connection failed: %v", err)
	}
	rt, err := store.GetProviderConnectionRuntime(user.ID, conn.ID)
	if err != nil || rt.APIKey != "test-provider-token-999" {
		t.Fatalf("runtime decrypt failed: %+v, err=%v", rt, err)
	}
	tested, err := store.TestProviderConnection(context.Background(), user.ID, conn.ID)
	if err != nil || tested.LastCheckedAt == nil {
		t.Fatalf("test provider connection failed: %+v, err=%v", tested, err)
	}

	// Test platform provider create, sync, enable, and catalog
	plat, err := store.SavePlatformProvider(map[string]any{
		"name":       "Mock Upstream",
		"providerId": "openai-compatible",
		"baseUrl":    mockUpstream.URL,
		"apiKey":     "test-provider-token-999",
		"enabled":    false,
	}, "")
	if err != nil {
		t.Fatalf("save draft platform provider failed: %v", err)
	}
	synced, err := store.SyncPlatformProvider(context.Background(), plat.ID)
	if err != nil || len(synced.Models) != 2 {
		t.Fatalf("sync platform provider failed: %+v, err=%v", synced, err)
	}
	imgPrice := int64(25)
	_, err = store.SavePlatformProvider(map[string]any{
		"enabled": true,
		"models": []any{
			map[string]any{
				"id":      "gpt-image-2",
				"name":    "GPT Image 2",
				"enabled": true,
				"prices":  map[string]any{"image": imgPrice, "edit": nil, "video": nil},
			},
		},
	}, plat.ID)
	if err != nil {
		t.Fatalf("enable platform provider failed: %v", err)
	}
	cat, err := store.PlatformCatalog(true)
	if err != nil || len(cat.Providers) != 1 || len(cat.Providers[0].Models) != 1 {
		t.Fatalf("expected 1 usable catalog model, got %+v, err=%v", cat, err)
	}

	// Verify legacy Node-compatible PBKDF2 hash directly stored in SQLite
	salt := []byte("0123456789abcdef")
	hash, _ := pbkdf2.Key(sha256.New, "LegacyPass888", salt, 100_000, 32)
	_, err = store.db.Exec(`
		INSERT INTO users (id, email, username, password_algorithm, password_hash, password_salt, password_iterations, role, active, created_at, updated_at)
		VALUES (?, 'legacy@example.com', 'legacy', 'pbkdf2-sha256', ?, ?, 100000, 'user', 1, ?, ?)
	`, newUUID(), hash, salt, nowMS, nowMS)
	if err != nil {
		t.Fatalf("insert legacy row failed: %v", err)
	}
	if _, err := store.Login("legacy", "LegacyPass888", "ip:legacy"); err != nil {
		t.Fatalf("legacy PBKDF2 row login failed: %v", err)
	}
}

func TestFailureLimiterDoesNotLeakOrderAndPingWorks(t *testing.T) {
	nowMS := int64(1_000_000)
	lim := NewFailureLimiter(3, time.Minute, 10, func() int64 { return nowMS })
	for i := 0; i < 100; i++ {
		key := fmt.Sprintf("ip-%d", i)
		if _, err := lim.RecordFailure(key); err != nil {
			t.Fatalf("RecordFailure failed: %v", err)
		}
		if !lim.Reset(key) {
			t.Fatalf("expected Reset true for %s", key)
		}
	}
	if lim.order.Len() != 0 || len(lim.entries) != 0 {
		t.Fatalf("expected zero entries/order after resets, got order=%d entries=%d", lim.order.Len(), len(lim.entries))
	}

	dir := t.TempDir()
	s, err := Open(StoreOptions{DatabasePath: filepath.Join(dir, "ping.sqlite"), PasswordIterations: 100_000})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	if err := s.Ping(context.Background()); err != nil {
		t.Fatalf("Ping on healthy db failed: %v", err)
	}
	_ = s.Close()
	if err := s.Ping(context.Background()); err == nil {
		t.Fatalf("expected Ping on closed db to fail")
	}
}

func TestConcurrentCreditReservationAndIdempotentRefund(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(StoreOptions{
		DatabasePath:       filepath.Join(dir, "concurrent_credits.sqlite"),
		PasswordIterations: 100_000,
		BillingDefaults:    BillingSettings{CreditsEnabled: true, RegistrationBonusCredits: 100},
	})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer s.Close()

	user, err := s.Register("ledger@example.com", "ledger", "StrongLedgerPass123")
	if err != nil {
		t.Fatalf("Register failed: %v", err)
	}
	if user.Credits == nil || user.Credits.Balance != 100 {
		t.Fatalf("expected 100 initial credits, got %+v", user.Credits)
	}

	const totalWorkers = 24
	const costPerJob = int64(10)
	const unitCost = int64(5)
	var mu sync.Mutex
	var succeeded []string
	var wg sync.WaitGroup
	for i := 0; i < totalWorkers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			jobID := fmt.Sprintf("job-conc-%02d", idx)
			meta := map[string]any{"source": "platform", "unit": unitCost}
			_, rErr := s.ReserveCredits(user.ID, costPerJob, "generation:"+jobID, meta, false)
			if rErr == nil {
				mu.Lock()
				succeeded = append(succeeded, jobID)
				mu.Unlock()
			}
		}(i)
	}
	wg.Wait()

	if len(succeeded) != 10 {
		t.Fatalf("expected exactly 10 successful reservations on 100 balance, got %d", len(succeeded))
	}
	afterReserve, err := s.GetCreditSummary(user.ID)
	if err != nil || afterReserve.Balance != 0 {
		t.Fatalf("expected 0 balance after 10x10 reserve, got %+v err=%v", afterReserve, err)
	}

	// Settle first 5 jobs, and concurrently trigger partial output + duplicate idempotent refunds on the last 5 jobs.
	var settleWG sync.WaitGroup
	for i, jobID := range succeeded {
		settleWG.Add(1)
		go func(idx int, id string) {
			defer settleWG.Done()
			if idx < 5 {
				if err := s.RecordGenerationOutput(user.ID, id, "0.png"); err != nil {
					t.Errorf("RecordGenerationOutput(%s) error: %v", id, err)
				}
				if err := s.SettleGenerationCharge(user.ID, id); err != nil {
					t.Errorf("SettleGenerationCharge(%s) error: %v", id, err)
				}
				return
			}
			// Only 1 unit delivered (5 credits), so 5 credits should be refunded once even under duplicate refund calls.
			if err := s.RecordGenerationOutput(user.ID, id, "0.png"); err != nil {
				t.Errorf("RecordGenerationOutput(%s) error: %v", id, err)
			}
			var refundWG sync.WaitGroup
			for r := 0; r < 2; r++ {
				refundWG.Add(1)
				go func() {
					defer refundWG.Done()
					if _, rErr := s.RefundCredits(user.ID, costPerJob, "generation_refund:"+id, "generation:"+id, nil); rErr != nil {
						t.Errorf("RefundCredits(%s) error: %v", id, rErr)
					}
				}()
			}
			refundWG.Wait()
		}(i, jobID)
	}
	settleWG.Wait()

	finalSummary, err := s.GetCreditSummary(user.ID)
	if err != nil {
		t.Fatalf("GetCreditSummary failed: %v", err)
	}
	// 5 settled * 10 = 50 spent; 5 partial (1 output * 5 unit) = 25 spent, 25 refunded => balance = 25.
	if finalSummary.Balance != 25 || finalSummary.Balance < 0 {
		t.Fatalf("expected final conserved balance 25, got %+v", finalSummary)
	}
}

func TestFailureLimiterEvictsLeastRecentlyActiveKey(t *testing.T) {
	nowMS := int64(1_000_000)
	limiter := NewFailureLimiter(3, 15*time.Minute, 2, func() int64 { return nowMS })
	if _, err := limiter.RecordFailure("attacker"); err != nil {
		t.Fatalf("RecordFailure(attacker #1) failed: %v", err)
	}
	nowMS += 10
	if _, err := limiter.RecordFailure("noise-1"); err != nil {
		t.Fatalf("RecordFailure(noise-1) failed: %v", err)
	}
	nowMS += 10
	// Refresh attacker so noise-1 becomes LRU
	if _, err := limiter.RecordFailure("attacker"); err != nil {
		t.Fatalf("RecordFailure(attacker #2) failed: %v", err)
	}
	nowMS += 10
	// Adding noise-2 must evict noise-1, keeping attacker tracked
	if _, err := limiter.RecordFailure("noise-2"); err != nil {
		t.Fatalf("RecordFailure(noise-2) failed: %v", err)
	}
	res, err := limiter.RecordFailure("attacker")
	if err != nil {
		t.Fatalf("RecordFailure(attacker #3) failed: %v", err)
	}
	if res.Allowed {
		t.Fatalf("expected attacker to remain locked at 3 failures instead of being evicted by LRU, got %+v", res)
	}
}

func TestVerifySessionAndCreditReadsStayReadOnlyConcurrent(t *testing.T) {
	store, err := Open(StoreOptions{
		DatabasePath:          filepath.Join(t.TempDir(), "auth.sqlite"),
		PasswordIterations:    100_000,
		MinimumPasswordLength: 8,
		BillingDefaults:       BillingSettings{CreditsEnabled: true},
	})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	created, err := store.CreateUser("reader@example.com", "reader", "strong-reader-pass-123", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	sess, err := store.Login("reader", "strong-reader-pass-123", "ip:reader")
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}

	const readers = 16
	errs := make(chan error, readers)
	for i := 0; i < readers; i++ {
		go func() {
			verified, vErr := store.VerifySession(sess.Token)
			if vErr != nil {
				errs <- vErr
				return
			}
			if verified.User.ID != created.ID || verified.User.Credits == nil {
				errs <- fmt.Errorf("unexpected verified session user %+v", verified.User)
				return
			}
			txs, txErr := store.ListCreditTransactions(created.ID, 10)
			if txErr != nil || len(txs) != 0 {
				errs <- fmt.Errorf("unexpected ListCreditTransactions len=%d err=%v", len(txs), txErr)
				return
			}
			errs <- nil
		}()
	}
	for i := 0; i < readers; i++ {
		if err := <-errs; err != nil {
			t.Fatalf("concurrent read verification failed: %v", err)
		}
	}
}

func TestStoreWALReadPoolAndNonBlockingReadsUnderWriteLock(t *testing.T) {
	store, err := Open(StoreOptions{
		DatabasePath:          filepath.Join(t.TempDir(), "wal-concurrent.sqlite"),
		PasswordIterations:    100_000,
		MinimumPasswordLength: 8,
		BillingDefaults:       BillingSettings{CreditsEnabled: true},
	})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	if store.readDB == store.db {
		t.Fatalf("expected dedicated readDB pool for file-backed WAL database")
	}

	user, err := store.CreateUser("wal-nonblock@example.com", "walnonblock", "strong-reader-pass-123", "user")
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	sess, err := store.Login("walnonblock", "strong-reader-pass-123", "ip:wal-nonblock")
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}

	// Simulate an in-flight writer holding writeMu; concurrent readDB reads must not block on writeMu.
	store.writeMu.Lock()
	done := make(chan error, 16)
	for i := 0; i < 16; i++ {
		go func() {
			verified, vErr := store.VerifySession(sess.Token)
			if vErr != nil {
				done <- vErr
				return
			}
			if verified.User.ID != user.ID {
				done <- fmt.Errorf("unexpected user id %q", verified.User.ID)
				return
			}
			if _, cErr := store.GetCreditSummary(user.ID); cErr != nil {
				done <- cErr
				return
			}
			done <- nil
		}()
	}

	timeout := time.After(3 * time.Second)
	for i := 0; i < 16; i++ {
		select {
		case rErr := <-done:
			if rErr != nil {
				store.writeMu.Unlock()
				t.Fatalf("non-blocking read failed under write lock: %v", rErr)
			}
		case <-timeout:
			store.writeMu.Unlock()
			t.Fatalf("timed out waiting for non-blocking readDB query while writeMu held")
		}
	}
	store.writeMu.Unlock()
}

func TestResolveNewAPICredentialsStripsSetCookieAttributes(t *testing.T) {
	var gotCookieHeader string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/user/login":
			w.Header().Add("Set-Cookie", "session=sess-tok-123; Path=/; HttpOnly; SameSite=Lax")
			w.Header().Add("Set-Cookie", "csrf=csrf-456; Path=/; Secure")
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"id": 7, "username": "newapi-user"}})
		case "/api/token":
			gotCookieHeader = r.Header.Get("Cookie")
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []map[string]any{{"id": 99}}})
		case "/api/token/99/key":
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"key": "sk-newapi-stripped"}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	store, err := Open(StoreOptions{
		DatabasePath:          filepath.Join(t.TempDir(), "cookie-strip.sqlite"),
		MasterKey:             "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		AllowPrivateURLs:      true,
		PasswordIterations:    100_000,
		MinimumPasswordLength: 8,
	})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	key, extUID, extName, err := store.resolveNewAPICredentials(context.Background(), srv.URL+"/api", "newapi-user", "secret")
	if err != nil {
		t.Fatalf("resolveNewAPICredentials failed: %v", err)
	}
	if key != "sk-newapi-stripped" || extUID != "7" || extName != "newapi-user" {
		t.Fatalf("unexpected resolved credentials: key=%q uid=%q name=%q", key, extUID, extName)
	}
	if gotCookieHeader != "session=sess-tok-123; csrf=csrf-456" {
		t.Fatalf("expected stripped Cookie header, got %q", gotCookieHeader)
	}
}

func TestResolveNewAPICredentialsJSONFallbackCookiePreservesPairsAndStripsAttributes(t *testing.T) {
	var gotCookieHeader string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/user/login":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"data": map[string]any{
					"id":       8,
					"username": "fallback-cookie-user",
					"cookie":   "session=s1; Path=/; HttpOnly, csrf=c2; Max-Age=3600; Secure",
				},
			})
		case "/api/token":
			gotCookieHeader = r.Header.Get("Cookie")
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []map[string]any{{"id": 100}}})
		case "/api/token/100/key":
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"key": "sk-newapi-json"}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	store, err := Open(StoreOptions{
		DatabasePath:          filepath.Join(t.TempDir(), "cookie-json-fallback.sqlite"),
		MasterKey:             "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		AllowPrivateURLs:      true,
		PasswordIterations:    100_000,
		MinimumPasswordLength: 8,
	})
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	key, extUID, _, err := store.resolveNewAPICredentials(context.Background(), srv.URL+"/api", "fallback-cookie-user", "secret")
	if err != nil {
		t.Fatalf("resolveNewAPICredentials failed: %v", err)
	}
	if key != "sk-newapi-json" || extUID != "8" {
		t.Fatalf("unexpected resolved credentials: key=%q uid=%q", key, extUID)
	}
	if gotCookieHeader != "session=s1; csrf=c2" {
		t.Fatalf("expected fallback Cookie header to keep both pairs cleanly, got %q", gotCookieHeader)
	}
	if got := strings.Join(parseFallbackCookiePairs("session=a; csrf=b; Path=/; Secure"), "; "); got != "session=a; csrf=b" {
		t.Fatalf("expected semicolon-separated fallback pairs preserved, got %q", got)
	}
}
