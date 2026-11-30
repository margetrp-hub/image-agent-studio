package sqliteauth

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
)

func (s *Store) UserCount() (int, error) {
	if s == nil || s.db == nil {
		return 0, errors.New("auth database not initialized")
	}
	if err := s.lockRead(); err != nil {
		return 0, err
	}
	defer s.unlockRead()
	var count int
	if err := s.reader().QueryRow(`SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		return 0, err
	}
	return count, nil
}

func (s *Store) BootstrapAdmin(email, username, password string) (PublicUser, error) {
	return s.createUserWithGuard(email, username, password, "admin", false, true)
}

func (s *Store) Register(email, username, password string) (PublicUser, error) {
	return s.createUserWithGuard(email, username, password, "user", true, false)
}

func (s *Store) CreateUser(email, username, password, role string) (PublicUser, error) {
	return s.createUserWithGuard(email, username, password, role, false, false)
}

func (s *Store) createUserWithGuard(email, username, password, role string, grantBonus, onlyIfEmpty bool) (PublicUser, error) {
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

	if err := s.lockWrite(); err != nil {
		return PublicUser{}, err
	}
	defer s.unlockWrite()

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

	if onlyIfEmpty {
		var count int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
			return PublicUser{}, err
		}
		if count > 0 {
			return PublicUser{}, newAuthError("BOOTSTRAP_ALREADY_DONE", "Initial administrator already exists.", http.StatusConflict)
		}
	}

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
	if err := s.lockWrite(); err != nil {
		return LoginResult{}, err
	}
	var active int
	err = s.db.QueryRow(`SELECT active FROM users WHERE id = ?`, id).Scan(&active)
	if errors.Is(err, sql.ErrNoRows) {
		s.unlockWrite()
		return LoginResult{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	if err != nil {
		s.unlockWrite()
		return LoginResult{}, err
	}
	if active == 0 {
		s.unlockWrite()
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
	s.unlockWrite()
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
	if err := s.lockRead(); err != nil {
		return VerifySessionResult{}, err
	}
	var sessionID, userID string
	var sessionCreatedAt, sessionExpiresAt int64
	var active int
	err = s.reader().QueryRow(`
		SELECT s.id, s.created_at, s.expires_at, u.id, u.active
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ?
	`, tokenHash).Scan(&sessionID, &sessionCreatedAt, &sessionExpiresAt, &userID, &active)
	s.unlockRead()
	if errors.Is(err, sql.ErrNoRows) {
		return VerifySessionResult{}, newAuthError("INVALID_SESSION", "The session is invalid.", http.StatusUnauthorized)
	}
	if err != nil {
		return VerifySessionResult{}, err
	}
	if sessionExpiresAt <= s.now() {
		if err := s.lockWrite(); err == nil {
			_, _ = s.db.Exec(`DELETE FROM sessions WHERE id = ?`, sessionID)
			s.unlockWrite()
		}
		return VerifySessionResult{}, newAuthError("SESSION_EXPIRED", "The session has expired.", http.StatusUnauthorized)
	}
	if active == 0 {
		if err := s.lockWrite(); err == nil {
			_, _ = s.db.Exec(`DELETE FROM sessions WHERE id = ?`, sessionID)
			s.unlockWrite()
		}
		return VerifySessionResult{}, newAuthError("ACCOUNT_DISABLED", "This account is disabled.", http.StatusForbidden)
	}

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
	if err := s.lockWrite(); err != nil {
		return false, err
	}
	defer s.unlockWrite()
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

	if err := s.lockWrite(); err != nil {
		return "", "", PublicUser{}, err
	}
	defer s.unlockWrite()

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
	if err := s.lockWrite(); err != nil {
		return PublicUser{}, err
	}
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
		s.unlockWrite()
		return PublicUser{}, newAuthError("RESET_TOKEN_INVALID", "The password reset token is invalid or expired.", http.StatusBadRequest)
	}
	if err != nil {
		s.unlockWrite()
		return PublicUser{}, err
	}

	salt := randomBytes(PasswordSaltBytes)
	hash, err := pbkdf2.Key(sha256.New, normPass, salt, s.passwordIterations, PasswordKeyBytes)
	if err != nil {
		s.unlockWrite()
		return PublicUser{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.unlockWrite()
		return PublicUser{}, err
	}
	res, err := tx.Exec(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?`, nowTS, tokenID, nowTS)
	if err != nil {
		_ = tx.Rollback()
		s.unlockWrite()
		return PublicUser{}, err
	}
	affected, _ := res.RowsAffected()
	if affected != 1 {
		_ = tx.Rollback()
		s.unlockWrite()
		return PublicUser{}, newAuthError("RESET_TOKEN_INVALID", "The password reset token is invalid or expired.", http.StatusBadRequest)
	}
	if _, err := tx.Exec(`
		UPDATE users SET password_algorithm = ?, password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ?
	`, PasswordAlgorithm, hash, salt, s.passwordIterations, nowTS, userID); err != nil {
		_ = tx.Rollback()
		s.unlockWrite()
		return PublicUser{}, err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = ?`, userID); err != nil {
		_ = tx.Rollback()
		s.unlockWrite()
		return PublicUser{}, err
	}
	if err := tx.Commit(); err != nil {
		s.unlockWrite()
		return PublicUser{}, err
	}
	s.unlockWrite()
	s.SecureDatabaseFiles()
	return s.GetUserWithBilling(userID)
}

func (s *Store) GetUserByID(userID string) (PublicUser, error) {
	if err := s.lockRead(); err != nil {
		return PublicUser{}, err
	}
	defer s.unlockRead()
	row := s.reader().QueryRow(`SELECT id, email, username, role, active, created_at, updated_at, disabled_at FROM users WHERE id = ?`, userID)
	u, err := scanPublicUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return PublicUser{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	return u, err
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
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	query := `
		SELECT u.id, u.email, u.username, u.role, u.active, u.created_at, u.updated_at, u.disabled_at,
		       COALESCE(ca.balance, 0), COALESCE(ca.lifetime_earned, 0), COALESCE(ca.lifetime_spent, 0),
		       COALESCE(ca.updated_at, u.updated_at)
		FROM users u
		LEFT JOIN credit_accounts ca ON ca.user_id = u.id
		ORDER BY u.created_at ASC, u.id ASC`
	if !includeDisabled {
		query = `
		SELECT u.id, u.email, u.username, u.role, u.active, u.created_at, u.updated_at, u.disabled_at,
		       COALESCE(ca.balance, 0), COALESCE(ca.lifetime_earned, 0), COALESCE(ca.lifetime_spent, 0),
		       COALESCE(ca.updated_at, u.updated_at)
		FROM users u
		LEFT JOIN credit_accounts ca ON ca.user_id = u.id
		WHERE u.active = 1
		ORDER BY u.created_at ASC, u.id ASC`
	}
	rows, err := s.reader().Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	users := []PublicUser{}
	for rows.Next() {
		var u PublicUser
		var activeInt int
		var createdAt, updatedAt int64
		var disabledAt sql.NullInt64
		var balance, earned, spent, caUpdatedAt int64
		if scanErr := rows.Scan(
			&u.ID, &u.Email, &u.Username, &u.Role, &activeInt, &createdAt, &updatedAt, &disabledAt,
			&balance, &earned, &spent, &caUpdatedAt,
		); scanErr != nil {
			return nil, scanErr
		}
		u.Active = activeInt != 0
		u.CreatedAt = toISO(createdAt)
		u.UpdatedAt = toISO(updatedAt)
		if disabledAt.Valid {
			v := toISO(disabledAt.Int64)
			u.DisabledAt = &v
		}
		u.Credits = &CreditSummary{
			Balance:        balance,
			LifetimeEarned: earned,
			LifetimeSpent:  spent,
			UpdatedAt:      toISO(caUpdatedAt),
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return users, nil
}

func (s *Store) DisableUser(userID string) (PublicUser, error) {
	id, err := normalizeOpaqueID(userID, "userId")
	if err != nil {
		return PublicUser{}, err
	}
	nowTS := s.now()
	if err := s.lockWrite(); err != nil {
		return PublicUser{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.unlockWrite()
		return PublicUser{}, err
	}
	res, err := tx.Exec(`UPDATE users SET active = 0, disabled_at = COALESCE(disabled_at, ?), updated_at = ? WHERE id = ?`, nowTS, nowTS, id)
	if err != nil {
		_ = tx.Rollback()
		s.unlockWrite()
		return PublicUser{}, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		_ = tx.Rollback()
		s.unlockWrite()
		return PublicUser{}, newAuthError("USER_NOT_FOUND", "User not found.", http.StatusNotFound)
	}
	_, _ = tx.Exec(`DELETE FROM sessions WHERE user_id = ?`, id)
	if err := tx.Commit(); err != nil {
		s.unlockWrite()
		return PublicUser{}, err
	}
	user, err := s.getUserByIDLocked(id)
	s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return nil, err
	}
	defer s.unlockWrite()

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
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	row := s.reader().QueryRow(`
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
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	query := `SELECT id, email, username, password_algorithm, password_hash, password_salt, password_iterations, role, active, created_at, updated_at, disabled_at FROM users WHERE username = ?`
	if strings.Contains(identifier, "@") {
		query = `SELECT id, email, username, password_algorithm, password_hash, password_salt, password_iterations, role, active, created_at, updated_at, disabled_at FROM users WHERE email = ?`
	}
	var row credentialRow
	var activeInt int
	err := s.reader().QueryRow(query, identifier).Scan(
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
