package sqliteauth

import (
	"container/list"
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	_ "modernc.org/sqlite"
)

const (
	PasswordAlgorithm         = "pbkdf2-sha256"
	PasswordKeyBytes          = 32
	PasswordSaltBytes         = 16
	DefaultPasswordIterations = 600_000
	DefaultSessionTTL         = 7 * 24 * time.Hour
	DefaultResetTTL           = 30 * time.Minute
)

var emailPattern = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)

// AuthError represents a structured standalone auth, billing, or provider error.
type AuthError struct {
	Code         string
	Message      string
	Status       int
	RetryAfterMS int64
	Details      map[string]any
}

func (e *AuthError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return e.Code
}

func newAuthError(code, message string, status int) *AuthError {
	if status <= 0 {
		status = http.StatusBadRequest
	}
	return &AuthError{Code: code, Message: message, Status: status}
}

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

// StoreOptions configures Standalone SQLite authentication, billing, and encrypted provider storage.
type StoreOptions struct {
	DatabasePath           string
	SessionTTL             time.Duration
	PasswordIterations     int
	MinimumPasswordLength  int
	LoginMaxFailures       int
	LoginFailureWindow     time.Duration
	MasterKey              string
	AllowPrivateURLs       bool
	BillingDefaults        BillingSettings
	HTTPClient             *http.Client
	Now                    func() int64
}

type PublicUser struct {
	ID         string         `json:"id"`
	Email      string         `json:"email"`
	Username   string         `json:"username"`
	Role       string         `json:"role"`
	Active     bool           `json:"active"`
	CreatedAt  string         `json:"createdAt"`
	UpdatedAt  string         `json:"updatedAt"`
	DisabledAt *string        `json:"disabledAt"`
	Credits    *CreditSummary `json:"credits,omitempty"`
}

type SessionInfo struct {
	ID        string `json:"id"`
	UserID    string `json:"userId"`
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt"`
}

type LoginResult struct {
	Token     string     `json:"token"`
	TokenType string     `json:"tokenType"`
	ExpiresAt string     `json:"expiresAt"`
	User      PublicUser `json:"user"`
}

type VerifySessionResult struct {
	User    PublicUser  `json:"user"`
	Session SessionInfo `json:"session"`
}

type Store struct {
	db                    *sql.DB
	dbPath                string
	sessionTTLMS          int64
	passwordIterations    int
	minimumPasswordLength int
	masterKey             []byte
	allowPrivateURLs      bool
	httpClient            *http.Client
	now                   func() int64
	billingDefaults       BillingSettings
	loginLimiter          *FailureLimiter
	dummyPasswordHash     []byte
	dummyPasswordSalt     []byte
	mu                    sync.Mutex
}

func Open(opts StoreOptions) (*Store, error) {
	dbPath := strings.TrimSpace(opts.DatabasePath)
	if dbPath == "" {
		return nil, errors.New("databasePath is required")
	}
	if dbPath != ":memory:" {
		abs, err := filepath.Abs(dbPath)
		if err != nil {
			return nil, err
		}
		dbPath = abs
		dir := filepath.Dir(dbPath)
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, err
		}
		chmodBestEffort(dir, 0o700)
	}

	sessionTTL := opts.SessionTTL
	if sessionTTL <= 0 {
		sessionTTL = DefaultSessionTTL
	}
	iterations := opts.PasswordIterations
	if iterations < 100_000 {
		iterations = DefaultPasswordIterations
	}
	minPass := opts.MinimumPasswordLength
	if minPass < 1 {
		minPass = 8
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = func() int64 { return time.Now().UnixMilli() }
	}
	httpClient := opts.HTTPClient
	if httpClient == nil {
		httpClient = netguard.NewSafeHTTPClient(opts.AllowPrivateURLs, 30*time.Second)
	}

	dsn := dbPath
	if dbPath != ":memory:" {
		slashPath := filepath.ToSlash(dbPath)
		if !strings.HasPrefix(slashPath, "/") {
			slashPath = "/" + slashPath
		}
		dsn = (&url.URL{
			Scheme:   "file",
			Path:     slashPath,
			RawQuery: "_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)",
		}).String()
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(0)

	dummySalt := randomBytes(PasswordSaltBytes)
	dummyHash, err := pbkdf2.Key(sha256.New, string(randomBytes(32)), dummySalt, iterations, PasswordKeyBytes)
	if err != nil {
		_ = db.Close()
		return nil, err
	}

	var masterKey []byte
	if strings.TrimSpace(opts.MasterKey) != "" {
		parsed, ok := ParseMasterKey(opts.MasterKey)
		if !ok {
			_ = db.Close()
			return nil, fmt.Errorf("invalid STUDIO_MASTER_KEY format (expect 64-char hex or 32-byte base64)")
		}
		masterKey = parsed
	}
	billingDefaults := normalizeBillingSettings(mergeBillingDefaults(opts.BillingDefaults))

	store := &Store{
		db:                    db,
		dbPath:                dbPath,
		sessionTTLMS:          sessionTTL.Milliseconds(),
		passwordIterations:    iterations,
		minimumPasswordLength: minPass,
		masterKey:             masterKey,
		allowPrivateURLs:      opts.AllowPrivateURLs,
		httpClient:            httpClient,
		now:                   nowFn,
		billingDefaults:       billingDefaults,
		loginLimiter:          NewFailureLimiter(opts.LoginMaxFailures, opts.LoginFailureWindow, 10_000, nowFn),
		dummyPasswordHash:     dummyHash,
		dummyPasswordSalt:     dummySalt,
	}

	if err := store.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	store.SecureDatabaseFiles()
	return store, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) Ping(ctx context.Context) error {
	if s == nil || s.db == nil {
		return errors.New("auth database not initialized")
	}
	if ctx == nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(context.Background(), time.Second)
		defer cancel()
	}
	var one int
	return s.db.QueryRowContext(ctx, `SELECT 1`).Scan(&one)
}

func (s *Store) MasterKeyConfigured() bool {
	return len(s.masterKey) == 32
}

func (s *Store) initSchema() error {
	schema := `
	PRAGMA foreign_keys = ON;
	PRAGMA journal_mode = WAL;
	PRAGMA busy_timeout = 5000;

	CREATE TABLE IF NOT EXISTS users (
		id TEXT PRIMARY KEY,
		email TEXT NOT NULL COLLATE NOCASE UNIQUE,
		username TEXT NOT NULL COLLATE NOCASE UNIQUE,
		password_algorithm TEXT NOT NULL,
		password_hash BLOB NOT NULL,
		password_salt BLOB NOT NULL,
		password_iterations INTEGER NOT NULL,
		role TEXT NOT NULL,
		active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		disabled_at INTEGER
	);

	CREATE TABLE IF NOT EXISTS sessions (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		token_hash TEXT NOT NULL UNIQUE,
		created_at INTEGER NOT NULL,
		expires_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
	CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions(expires_at);

	CREATE TABLE IF NOT EXISTS password_reset_tokens (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		token_hash TEXT NOT NULL UNIQUE,
		created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
		created_at INTEGER NOT NULL,
		expires_at INTEGER NOT NULL,
		used_at INTEGER
	);
	CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_idx ON password_reset_tokens(user_id);
	CREATE INDEX IF NOT EXISTS password_reset_tokens_expiry_idx ON password_reset_tokens(expires_at, used_at);

	CREATE TABLE IF NOT EXISTS legacy_identity_map (
		source TEXT NOT NULL,
		legacy_identity TEXT NOT NULL,
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		created_at INTEGER NOT NULL,
		PRIMARY KEY (source, legacy_identity)
	);
	CREATE INDEX IF NOT EXISTS legacy_identity_user_id_idx ON legacy_identity_map(user_id);

	CREATE TABLE IF NOT EXISTS provider_links (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		provider TEXT NOT NULL COLLATE NOCASE,
		provider_user_id TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		UNIQUE (provider, provider_user_id)
	);
	CREATE INDEX IF NOT EXISTS provider_links_user_id_idx ON provider_links(user_id);

	CREATE TABLE IF NOT EXISTS studio_settings (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL,
		updated_at INTEGER NOT NULL,
		updated_by TEXT
	);

	CREATE TABLE IF NOT EXISTS credit_accounts (
		user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
		balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
		lifetime_earned INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_earned >= 0),
		lifetime_spent INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_spent >= 0),
		updated_at INTEGER NOT NULL
	);

	CREATE TABLE IF NOT EXISTS credit_transactions (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		delta INTEGER NOT NULL,
		balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
		kind TEXT NOT NULL,
		reference_id TEXT UNIQUE,
		metadata_json TEXT NOT NULL DEFAULT '{}',
		created_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS credit_transactions_user_idx ON credit_transactions(user_id, created_at DESC);

	CREATE TABLE IF NOT EXISTS credit_codes (
		id TEXT PRIMARY KEY,
		code_hash TEXT NOT NULL UNIQUE,
		code_mask TEXT NOT NULL,
		amount INTEGER NOT NULL CHECK (amount > 0),
		note TEXT NOT NULL DEFAULT '',
		active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
		expires_at INTEGER,
		redeemed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
		redeemed_at INTEGER,
		created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
		created_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS credit_codes_status_idx ON credit_codes(active, redeemed_at, expires_at);

	CREATE TABLE IF NOT EXISTS studio_provider_connections (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		provider_type TEXT NOT NULL,
		base_url TEXT NOT NULL,
		external_user_id TEXT NOT NULL DEFAULT '',
		external_username TEXT NOT NULL DEFAULT '',
		secret_ciphertext TEXT NOT NULL,
		secret_iv TEXT NOT NULL,
		secret_tag TEXT NOT NULL,
		active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
		last_checked_at INTEGER,
		last_error TEXT NOT NULL DEFAULT '',
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS studio_provider_connections_user_idx ON studio_provider_connections(user_id, created_at DESC);

	CREATE TABLE IF NOT EXISTS studio_platform_providers (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		provider_id TEXT NOT NULL,
		base_url TEXT NOT NULL,
		enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
		secret_ciphertext TEXT NOT NULL DEFAULT '',
		secret_iv TEXT NOT NULL DEFAULT '',
		secret_tag TEXT NOT NULL DEFAULT '',
		models_json TEXT NOT NULL DEFAULT '[]',
		last_synced_at INTEGER,
		revision INTEGER NOT NULL DEFAULT 1,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	);
	PRAGMA user_version = 2;
	`
	if _, err := s.db.Exec(schema); err != nil {
		return err
	}
	nowTS := s.now()
	for k, v := range billingDefaultsMap(s.billingDefaults) {
		if _, err := s.db.Exec(
			`INSERT INTO studio_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, NULL) ON CONFLICT(key) DO NOTHING`,
			k, v, nowTS,
		); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) SecureDatabaseFiles() {
	if s.dbPath == ":memory:" || runtime.GOOS == "windows" {
		return
	}
	for _, p := range []string{s.dbPath, s.dbPath + "-wal", s.dbPath + "-shm"} {
		if _, err := os.Stat(p); err == nil {
			chmodBestEffort(p, 0o600)
		}
	}
}

func (s *Store) Register(email, username, password string) (PublicUser, error) {
	return s.createUserInternal(email, username, password, "user", true)
}

func (s *Store) CreateUser(email, username, password, role string) (PublicUser, error) {
	return s.createUserInternal(email, username, password, role, false)
}

func (s *Store) createUserInternal(email, username, password, role string, grantBonus bool) (PublicUser, error) {
	if s == nil || s.db == nil {
		return PublicUser{}, errors.New("auth database not initialized")
	}
	normEmail, err := normalizeEmail(email)
	if err != nil {
		return PublicUser{}, err
	}
	normUser, err := normalizeUsername(username)
	if err != nil {
		return PublicUser{}, err
	}
	normRole, err := normalizeRole(role)
	if err != nil {
		return PublicUser{}, err
	}
	normPass, err := s.validateNewPassword(password)
	if err != nil {
		return PublicUser{}, err
	}

	salt := randomBytes(PasswordSaltBytes)
	hash, err := pbkdf2.Key(sha256.New, normPass, salt, s.passwordIterations, PasswordKeyBytes)
	if err != nil {
		return PublicUser{}, err
	}
	userID := newUUID()
	nowTS := s.now()

	s.mu.Lock()
	defer s.mu.Unlock()

	var bonusAmount int64
	if grantBonus {
		settings := s.getBillingSettingsLocked()
		if settings.CreditsEnabled && settings.RegistrationBonusCredits > 0 {
			bonusAmount = settings.RegistrationBonusCredits
		}
	}

	tx, err := s.db.Begin()
	if err != nil {
		return PublicUser{}, err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.Exec(`
		INSERT INTO users (
			id, email, username, password_algorithm, password_hash, password_salt,
			password_iterations, role, active, created_at, updated_at, disabled_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)
	`, userID, normEmail, normUser, PasswordAlgorithm, hash, salt, s.passwordIterations, normRole, nowTS, nowTS)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed") {
			return PublicUser{}, newAuthError("USER_EXISTS", "A user with that email or username already exists.", http.StatusConflict)
		}
		return PublicUser{}, err
	}
	if _, err := tx.Exec(
		`INSERT INTO credit_accounts (user_id, balance, lifetime_earned, lifetime_spent, updated_at) VALUES (?, 0, 0, 0, ?) ON CONFLICT(user_id) DO NOTHING`,
		userID, nowTS,
	); err != nil {
		return PublicUser{}, err
	}
	if bonusAmount > 0 {
		if _, err := s.applyDeltaTxLocked(tx, userID, bonusAmount, "registration_bonus", "registration:"+userID, map[string]any{
			"amount": bonusAmount,
			"source": "registration",
		}, nowTS); err != nil {
			return PublicUser{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return PublicUser{}, err
	}
	user, err := s.getUserByIDLocked(userID)
	if err != nil {
		return PublicUser{}, err
	}
	if grantBonus {
		summary, err := s.getCreditSummaryLocked(userID)
		if err != nil {
			return PublicUser{}, err
		}
		user.Credits = &summary
	}
	return user, nil
}

func (s *Store) EnsureExternalUser(provider, providerUserID string) (PublicUser, error) {
	normProvider, err := normalizeProvider(provider, "provider")
	if err != nil {
		return PublicUser{}, err
	}
	externalID, err := normalizeOpaqueID(providerUserID, "providerUserId")
	if err != nil {
		return PublicUser{}, err
	}
	if existing, err := s.ResolveProviderLink(normProvider, externalID); err != nil {
		return PublicUser{}, err
	} else if existing != nil {
		return s.GetUserWithBilling(existing.ID)
	}

	sum := sha256.Sum256([]byte(normProvider + ":" + externalID))
	idHash := hex.EncodeToString(sum[:])[:32]
	syntheticEmail := fmt.Sprintf("%s-%s@embedded.invalid", normProvider, idHash)
	syntheticUsername := fmt.Sprintf("%s-%s", normProvider, idHash)

	var user PublicUser
	created := false
	user, err = s.CreateUser(syntheticEmail, syntheticUsername, base64.RawURLEncoding.EncodeToString(randomBytes(32)), "user")
	if err != nil {
		var ae *AuthError
		if !errors.As(err, &ae) || ae.Code != "USER_EXISTS" {
			return PublicUser{}, err
		}
		row, findErr := s.findCredentialRow(syntheticEmail)
		if findErr != nil || row == nil {
			return PublicUser{}, err
		}
		user = row.toPublic()
	} else {
		created = true
	}

	if _, linkErr := s.LinkProvider(user.ID, normProvider, externalID); linkErr != nil {
		var ae *AuthError
		if !errors.As(linkErr, &ae) || ae.Code != "PROVIDER_IDENTITY_ALREADY_LINKED" {
			return PublicUser{}, linkErr
		}
		linked, resErr := s.ResolveProviderLink(normProvider, externalID)
		if resErr != nil || linked == nil {
			return PublicUser{}, linkErr
		}
		user = *linked
		created = false
	}
	if created {
		if _, err := s.GrantRegistrationBonus(user.ID); err != nil {
			return PublicUser{}, err
		}
	}
	return s.GetUserWithBilling(user.ID)
}

func (s *Store) Login(identifier, password, rateLimitKey string) (LoginResult, error) {
	loginID, err := normalizeLoginIdentifier(identifier)
	if err != nil {
		return LoginResult{}, err
	}
	limiterKey := rateLimitKey
	if strings.TrimSpace(limiterKey) == "" {
		limiterKey = loginID
	}
	limit, err := s.loginLimiter.Check(limiterKey)
	if err != nil {
		return LoginResult{}, err
	}
	if !limit.Allowed {
		ae := newAuthError("LOGIN_RATE_LIMITED", "Too many failed login attempts.", http.StatusTooManyRequests)
		ae.RetryAfterMS = limit.RetryAfterMS
		return LoginResult{}, ae
	}

	supplied := password
	if len(supplied) > 4096 {
		supplied = ""
	}
	row, err := s.findCredentialRow(loginID)
	if err != nil {
		return LoginResult{}, err
	}
	salt := s.dummyPasswordSalt
	expectedHash := s.dummyPasswordHash
	iterations := s.passwordIterations
	if row != nil {
		salt = row.passwordSalt
		expectedHash = row.passwordHash
		iterations = row.passwordIterations
	}
	if iterations < 1 {
		iterations = s.passwordIterations
	}
	keyLen := len(expectedHash)
	if keyLen < 1 {
		keyLen = PasswordKeyBytes
	}
	actualHash, err := pbkdf2.Key(sha256.New, supplied, salt, iterations, keyLen)
	if err != nil {
		return LoginResult{}, err
	}
	matched := len(expectedHash) == len(actualHash) && subtle.ConstantTimeCompare(expectedHash, actualHash) == 1
	if row == nil || row.passwordAlgorithm != PasswordAlgorithm || !matched {
		_, _ = s.loginLimiter.RecordFailure(limiterKey)
		return LoginResult{}, newAuthError("INVALID_CREDENTIALS", "Invalid login credentials.", http.StatusUnauthorized)
	}
	if !row.active {
		_, _ = s.loginLimiter.RecordFailure(limiterKey)
		return LoginResult{}, newAuthError("ACCOUNT_DISABLED", "This account is disabled.", http.StatusForbidden)
	}
	s.loginLimiter.Reset(limiterKey)
	return s.CreateSessionForUser(row.id)
}

func (s *Store) CreateSessionForUser(userID string) (LoginResult, error) {
	id, err := normalizeOpaqueID(userID, "userId")
	if err != nil {
		return LoginResult{}, err
	}
	s.mu.Lock()
	var active int
	err = s.db.QueryRow(`SELECT active FROM users WHERE id = ?`, id).Scan(&active)
	if errors.Is(err, sql.ErrNoRows) {
		s.mu.Unlock()
		return LoginResult{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	if err != nil {
		s.mu.Unlock()
		return LoginResult{}, err
	}
	if active == 0 {
		s.mu.Unlock()
		return LoginResult{}, newAuthError("ACCOUNT_DISABLED", "This account is disabled.", http.StatusForbidden)
	}

	nowTS := s.now()
	_, _ = s.db.Exec(`DELETE FROM sessions WHERE expires_at <= ?`, nowTS)

	token := base64.RawURLEncoding.EncodeToString(randomBytes(32))
	sessionID := newUUID()
	expiresAt := nowTS + s.sessionTTLMS
	_, err = s.db.Exec(
		`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
		sessionID, id, hashToken(token), nowTS, expiresAt,
	)
	s.mu.Unlock()
	if err != nil {
		return LoginResult{}, err
	}

	user, err := s.GetUserWithBilling(id)
	if err != nil {
		return LoginResult{}, err
	}
	return LoginResult{
		Token:     token,
		TokenType: "Bearer",
		ExpiresAt: toISO(expiresAt),
		User:      user,
	}, nil
}

func (s *Store) VerifySession(token string) (VerifySessionResult, error) {
	tokenHash, err := tokenHashForLookup(token)
	if err != nil {
		return VerifySessionResult{}, err
	}
	s.mu.Lock()
	var sessionID, userID string
	var sessionCreatedAt, sessionExpiresAt int64
	var active int
	err = s.db.QueryRow(`
		SELECT s.id, s.created_at, s.expires_at, u.id, u.active
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ?
	`, tokenHash).Scan(&sessionID, &sessionCreatedAt, &sessionExpiresAt, &userID, &active)
	if errors.Is(err, sql.ErrNoRows) {
		s.mu.Unlock()
		return VerifySessionResult{}, newAuthError("INVALID_SESSION", "The session is invalid.", http.StatusUnauthorized)
	}
	if err != nil {
		s.mu.Unlock()
		return VerifySessionResult{}, err
	}
	if sessionExpiresAt <= s.now() {
		_, _ = s.db.Exec(`DELETE FROM sessions WHERE id = ?`, sessionID)
		s.mu.Unlock()
		return VerifySessionResult{}, newAuthError("SESSION_EXPIRED", "The session has expired.", http.StatusUnauthorized)
	}
	if active == 0 {
		_, _ = s.db.Exec(`DELETE FROM sessions WHERE id = ?`, sessionID)
		s.mu.Unlock()
		return VerifySessionResult{}, newAuthError("ACCOUNT_DISABLED", "This account is disabled.", http.StatusForbidden)
	}
	s.mu.Unlock()

	user, err := s.GetUserWithBilling(userID)
	if err != nil {
		return VerifySessionResult{}, err
	}
	return VerifySessionResult{
		User: user,
		Session: SessionInfo{
			ID:        sessionID,
			UserID:    userID,
			CreatedAt: toISO(sessionCreatedAt),
			ExpiresAt: toISO(sessionExpiresAt),
		},
	}, nil
}

func (s *Store) Logout(token string) (bool, error) {
	tokenHash, err := tokenHashForLookup(token)
	if err != nil {
		return false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash = ?`, tokenHash)
	if err != nil {
		return false, err
	}
	affected, _ := res.RowsAffected()
	return affected > 0, nil
}

func (s *Store) CreatePasswordResetToken(userID, actorUserID string, ttl time.Duration) (string, string, PublicUser, error) {
	targetID, err := normalizeOpaqueID(userID, "userId")
	if err != nil {
		return "", "", PublicUser{}, err
	}
	actorID, err := normalizeOpaqueID(actorUserID, "actorUserId")
	if err != nil {
		return "", "", PublicUser{}, err
	}
	if ttl <= 0 {
		ttl = DefaultResetTTL
	}
	if ttl < time.Minute || ttl > 24*time.Hour {
		return "", "", PublicUser{}, newAuthError("INVALID_RESET_TTL", "The reset token lifetime is invalid.", http.StatusBadRequest)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	var actorRole string
	err = s.db.QueryRow(`SELECT role FROM users WHERE id = ?`, actorID).Scan(&actorRole)
	if err != nil || actorRole != "admin" {
		return "", "", PublicUser{}, newAuthError("ADMIN_REQUIRED", "Administrator access is required.", http.StatusForbidden)
	}
	target, err := s.getCredentialByIDLocked(targetID)
	if err != nil {
		return "", "", PublicUser{}, err
	}
	if target == nil {
		return "", "", PublicUser{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	if !target.active {
		return "", "", PublicUser{}, newAuthError("ACCOUNT_DISABLED", "This account is disabled.", http.StatusForbidden)
	}

	token := base64.RawURLEncoding.EncodeToString(randomBytes(24))
	nowTS := s.now()
	expiresAt := nowTS + ttl.Milliseconds()

	tx, err := s.db.Begin()
	if err != nil {
		return "", "", PublicUser{}, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.Exec(`UPDATE password_reset_tokens SET used_at = COALESCE(used_at, ?) WHERE user_id = ? AND used_at IS NULL`, nowTS, targetID); err != nil {
		return "", "", PublicUser{}, err
	}
	if _, err := tx.Exec(`
		INSERT INTO password_reset_tokens (id, user_id, token_hash, created_by, created_at, expires_at, used_at)
		VALUES (?, ?, ?, ?, ?, ?, NULL)
	`, newUUID(), targetID, hashToken(token), actorID, nowTS, expiresAt); err != nil {
		return "", "", PublicUser{}, err
	}
	if err := tx.Commit(); err != nil {
		return "", "", PublicUser{}, err
	}
	s.SecureDatabaseFiles()
	return token, toISO(expiresAt), target.toPublic(), nil
}

func (s *Store) ResetPassword(identifier, token, newPassword string) (PublicUser, error) {
	loginID := strings.TrimSpace(identifier)
	if loginID == "" || len(loginID) > 254 {
		return PublicUser{}, newAuthError("RESET_TOKEN_INVALID", "The password reset token is invalid or expired.", http.StatusBadRequest)
	}
	resetToken := strings.TrimSpace(token)
	if resetToken == "" || len(resetToken) > 512 {
		return PublicUser{}, newAuthError("RESET_TOKEN_INVALID", "The password reset token is invalid or expired.", http.StatusBadRequest)
	}
	normPass, err := s.validateNewPassword(newPassword)
	if err != nil {
		return PublicUser{}, err
	}

	nowTS := s.now()
	s.mu.Lock()
	var tokenID, userID string
	var active int
	err = s.db.QueryRow(`
		SELECT t.id, t.user_id, u.active
		FROM password_reset_tokens t
		JOIN users u ON u.id = t.user_id
		WHERE t.token_hash = ?
		  AND t.used_at IS NULL
		  AND t.expires_at > ?
		  AND (u.email = ? OR u.username = ?)
	`, hashToken(resetToken), nowTS, loginID, loginID).Scan(&tokenID, &userID, &active)
	if errors.Is(err, sql.ErrNoRows) || active == 0 {
		s.mu.Unlock()
		return PublicUser{}, newAuthError("RESET_TOKEN_INVALID", "The password reset token is invalid or expired.", http.StatusBadRequest)
	}
	if err != nil {
		s.mu.Unlock()
		return PublicUser{}, err
	}

	salt := randomBytes(PasswordSaltBytes)
	hash, err := pbkdf2.Key(sha256.New, normPass, salt, s.passwordIterations, PasswordKeyBytes)
	if err != nil {
		s.mu.Unlock()
		return PublicUser{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.mu.Unlock()
		return PublicUser{}, err
	}
	res, err := tx.Exec(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?`, nowTS, tokenID, nowTS)
	if err != nil {
		_ = tx.Rollback()
		s.mu.Unlock()
		return PublicUser{}, err
	}
	affected, _ := res.RowsAffected()
	if affected != 1 {
		_ = tx.Rollback()
		s.mu.Unlock()
		return PublicUser{}, newAuthError("RESET_TOKEN_INVALID", "The password reset token is invalid or expired.", http.StatusBadRequest)
	}
	if _, err := tx.Exec(`
		UPDATE users SET password_algorithm = ?, password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ?
	`, PasswordAlgorithm, hash, salt, s.passwordIterations, nowTS, userID); err != nil {
		_ = tx.Rollback()
		s.mu.Unlock()
		return PublicUser{}, err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = ?`, userID); err != nil {
		_ = tx.Rollback()
		s.mu.Unlock()
		return PublicUser{}, err
	}
	if err := tx.Commit(); err != nil {
		s.mu.Unlock()
		return PublicUser{}, err
	}
	s.mu.Unlock()
	s.SecureDatabaseFiles()
	return s.GetUserWithBilling(userID)
}

func (s *Store) GetUserByID(userID string) (PublicUser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getUserByIDLocked(userID)
}

func (s *Store) GetUserWithBilling(userID string) (PublicUser, error) {
	user, err := s.GetUserByID(userID)
	if err != nil {
		return PublicUser{}, err
	}
	summary, err := s.GetCreditSummary(user.ID)
	if err != nil {
		return PublicUser{}, err
	}
	user.Credits = &summary
	return user, nil
}

func (s *Store) ListUsersWithBilling(includeDisabled bool) ([]PublicUser, error) {
	s.mu.Lock()
	query := `SELECT id, email, username, role, active, created_at, updated_at, disabled_at FROM users ORDER BY created_at ASC, id ASC`
	if !includeDisabled {
		query = `SELECT id, email, username, role, active, created_at, updated_at, disabled_at FROM users WHERE active = 1 ORDER BY created_at ASC, id ASC`
	}
	rows, err := s.db.Query(query)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	var users []PublicUser
	for rows.Next() {
		u, scanErr := scanPublicUser(rows)
		if scanErr != nil {
			_ = rows.Close()
			s.mu.Unlock()
			return nil, scanErr
		}
		users = append(users, u)
	}
	_ = rows.Close()
	s.mu.Unlock()

	for i := range users {
		summary, err := s.GetCreditSummary(users[i].ID)
		if err != nil {
			return nil, err
		}
		users[i].Credits = &summary
	}
	if users == nil {
		users = []PublicUser{}
	}
	return users, nil
}

func (s *Store) DisableUser(userID string) (PublicUser, error) {
	id, err := normalizeOpaqueID(userID, "userId")
	if err != nil {
		return PublicUser{}, err
	}
	nowTS := s.now()
	s.mu.Lock()
	tx, err := s.db.Begin()
	if err != nil {
		s.mu.Unlock()
		return PublicUser{}, err
	}
	res, err := tx.Exec(`UPDATE users SET active = 0, disabled_at = COALESCE(disabled_at, ?), updated_at = ? WHERE id = ?`, nowTS, nowTS, id)
	if err != nil {
		_ = tx.Rollback()
		s.mu.Unlock()
		return PublicUser{}, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		_ = tx.Rollback()
		s.mu.Unlock()
		return PublicUser{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	_, _ = tx.Exec(`DELETE FROM sessions WHERE user_id = ?`, id)
	if err := tx.Commit(); err != nil {
		s.mu.Unlock()
		return PublicUser{}, err
	}
	user, err := s.getUserByIDLocked(id)
	s.mu.Unlock()
	return user, err
}

func (s *Store) LinkProvider(userID, provider, providerUserID string) (map[string]string, error) {
	id, err := normalizeOpaqueID(userID, "userId")
	if err != nil {
		return nil, err
	}
	normProvider, err := normalizeProvider(provider, "provider")
	if err != nil {
		return nil, err
	}
	externalID, err := normalizeOpaqueID(providerUserID, "providerUserId")
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	var exists string
	if err := s.db.QueryRow(`SELECT id FROM users WHERE id = ?`, id).Scan(&exists); errors.Is(err, sql.ErrNoRows) {
		return nil, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	var linkID, linkedUserID string
	err = s.db.QueryRow(`SELECT id, user_id FROM provider_links WHERE provider = ? AND provider_user_id = ?`, normProvider, externalID).Scan(&linkID, &linkedUserID)
	if err == nil && linkedUserID != id {
		return nil, newAuthError("PROVIDER_IDENTITY_ALREADY_LINKED", "That provider identity is already linked.", http.StatusConflict)
	}
	if errors.Is(err, sql.ErrNoRows) {
		linkID = newUUID()
		if _, insErr := s.db.Exec(`INSERT INTO provider_links (id, user_id, provider, provider_user_id, created_at) VALUES (?, ?, ?, ?, ?)`, linkID, id, normProvider, externalID, s.now()); insErr != nil {
			return nil, insErr
		}
	} else if err != nil {
		return nil, err
	}
	return map[string]string{
		"id":             linkID,
		"userId":         id,
		"provider":       normProvider,
		"providerUserId": externalID,
	}, nil
}

func (s *Store) ResolveProviderLink(provider, providerUserID string) (*PublicUser, error) {
	normProvider, err := normalizeProvider(provider, "provider")
	if err != nil {
		return nil, err
	}
	externalID, err := normalizeOpaqueID(providerUserID, "providerUserId")
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	row := s.db.QueryRow(`
		SELECT u.id, u.email, u.username, u.role, u.active, u.created_at, u.updated_at, u.disabled_at
		FROM provider_links p
		JOIN users u ON u.id = p.user_id
		WHERE p.provider = ? AND p.provider_user_id = ?
	`, normProvider, externalID)
	u, err := scanPublicUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

func (s *Store) getUserByIDLocked(userID string) (PublicUser, error) {
	row := s.db.QueryRow(`SELECT id, email, username, role, active, created_at, updated_at, disabled_at FROM users WHERE id = ?`, userID)
	u, err := scanPublicUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return PublicUser{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	return u, err
}

type credentialRow struct {
	id                 string
	email              string
	username           string
	passwordAlgorithm  string
	passwordHash       []byte
	passwordSalt       []byte
	passwordIterations int
	role               string
	active             bool
	createdAt          int64
	updatedAt          int64
	disabledAt         sql.NullInt64
}

func (r *credentialRow) toPublic() PublicUser {
	var disabledAt *string
	if r.disabledAt.Valid {
		v := toISO(r.disabledAt.Int64)
		disabledAt = &v
	}
	return PublicUser{
		ID:         r.id,
		Email:      r.email,
		Username:   r.username,
		Role:       r.role,
		Active:     r.active,
		CreatedAt:  toISO(r.createdAt),
		UpdatedAt:  toISO(r.updatedAt),
		DisabledAt: disabledAt,
	}
}

func (s *Store) findCredentialRow(identifier string) (*credentialRow, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	query := `SELECT id, email, username, password_algorithm, password_hash, password_salt, password_iterations, role, active, created_at, updated_at, disabled_at FROM users WHERE username = ?`
	if strings.Contains(identifier, "@") {
		query = `SELECT id, email, username, password_algorithm, password_hash, password_salt, password_iterations, role, active, created_at, updated_at, disabled_at FROM users WHERE email = ?`
	}
	var row credentialRow
	var activeInt int
	err := s.db.QueryRow(query, identifier).Scan(
		&row.id, &row.email, &row.username, &row.passwordAlgorithm,
		&row.passwordHash, &row.passwordSalt, &row.passwordIterations,
		&row.role, &activeInt, &row.createdAt, &row.updatedAt, &row.disabledAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	row.active = activeInt != 0
	return &row, nil
}

func (s *Store) getCredentialByIDLocked(userID string) (*credentialRow, error) {
	var row credentialRow
	var activeInt int
	err := s.db.QueryRow(`
		SELECT id, email, username, password_algorithm, password_hash, password_salt, password_iterations, role, active, created_at, updated_at, disabled_at
		FROM users WHERE id = ?
	`, userID).Scan(
		&row.id, &row.email, &row.username, &row.passwordAlgorithm,
		&row.passwordHash, &row.passwordSalt, &row.passwordIterations,
		&row.role, &activeInt, &row.createdAt, &row.updatedAt, &row.disabledAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	row.active = activeInt != 0
	return &row, nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanPublicUser(s rowScanner) (PublicUser, error) {
	var u PublicUser
	var activeInt int
	var createdAt, updatedAt int64
	var disabledAt sql.NullInt64
	if err := s.Scan(&u.ID, &u.Email, &u.Username, &u.Role, &activeInt, &createdAt, &updatedAt, &disabledAt); err != nil {
		return PublicUser{}, err
	}
	u.Active = activeInt != 0
	u.CreatedAt = toISO(createdAt)
	u.UpdatedAt = toISO(updatedAt)
	if disabledAt.Valid {
		v := toISO(disabledAt.Int64)
		u.DisabledAt = &v
	}
	return u, nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func tokenHashForLookup(token string) (string, error) {
	if token == "" || len(token) > 512 {
		return "", newAuthError("INVALID_SESSION", "The session is invalid.", http.StatusUnauthorized)
	}
	return hashToken(token), nil
}

func normalizeEmail(value string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(value))
	if email == "" || len(email) > 254 || !emailPattern.MatchString(email) {
		return "", newAuthError("INVALID_EMAIL", "A valid email address is required.", http.StatusBadRequest)
	}
	return email, nil
}

func normalizeUsername(value string) (string, error) {
	collapsed := strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
	if collapsed == "" || len(collapsed) > 80 || strings.Contains(collapsed, "@") {
		return "", newAuthError("INVALID_USERNAME", "A username of up to 80 characters is required.", http.StatusBadRequest)
	}
	return collapsed, nil
}

func normalizeLoginIdentifier(value string) (string, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" || len(trimmed) > 254 {
		return "", newAuthError("INVALID_CREDENTIALS", "Invalid login credentials.", http.StatusUnauthorized)
	}
	return trimmed, nil
}

func normalizeRole(value string) (string, error) {
	role := strings.ToLower(strings.TrimSpace(value))
	if role != "admin" && role != "user" {
		return "", newAuthError("INVALID_ROLE", "A valid role is required.", http.StatusBadRequest)
	}
	return role, nil
}

func normalizeProvider(value, fieldName string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(value))
	if p == "" || len(p) > 80 {
		return "", newAuthError("INVALID_IDENTITY", fieldName+" is required.", http.StatusBadRequest)
	}
	return p, nil
}

func normalizeOpaqueID(value, fieldName string) (string, error) {
	v := strings.TrimSpace(value)
	if v == "" || len(v) > 255 {
		return "", newAuthError("INVALID_IDENTITY", fieldName+" is required.", http.StatusBadRequest)
	}
	return v, nil
}

func (s *Store) validateNewPassword(value string) (string, error) {
	if len(value) < s.minimumPasswordLength || len(value) > 4096 {
		return "", newAuthError("INVALID_PASSWORD", fmt.Sprintf("Password must be between %d and 4096 characters.", s.minimumPasswordLength), http.StatusBadRequest)
	}
	return value, nil
}

func toISO(ms int64) string {
	return time.UnixMilli(ms).UTC().Format("2006-01-02T15:04:05.000Z")
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(fmt.Errorf("crypto/rand unavailable: %w", err))
	}
	return b
}

func newUUID() string {
	b := randomBytes(16)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func chmodBestEffort(path string, mode os.FileMode) {
	if runtime.GOOS == "windows" {
		return
	}
	_ = os.Chmod(path, mode)
}
