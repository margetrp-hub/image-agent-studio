package sqliteauth

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/secrets"
	_ "modernc.org/sqlite"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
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

// StoreOptions configures Standalone SQLite authentication, billing, and encrypted provider storage.
type StoreOptions struct {
	DatabasePath          string
	SessionTTL            time.Duration
	PasswordIterations    int
	MinimumPasswordLength int
	LoginMaxFailures      int
	LoginFailureWindow    time.Duration
	MasterKey             string
	AllowPrivateURLs      bool
	BillingDefaults       BillingSettings
	HTTPClient            *http.Client
	Now                   func() int64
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
	readDB                *sql.DB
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
	closeMu               sync.RWMutex
	closed                bool
	writeMu               sync.Mutex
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
	if dbPath == ":memory:" {
		store.readDB = db
	} else {
		slashPath := filepath.ToSlash(dbPath)
		if !strings.HasPrefix(slashPath, "/") {
			slashPath = "/" + slashPath
		}
		readDSN := (&url.URL{
			Scheme:   "file",
			Path:     slashPath,
			RawQuery: "_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=query_only(1)",
		}).String()
		readDB, rErr := sql.Open("sqlite", readDSN)
		if rErr != nil {
			_ = db.Close()
			return nil, rErr
		}
		readConns := runtime.GOMAXPROCS(0) * 2
		if readConns < 4 {
			readConns = 4
		}
		if readConns > 8 {
			readConns = 8
		}
		readDB.SetMaxOpenConns(readConns)
		readDB.SetMaxIdleConns(readConns)
		readDB.SetConnMaxLifetime(0)
		store.readDB = readDB
	}
	store.SecureDatabaseFiles()
	return store, nil
}

func (s *Store) reader() *sql.DB {
	if s != nil && s.readDB != nil {
		return s.readDB
	}
	if s != nil {
		return s.db
	}
	return nil
}

func (s *Store) lockWrite() error {
	s.closeMu.RLock()
	if s.closed || s.db == nil {
		s.closeMu.RUnlock()
		return newAuthError("STORE_CLOSED", "Auth database is closed.", http.StatusServiceUnavailable)
	}
	s.writeMu.Lock()
	return nil
}

func (s *Store) unlockWrite() {
	s.writeMu.Unlock()
	s.closeMu.RUnlock()
}

func (s *Store) lockRead() error {
	s.closeMu.RLock()
	if s.closed || s.db == nil {
		s.closeMu.RUnlock()
		return newAuthError("STORE_CLOSED", "Auth database is closed.", http.StatusServiceUnavailable)
	}
	return nil
}

func (s *Store) unlockRead() {
	s.closeMu.RUnlock()
}

func (s *Store) Close() error {
	if s == nil {
		return nil
	}
	s.closeMu.Lock()
	defer s.closeMu.Unlock()
	if s.closed {
		return nil
	}
	s.closed = true
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	var firstErr error
	if s.readDB != nil && s.readDB != s.db {
		if err := s.readDB.Close(); err != nil {
			firstErr = err
		}
	}
	if s.db != nil {
		if err := s.db.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func (s *Store) Ping(ctx context.Context) error {
	if s == nil {
		return errors.New("auth database not initialized")
	}
	if err := s.lockRead(); err != nil {
		return err
	}
	defer s.unlockRead()
	if ctx == nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(context.Background(), time.Second)
		defer cancel()
	}
	var one int
	return s.reader().QueryRowContext(ctx, `SELECT 1`).Scan(&one)
}

func (s *Store) MasterKeyConfigured() bool {
	return len(s.masterKey) == secrets.KeySize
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
