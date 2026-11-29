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
	"testing"
	"time"
)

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
