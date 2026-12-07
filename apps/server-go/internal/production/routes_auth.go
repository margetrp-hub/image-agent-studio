package production

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

type capacityGate struct {
	mu       sync.Mutex
	attempts []int64
	inFlight int
}

func (g *capacityGate) acquire(window time.Duration, maxAttempts, maxConc int) error {
	nowTS := time.Now().UnixMilli()
	g.mu.Lock()
	defer g.mu.Unlock()
	cutoff := nowTS - window.Milliseconds()
	kept := g.attempts[:0]
	for _, ts := range g.attempts {
		if ts > cutoff {
			kept = append(kept, ts)
		}
	}
	g.attempts = kept
	if len(g.attempts) >= maxAttempts || g.inFlight >= maxConc {
		ae := errAPI(http.StatusTooManyRequests, "LOGIN_BUSY", "")
		ae.RetryAfterMS = 5000
		return ae
	}
	g.attempts = append(g.attempts, nowTS)
	g.inFlight++
	return nil
}

func (g *capacityGate) release() {
	g.mu.Lock()
	if g.inFlight > 0 {
		g.inFlight--
	}
	g.mu.Unlock()
}

func (s *Server) authenticate(r *http.Request) (AuthContext, error) {
	token := bearerToken(r)
	if token == "" {
		return AuthContext{}, errAPI(http.StatusUnauthorized, "AUTH_REQUIRED", "")
	}
	if s.cfg.AuthMode == "standalone" {
		res, err := s.authStore.VerifySession(token)
		if err != nil {
			return AuthContext{}, err
		}
		uk, udir, err := s.store.StandaloneAuthDir(res.User.ID)
		if err != nil {
			return AuthContext{}, err
		}
		u := res.User
		sess := res.Session
		return AuthContext{User: &u, Session: &sess, UserKey: uk, UserDir: udir}, nil
	}
	if s.cfg.AuthMode == "local" {
		workspaceIdent := "local:default-workspace"
		if expected := s.cfg.LocalWorkspaceToken; expected != "" {
			if subtle.ConstantTimeCompare([]byte(token), []byte(expected)) != 1 {
				return AuthContext{}, errAPI(http.StatusUnauthorized, "AUTH_REQUIRED", "")
			}
			workspaceIdent = "local:" + expected
		} else if !isLoopbackHost(s.cfg.Host) {
			// Container local mode listening on 0.0.0.0 without explicit token: allow loopback Host & loopback/private bridge peer only.
			if !isLoopbackOrPrivateIP(s.requestRemoteIP(r)) || !isLoopbackHost(r.Host) {
				return AuthContext{}, errAPI(http.StatusUnauthorized, "WORKSPACE_TOKEN_REQUIRED", "")
			}
		}
		key := sha256Hex(workspaceIdent)
		return AuthContext{
			GwUser:  map[string]any{"id": "local-workspace", "username": "Local Workspace"},
			UserKey: key,
			UserDir: filepath.Join(s.cfg.DataDir, "users", key),
		}, nil
	}
	base := strings.TrimSuffix(strings.TrimSuffix(s.cfg.AIGatewayBaseURL, "/v1"), "/api/v1")
	u, err := s.fetchGatewayProfile(r.Context(), base, token, r.Header.Get("New-Api-User"))
	if err != nil {
		return AuthContext{}, err
	}
	idStr := fmtSprintID(u["id"])
	storageIdent := idStr
	if s.cfg.GatewayType == "newapi" && s.cfg.GatewayAuth == "account" {
		storageIdent = fmt.Sprintf("newapi:%s:%s", base, idStr)
	}
	key := sha256Hex(storageIdent)
	return AuthContext{
		GwUser:  u,
		UserKey: key,
		UserDir: filepath.Join(s.cfg.DataDir, "users", key),
	}, nil
}

func isGuestBYOKAllowedRoute(method string, parts []string) bool {
	if len(parts) < 2 || parts[0] != "studio-api" {
		return false
	}
	switch parts[1] {
	case "model-sync":
		return method == http.MethodPost && len(parts) == 2
	case "prompt":
		return method == http.MethodPost && len(parts) == 3
	case "generation-jobs":
		if len(parts) == 2 {
			return method == http.MethodGet || method == http.MethodPost
		}
		if len(parts) == 3 {
			if parts[2] == "stream" {
				return method == http.MethodGet
			}
			return method == http.MethodGet || method == http.MethodDelete
		}
		return false
	case "history":
		return method == http.MethodGet && len(parts) == 5 && parts[3] == "assets"
	default:
		return false
	}
}

func (s *Server) authenticateGuestBYOK(r *http.Request, parts []string) (AuthContext, bool) {
	if s.cfg.AuthMode != "standalone" {
		return AuthContext{}, false
	}
	if strings.TrimSpace(r.Header.Get("Authorization")) != "" {
		return AuthContext{}, false
	}
	if !isGuestBYOKAllowedRoute(r.Method, parts) {
		return AuthContext{}, false
	}
	guestID := strings.TrimSpace(r.Header.Get("X-Studio-Guest-Id"))
	if !guestIDPattern.MatchString(guestID) {
		return AuthContext{}, false
	}
	hash := sha256Hex("guest:" + guestID)
	return AuthContext{
		UserKey: "guest:" + hash,
		UserDir: filepath.Join(s.cfg.DataDir, "guest-sessions", hash),
		IsGuest: true,
	}, true
}

func (s *Server) cleanupExpiredGuestSessions(maxAge time.Duration) {
	if maxAge <= 0 {
		return
	}
	root := filepath.Join(s.cfg.DataDir, "guest-sessions")
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-maxAge)
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		dir := filepath.Join(root, entry.Name())
		latest := time.Time{}
		if info, statErr := entry.Info(); statErr == nil {
			latest = info.ModTime()
		}
		if info, statErr := os.Stat(filepath.Join(dir, "jobs.json")); statErr == nil && info.ModTime().After(latest) {
			latest = info.ModTime()
		}
		if !latest.IsZero() && latest.Before(cutoff) {
			_ = os.RemoveAll(dir)
		}
	}
}

func fmtSprintID(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if v == nil {
		return ""
	}
	return strings.TrimSpace(strField(map[string]any{"v": v}, "v"))
}

func (s *Server) isAllowedEmbedOrigin(origin string) bool {
	if origin == "" {
		return false
	}
	for _, o := range s.cfg.EmbedOrigins {
		if o == origin {
			return true
		}
	}
	return false
}

func (s *Server) handleEmbeddedAuthRoute(w http.ResponseWriter, r *http.Request) error {
	gwEmbedded := s.cfg.AuthMode == "gateway" && s.cfg.GatewayType == "sub2api" && s.cfg.GatewayAuth == "account"
	if !gwEmbedded && (s.cfg.AuthMode != "standalone" || s.authStore == nil) {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	maxBytes := maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes)
	body, err := s.readJSONBody(r, maxBytes)
	if err != nil {
		return err
	}
	parentOrigin := strings.TrimRight(strField(body, "parentOrigin"), "/")
	reqOrigin := strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
	if !s.isAllowedEmbedOrigin(parentOrigin) {
		return errAPI(http.StatusForbidden, "EMBED_ORIGIN_NOT_ALLOWED", "")
	}
	if reqOrigin != "" && (!s.isAllowedEmbedOrigin(reqOrigin) || reqOrigin != parentOrigin) {
		return errAPI(http.StatusForbidden, "EMBED_ORIGIN_NOT_ALLOWED", "")
	}
	token := strings.TrimSpace(strField(body, "token"))
	if token == "" || len(token) > 4096 {
		return errAPI(http.StatusUnauthorized, "EMBED_TOKEN_REQUIRED", "")
	}

	if gwEmbedded {
		base := strings.TrimSuffix(strings.TrimSuffix(s.cfg.AIGatewayBaseURL, "/v1"), "/api/v1")
		u, err := s.fetchGatewayProfile(r.Context(), base, token, "")
		if err != nil {
			return err
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
			"session": map[string]any{
				"accessToken": token, "user": u, "gatewayType": s.cfg.GatewayType,
				"credentialMode": s.cfg.GatewayAuth, "gatewaySiteUrl": base,
				"gatewayBaseUrl": base + "/v1",
			},
		})
		return nil
	}

	if s.cfg.EmbedGatewayBaseURL == "" {
		return errAPI(http.StatusServiceUnavailable, "GATEWAY_AUTH_NOT_CONFIGURED", "")
	}
	payload, err := s.gatewayAccountRequest(r.Context(), "/api/v1/auth/me", token, s.cfg.EmbedGatewayBaseURL, "")
	if err != nil {
		var ae *APIError
		if errors.As(err, &ae) && ae.Status == http.StatusNotFound {
			payload, err = s.gatewayAccountRequest(r.Context(), "/api/v1/user/profile", token, s.cfg.EmbedGatewayBaseURL, "")
		}
		if err != nil {
			var ae2 *APIError
			if errors.As(err, &ae2) && ae2.Status == http.StatusUnauthorized {
				return errAPI(http.StatusUnauthorized, "EMBED_AUTH_INVALID", "")
			}
			return errAPI(http.StatusServiceUnavailable, "EMBED_AUTH_UNAVAILABLE", "")
		}
	}
	pm, _ := payload.(map[string]any)
	subUser, _ := pm["user"].(map[string]any)
	extUID := firstNonEmpty(strField(pm, "id"), strField(subUser, "id"), strField(pm, "email"), strField(pm, "username"))
	if extUID == "" {
		return errAPI(http.StatusUnauthorized, "EMBED_USER_ID_MISSING", "")
	}
	user, err := s.authStore.EnsureExternalUser("embedded-gateway", extUID)
	if err != nil {
		return err
	}
	sess, err := s.authStore.CreateSessionForUser(user.ID)
	if err != nil {
		return err
	}
	s.authStore.SecureDatabaseFiles()
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "token": sess.Token, "tokenType": sess.TokenType,
		"expiresAt": sess.ExpiresAt, "user": sess.User,
	})
	return nil
}

func (s *Server) requireAuthGateCapacity(gate *capacityGate, ipKey, accKey string) error {
	if s.ipLimiter != nil {
		ipRes, _ := s.ipLimiter.Check(ipKey)
		if !ipRes.Allowed {
			ae := errAPI(http.StatusTooManyRequests, "LOGIN_RATE_LIMITED", "")
			ae.RetryAfterMS = ipRes.RetryAfterMS
			return ae
		}
	}
	if s.accountLimiter != nil {
		accRes, _ := s.accountLimiter.Check(accKey)
		if !accRes.Allowed {
			ae := errAPI(http.StatusTooManyRequests, "LOGIN_RATE_LIMITED", "")
			ae.RetryAfterMS = accRes.RetryAfterMS
			return ae
		}
	}
	return gate.acquire(s.cfg.AuthLoginFailureWindow, s.cfg.AuthGlobalLoginMaxAttempts, s.cfg.AuthLoginMaxConcurrency)
}

func (s *Server) isBootstrapTokenRequired(r *http.Request) bool {
	if s.cfg.BootstrapToken != "" || s.hasNonLoopbackAllowedOrigin() {
		return true
	}
	if !isLoopbackOrPrivateIP(s.requestRemoteIP(r)) || !isLoopbackHost(r.Host) {
		return true
	}
	return false
}

func (s *Server) handleStandaloneAuthRoute(w http.ResponseWriter, r *http.Request, parts []string) error {
	if s.authStore == nil {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "config" {
		settings := s.authStore.GetBillingSettings()
		userCount, _ := s.authStore.UserCount()
		bootstrapNeeded := userCount == 0
		bonus := int64(0)
		if settings.CreditsEnabled {
			bonus = settings.RegistrationBonusCredits
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
			"bootstrap": map[string]any{
				"needed":        bootstrapNeeded,
				"tokenRequired": bootstrapNeeded && s.isBootstrapTokenRequired(r),
			},
			"registration": map[string]any{
				"enabled":      s.cfg.AuthRegistrationMode == "open" && settings.RegistrationEnabled,
				"bonusCredits": bonus, "passwordMinLength": s.cfg.AuthPasswordMinLength,
			},
			"credits":  map[string]any{"enabled": settings.CreditsEnabled},
			"recharge": map[string]any{"enabled": settings.CreditsEnabled && settings.RechargeEnabled, "creditCodeEnabled": settings.CreditsEnabled && settings.CreditCodeEnabled, "shopUrl": settings.RechargeShopURL},
			"providerConnections": map[string]any{
				"enabled":   settings.ProviderBindingEnabled && s.authStore.MasterKeyConfigured(),
				"providers": []string{"sub2api-compatible", "newapi-compatible"},
			},
		})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "bootstrap" {
		userCount, err := s.authStore.UserCount()
		if err != nil {
			return err
		}
		if userCount > 0 {
			return errAPI(http.StatusConflict, "BOOTSTRAP_ALREADY_DONE", "")
		}
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ipKey := s.clientIP(r)
		accKey := "bootstrap:" + ipKey
		if err := s.requireAuthGateCapacity(&s.authGate, ipKey, accKey); err != nil {
			return err
		}
		defer s.authGate.release()
		if s.isBootstrapTokenRequired(r) {
			provided := strings.TrimSpace(r.Header.Get("X-Studio-Bootstrap-Token"))
			if provided == "" {
				provided = strField(body, "bootstrapToken")
			}
			expected := s.cfg.BootstrapToken
			if expected == "" || len(provided) != len(expected) || subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) != 1 {
				if s.ipLimiter != nil {
					_, _ = s.ipLimiter.RecordFailure(ipKey)
				}
				return errAPI(http.StatusForbidden, "BOOTSTRAP_TOKEN_REQUIRED", "")
			}
		}
		user, err := s.authStore.BootstrapAdmin(strField(body, "email"), strField(body, "username"), rawString(body["password"]))
		if err != nil {
			return err
		}
		res, err := s.authStore.Login(user.Email, rawString(body["password"]), ipKey+":"+strings.ToLower(user.Email))
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{
			"ok": true, "token": res.Token, "tokenType": res.TokenType, "expiresAt": res.ExpiresAt, "user": res.User,
		})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 4 && parts[2] == "password" && parts[3] == "reset" {
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ident := strField(body, "identifier")
		ipKey := s.clientIP(r)
		accKey := "reset:" + strings.ToLower(limitText(ident, 254))
		if err := s.requireAuthGateCapacity(&s.authGate, ipKey, accKey); err != nil {
			return err
		}
		defer s.authGate.release()
		user, err := s.authStore.ResetPassword(ident, strField(body, "token"), strField(body, "password"))
		if err != nil {
			if s.ipLimiter != nil {
				_, _ = s.ipLimiter.RecordFailure(ipKey)
			}
			if s.accountLimiter != nil {
				_, _ = s.accountLimiter.RecordFailure(accKey)
			}
			return err
		}
		if s.accountLimiter != nil {
			s.accountLimiter.Reset(accKey)
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": user})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "register" {
		settings := s.authStore.GetBillingSettings()
		if s.cfg.AuthRegistrationMode != "open" || !settings.RegistrationEnabled {
			return errAPI(http.StatusForbidden, "REGISTRATION_DISABLED", "")
		}
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ident := firstNonEmpty(strField(body, "email"), strField(body, "username"))
		ipKey := s.clientIP(r)
		accKey := "register:" + strings.ToLower(limitText(ident, 254))
		if err := s.requireAuthGateCapacity(&s.secondaryGate, ipKey, accKey); err != nil {
			return err
		}
		defer s.secondaryGate.release()
		user, err := s.authStore.Register(strField(body, "email"), strField(body, "username"), rawString(body["password"]))
		if err != nil {
			return err
		}
		res, err := s.authStore.Login(user.Email, rawString(body["password"]), ipKey+":"+strings.ToLower(user.Email))
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{
			"ok": true, "token": res.Token, "tokenType": res.TokenType, "expiresAt": res.ExpiresAt, "user": res.User,
		})
		return nil
	}

	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "login" {
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ident := firstNonEmpty(strField(body, "identifier"), strField(body, "email"), strField(body, "username"))
		ipKey := s.clientIP(r)
		accKey := strings.ToLower(limitText(ident, 254))
		if accKey == "" {
			accKey = "<invalid>"
		}
		if err := s.requireAuthGateCapacity(&s.authGate, ipKey, accKey); err != nil {
			return err
		}
		defer s.authGate.release()
		res, err := s.authStore.Login(ident, rawString(body["password"]), ipKey+":"+accKey)
		if err != nil {
			var sae *sqliteauth.AuthError
			if errors.As(err, &sae) && (sae.Code == "INVALID_CREDENTIALS" || sae.Code == "ACCOUNT_DISABLED") {
				_, _ = s.ipLimiter.RecordFailure(ipKey)
				_, _ = s.accountLimiter.RecordFailure(accKey)
			}
			return err
		}
		s.accountLimiter.Reset(accKey)
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "token": res.Token, "tokenType": res.TokenType, "expiresAt": res.ExpiresAt, "user": res.User,
		})
		return nil
	}

	auth, err := s.authenticate(r)
	if err != nil {
		return err
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "platform-models" {
		cat, err := s.authStore.PlatformCatalog(s.authStore.GetBillingSettings().CreditsEnabled)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "creditsEnabled": cat.CreditsEnabled, "providers": cat.Providers})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "logout" {
		loggedOut, err := s.authStore.Logout(bearerToken(r))
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "loggedOut": loggedOut})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "me" {
		u, err := s.authStore.GetUserWithBilling(auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": u, "session": auth.Session})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "credits" {
		c, err := s.authStore.GetCreditSummary(auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credits": c})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 4 && parts[2] == "credits" && parts[3] == "transactions" {
		lim := parseLimitQuery(r, "limit", 50, 200)
		c, err := s.authStore.GetCreditSummary(auth.User.ID)
		if err != nil {
			return err
		}
		txs, err := s.authStore.ListCreditTransactions(auth.User.ID, lim)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credits": c, "transactions": txs})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 4 && parts[2] == "credits" && parts[3] == "redeem" {
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		ipKey := s.clientIP(r)
		accKey := "redeem:" + auth.User.ID
		if err := s.requireAuthGateCapacity(&s.secondaryGate, ipKey, accKey); err != nil {
			return err
		}
		defer s.secondaryGate.release()
		res, err := s.authStore.RedeemCreditCode(auth.User.ID, strField(body, "code"))
		if err != nil {
			if s.ipLimiter != nil {
				_, _ = s.ipLimiter.RecordFailure(ipKey)
			}
			if s.accountLimiter != nil {
				_, _ = s.accountLimiter.RecordFailure(accKey)
			}
			return err
		}
		if s.accountLimiter != nil {
			s.accountLimiter.Reset(accKey)
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credits": res})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 3 && parts[2] == "provider-connections" {
		conns, err := s.authStore.ListProviderConnections(auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connections": conns})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 3 && parts[2] == "provider-connections" {
		if !s.authStore.GetBillingSettings().ProviderBindingEnabled {
			return errAPI(http.StatusForbidden, "PROVIDER_BINDING_DISABLED", "")
		}
		body, err := s.readJSONBody(r, maxInt64(1024, s.cfg.AuthLoginMaxBodyBytes))
		if err != nil {
			return err
		}
		conn, err := s.authStore.BindProviderConnection(r.Context(), sqliteauth.BindProviderConnectionInput{
			UserID:       auth.User.ID,
			ProviderType: strField(body, "providerType"),
			BaseURL:      strField(body, "baseUrl"),
			Identifier:   strField(body, "identifier"),
			Username:     strField(body, "username"),
			Password:     rawString(body["password"]),
			AccessToken:  strField(body, "accessToken"),
			APIKey:       strField(body, "apiKey"),
		})
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "connection": conn})
		return nil
	}
	if r.Method == http.MethodDelete && len(parts) == 4 && parts[2] == "provider-connections" {
		cid, err := url.PathUnescape(parts[3])
		if err != nil {
			return errAPI(http.StatusBadRequest, "INVALID_PATH", "")
		}
		if err := s.authStore.RemoveProviderConnection(auth.User.ID, cid); err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": true})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 5 && parts[2] == "provider-connections" && parts[4] == "test" {
		cid, err := url.PathUnescape(parts[3])
		if err != nil {
			return errAPI(http.StatusBadRequest, "INVALID_PATH", "")
		}
		conn, err := s.authStore.TestProviderConnection(r.Context(), auth.User.ID, cid)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "connection": conn})
		return nil
	}

	if parts[2] == "admin" {
		return s.handleStandaloneAdminRoute(w, r, parts, auth)
	}
	return errAPI(http.StatusNotFound, "NOT_FOUND", "")
}
