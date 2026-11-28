package sqliteauth

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
)

const (
	maxPlatformModels = 2000
	maxPlatformPrice  = 10_000_000
)

var (
	hex64Pattern         = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)
	ctrlCharPattern      = regexp.MustCompile(`[\x00-\x1f\x7f]`)
	apiSuffixPattern     = regexp.MustCompile(`(?i)/(?:api/v1|api|v1)/?$`)
	geminiVerTailPattern = regexp.MustCompile(`(?i)/v1(?:beta)?$`)
)

type PublicProviderConnection struct {
	ID                    string  `json:"id"`
	ProviderType          string  `json:"providerType"`
	BaseURL               string  `json:"baseUrl"`
	ExternalUserID        string  `json:"externalUserId"`
	ExternalUsername      string  `json:"externalUsername"`
	Active                bool    `json:"active"`
	CredentialConfigured  bool    `json:"credentialConfigured"`
	LastCheckedAt         *string `json:"lastCheckedAt"`
	LastError             string  `json:"lastError"`
	CreatedAt             string  `json:"createdAt"`
	UpdatedAt             string  `json:"updatedAt"`
}

type ProviderConnectionRuntime struct {
	ConnectionID   string
	ProviderType   string
	APIKey         string
	GatewayBaseURL string
}

type secretPayload struct {
	OwnerID        string `json:"ownerId"`
	ConnectionID   string `json:"connectionId"`
	APIKey         string `json:"apiKey"`
	GatewayBaseURL string `json:"gatewayBaseUrl,omitempty"`
}

// ParseMasterKey mirrors parseMasterKey in scripts/studio-service/standaloneProviderConnections.js.
func ParseMasterKey(raw string) ([]byte, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, false
	}
	if hex64Pattern.MatchString(trimmed) {
		decoded, err := hex.DecodeString(trimmed)
		if err == nil && len(decoded) == 32 {
			return decoded, true
		}
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if decoded, err := enc.DecodeString(trimmed); err == nil && len(decoded) == 32 {
			return decoded, true
		}
	}
	return nil, false
}

// EncryptSecret encodes a payload with AES-256-GCM matching Node crypto's detached tag format.
func EncryptSecret(key []byte, ownerID, connectionID, apiKey, gatewayBaseURL string) (ciphertextB64, ivB64, tagB64 string, err error) {
	if len(key) != 32 {
		return "", "", "", newAuthError("PROVIDER_CONNECTIONS_NOT_CONFIGURED", "Provider connections require STUDIO_MASTER_KEY.", http.StatusServiceUnavailable)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", "", "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", "", "", err
	}
	iv := randomBytes(gcm.NonceSize())
	aad := []byte(ownerID + ":" + connectionID)
	payload, err := json.Marshal(secretPayload{
		OwnerID:        ownerID,
		ConnectionID:   connectionID,
		APIKey:         apiKey,
		GatewayBaseURL: gatewayBaseURL,
	})
	if err != nil {
		return "", "", "", err
	}
	sealed := gcm.Seal(nil, iv, payload, aad)
	overhead := gcm.Overhead()
	cipherBytes := sealed[:len(sealed)-overhead]
	tagBytes := sealed[len(sealed)-overhead:]
	return base64.StdEncoding.EncodeToString(cipherBytes),
		base64.StdEncoding.EncodeToString(iv),
		base64.StdEncoding.EncodeToString(tagBytes),
		nil
}

// DecryptSecret decodes an AES-256-GCM payload with detached auth tag matching Node standaloneProviderConnections.js.
func DecryptSecret(key []byte, ciphertextB64, ivB64, tagB64, ownerID, connectionID string) (secretPayload, error) {
	if len(key) != 32 {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTIONS_NOT_CONFIGURED", "Provider connections require STUDIO_MASTER_KEY.", http.StatusServiceUnavailable)
	}
	ciphertext, err := base64.StdEncoding.DecodeString(ciphertextB64)
	if err != nil {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	iv, err := base64.StdEncoding.DecodeString(ivB64)
	if err != nil {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	tag, err := base64.StdEncoding.DecodeString(tagB64)
	if err != nil {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil || len(iv) != gcm.NonceSize() || len(tag) != gcm.Overhead() {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	combined := make([]byte, 0, len(ciphertext)+len(tag))
	combined = append(combined, ciphertext...)
	combined = append(combined, tag...)
	aad := []byte(ownerID + ":" + connectionID)
	plain, err := gcm.Open(nil, iv, combined, aad)
	if err != nil {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	var out secretPayload
	if err := json.Unmarshal(plain, &out); err != nil {
		return secretPayload{}, newAuthError("PROVIDER_CONNECTION_SECRET_INVALID", "Provider connection secret cannot be decrypted.", http.StatusServiceUnavailable)
	}
	return out, nil
}

func (s *Store) ListProviderConnections(userID string) ([]PublicProviderConnection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`
		SELECT id, provider_type, base_url, external_user_id, external_username,
			active, last_checked_at, last_error, created_at, updated_at
		FROM studio_provider_connections
		WHERE user_id = ?
		ORDER BY created_at DESC, id DESC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PublicProviderConnection{}
	for rows.Next() {
		c, err := scanPublicConnection(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, nil
}

func (s *Store) GetProviderConnection(userID, connectionID string) (*PublicProviderConnection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	row := s.db.QueryRow(`
		SELECT id, provider_type, base_url, external_user_id, external_username,
			active, last_checked_at, last_error, created_at, updated_at
		FROM studio_provider_connections
		WHERE user_id = ? AND id = ?
	`, userID, connectionID)
	c, err := scanPublicConnection(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (s *Store) GetProviderConnectionRuntime(userID, connectionID string) (ProviderConnectionRuntime, error) {
	if !s.MasterKeyConfigured() {
		return ProviderConnectionRuntime{}, newAuthError("PROVIDER_CONNECTIONS_NOT_CONFIGURED", "Provider connections require STUDIO_MASTER_KEY.", http.StatusServiceUnavailable)
	}
	s.mu.Lock()
	var id, pType, cipherText, iv, tag string
	err := s.db.QueryRow(`
		SELECT id, provider_type, secret_ciphertext, secret_iv, secret_tag
		FROM studio_provider_connections
		WHERE user_id = ? AND id = ? AND active = 1
	`, userID, connectionID).Scan(&id, &pType, &cipherText, &iv, &tag)
	s.mu.Unlock()
	if errors.Is(err, sql.ErrNoRows) {
		return ProviderConnectionRuntime{}, newAuthError("PROVIDER_CONNECTION_NOT_FOUND", "Provider connection not found.", http.StatusNotFound)
	}
	if err != nil {
		return ProviderConnectionRuntime{}, err
	}
	secret, err := DecryptSecret(s.masterKey, cipherText, iv, tag, userID, connectionID)
	if err != nil {
		return ProviderConnectionRuntime{}, err
	}
	return ProviderConnectionRuntime{
		ConnectionID:   id,
		ProviderType:   pType,
		APIKey:         secret.APIKey,
		GatewayBaseURL: secret.GatewayBaseURL,
	}, nil
}

type BindProviderConnectionInput struct {
	UserID       string
	ProviderType string
	BaseURL      string
	Identifier   string
	Username     string
	Password     string
	AccessToken  string
	APIKey       string
}

func (s *Store) BindProviderConnection(ctx context.Context, in BindProviderConnectionInput) (PublicProviderConnection, error) {
	if !s.MasterKeyConfigured() {
		return PublicProviderConnection{}, newAuthError("PROVIDER_CONNECTIONS_NOT_CONFIGURED", "Provider connections require STUDIO_MASTER_KEY.", http.StatusServiceUnavailable)
	}
	ownerID := strings.TrimSpace(in.UserID)
	if ownerID == "" || len(ownerID) > 4096 {
		return PublicProviderConnection{}, newAuthError("INVALID_PROVIDER_CONNECTION", "userId is required.", http.StatusBadRequest)
	}
	pType := strings.ToLower(strings.TrimSpace(in.ProviderType))
	if pType != "sub2api-compatible" && pType != "newapi-compatible" {
		return PublicProviderConnection{}, newAuthError("UNSUPPORTED_PROVIDER_CONNECTION", "Only Sub2API and NewAPI connections are supported.", http.StatusBadRequest)
	}
	origin, apiBase, gatewayBase, err := normalizeConnectionURL(in.BaseURL, pType, s.allowPrivateURLs)
	if err != nil {
		return PublicProviderConnection{}, err
	}

	var apiKey, extUserID, extUsername string
	if k := strings.TrimSpace(in.APIKey); k != "" {
		if len(k) > 4096 {
			return PublicProviderConnection{}, newAuthError("INVALID_PROVIDER_CONNECTION", "apiKey is too long.", http.StatusBadRequest)
		}
		apiKey = k
	} else if t := strings.TrimSpace(in.AccessToken); t != "" {
		if len(t) > 4096 {
			return PublicProviderConnection{}, newAuthError("INVALID_PROVIDER_CONNECTION", "accessToken is too long.", http.StatusBadRequest)
		}
		apiKey = t
	} else if pType == "sub2api-compatible" {
		ident := strings.TrimSpace(in.Identifier)
		if ident == "" {
			ident = strings.TrimSpace(in.Username)
		}
		apiKey, extUserID, extUsername, err = s.resolveSub2APICredentials(ctx, apiBase, ident, in.Password)
		if err != nil {
			return PublicProviderConnection{}, err
		}
	} else {
		ident := strings.TrimSpace(in.Identifier)
		if ident == "" {
			ident = strings.TrimSpace(in.Username)
		}
		apiKey, extUserID, extUsername, err = s.resolveNewAPICredentials(ctx, apiBase, ident, in.Password)
		if err != nil {
			return PublicProviderConnection{}, err
		}
	}

	connID := newUUID()
	nowTS := s.now()
	cipherB64, ivB64, tagB64, err := EncryptSecret(s.masterKey, ownerID, connID, apiKey, gatewayBase)
	if err != nil {
		return PublicProviderConnection{}, err
	}

	s.mu.Lock()
	_, err = s.db.Exec(`
		INSERT INTO studio_provider_connections
			(id, user_id, provider_type, base_url, external_user_id, external_username,
			 secret_ciphertext, secret_iv, secret_tag, active, last_checked_at, last_error, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '', ?, ?)
	`, connID, ownerID, pType, origin, extUserID, extUsername, cipherB64, ivB64, tagB64, nowTS, nowTS, nowTS)
	s.mu.Unlock()
	if err != nil {
		return PublicProviderConnection{}, err
	}
	conn, err := s.GetProviderConnection(ownerID, connID)
	if err != nil || conn == nil {
		return PublicProviderConnection{}, err
	}
	return *conn, nil
}

func (s *Store) RemoveProviderConnection(userID, connectionID string) error {
	s.mu.Lock()
	res, err := s.db.Exec(`DELETE FROM studio_provider_connections WHERE user_id = ? AND id = ?`, userID, connectionID)
	s.mu.Unlock()
	if err != nil {
		return err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return newAuthError("PROVIDER_CONNECTION_NOT_FOUND", "Provider connection not found.", http.StatusNotFound)
	}
	return nil
}

func (s *Store) TestProviderConnection(ctx context.Context, userID, connectionID string) (PublicProviderConnection, error) {
	rt, err := s.GetProviderConnectionRuntime(userID, connectionID)
	if err != nil {
		return PublicProviderConnection{}, err
	}
	if err := validateOutboundURL(rt.GatewayBaseURL+"/models", s.allowPrivateURLs, false); err != nil {
		return PublicProviderConnection{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rt.GatewayBaseURL+"/models", nil)
	if err != nil {
		return PublicProviderConnection{}, err
	}
	req.Header.Set("Authorization", "Bearer "+rt.APIKey)
	req.Header.Set("Accept", "application/json")
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return PublicProviderConnection{}, newAuthError("PROVIDER_CONNECTION_TEST_FAILED", err.Error(), http.StatusBadGateway)
	}
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return PublicProviderConnection{}, newAuthError("PROVIDER_CONNECTION_TEST_FAILED", fmt.Sprintf("Provider returned HTTP %d.", resp.StatusCode), http.StatusBadGateway)
	}
	nowTS := s.now()
	s.mu.Lock()
	_, _ = s.db.Exec(`UPDATE studio_provider_connections SET last_checked_at = ?, last_error = '', updated_at = ? WHERE id = ? AND user_id = ?`,
		nowTS, nowTS, connectionID, userID)
	s.mu.Unlock()
	conn, err := s.GetProviderConnection(userID, connectionID)
	if err != nil || conn == nil {
		return PublicProviderConnection{}, err
	}
	return *conn, nil
}

func (s *Store) resolveSub2APICredentials(ctx context.Context, apiBase, identifier, password string) (string, string, string, error) {
	if identifier == "" || password == "" {
		return "", "", "", newAuthError("EXTERNAL_LOGIN_REQUIRED", "External account and password are required.", http.StatusBadRequest)
	}
	loginPayload, _, err := s.doExternalJSON(ctx, http.MethodPost, apiBase+"/auth/login", map[string]any{
		"email": identifier, "username": identifier, "password": password,
	}, nil)
	if err != nil {
		return "", "", "", err
	}
	if truthy(loginPayload["requires_2fa"]) {
		return "", "", "", newAuthError("EXTERNAL_2FA_REQUIRED", "Complete external 2FA before binding this account.", http.StatusConflict)
	}
	token := firstNonEmptyString(loginPayload, "access_token", "accessToken")
	if token == "" {
		return "", "", "", newAuthError("EXTERNAL_LOGIN_FAILED", "The external account login did not return a token.", http.StatusBadGateway)
	}
	headers := map[string]string{"Authorization": "Bearer " + token, "Accept": "application/json"}
	profile, _, _ := s.doExternalJSON(ctx, http.MethodGet, apiBase+"/auth/me", nil, headers)
	keysPayload, _, err := s.doExternalJSON(ctx, http.MethodGet, apiBase+"/keys?page=1&page_size=50&status=active", nil, headers)
	if err != nil {
		return "", "", "", err
	}
	var resolvedKey string
	for _, item := range extractListItems(keysPayload) {
		if k := firstNonEmptyString(item, "key", "plain", "full_key"); k != "" {
			resolvedKey = k
			break
		}
	}
	if resolvedKey == "" {
		created, _, err := s.doExternalJSON(ctx, http.MethodPost, apiBase+"/keys", map[string]any{
			"name": "Image Agent Studio", "scope": "image,video,chat",
		}, headers)
		if err != nil {
			return "", "", "", err
		}
		resolvedKey = firstNonEmptyString(created, "key", "plain", "full_key")
	}
	if resolvedKey == "" {
		return "", "", "", newAuthError("EXTERNAL_PROVIDER_KEY_NOT_FOUND", "No usable Sub2API provider key was found.", http.StatusUnprocessableEntity)
	}
	userMap := nestedMapOrSelf(profile, "user")
	extUID := firstNonEmptyString(userMap, "id", "user_id")
	extName := firstNonEmptyString(userMap, "email", "username")
	if extName == "" {
		extName = identifier
	}
	return resolvedKey, extUID, extName, nil
}

func (s *Store) resolveNewAPICredentials(ctx context.Context, apiBase, identifier, password string) (string, string, string, error) {
	if identifier == "" || password == "" {
		return "", "", "", newAuthError("EXTERNAL_LOGIN_REQUIRED", "External account and password are required.", http.StatusBadRequest)
	}
	loginPayload, respHeaders, err := s.doExternalJSON(ctx, http.MethodPost, apiBase+"/user/login", map[string]any{
		"username": identifier, "password": password,
	}, nil)
	if err != nil {
		return "", "", "", err
	}
	cookie := strings.Join(respHeaders.Values("Set-Cookie"), "; ")
	if cookie == "" {
		cookie = firstNonEmptyString(loginPayload, "cookie")
	}
	if cookie == "" {
		return "", "", "", newAuthError("EXTERNAL_SESSION_MISSING", "The NewAPI login did not return a session cookie.", http.StatusBadGateway)
	}
	headers := map[string]string{"Cookie": cookie, "Accept": "application/json"}
	tokensPayload, _, err := s.doExternalJSON(ctx, http.MethodGet, apiBase+"/token?page=1&page_size=50", nil, headers)
	if err != nil {
		return "", "", "", err
	}
	var tokenID string
	for _, item := range extractListItems(tokensPayload) {
		if v, ok := item["id"]; ok && v != nil {
			tokenID = fmt.Sprint(v)
			break
		}
	}
	if tokenID == "" {
		return "", "", "", newAuthError("EXTERNAL_PROVIDER_KEY_NOT_FOUND", "No NewAPI user token was found. Create one in NewAPI first.", http.StatusUnprocessableEntity)
	}
	keyPayload, _, err := s.doExternalJSON(ctx, http.MethodPost, apiBase+"/token/"+url.PathEscape(tokenID)+"/key", nil, headers)
	if err != nil {
		return "", "", "", err
	}
	resolvedKey := firstNonEmptyString(keyPayload, "key")
	if resolvedKey == "" {
		return "", "", "", newAuthError("EXTERNAL_PROVIDER_KEY_NOT_FOUND", "NewAPI did not return the selected token key.", http.StatusUnprocessableEntity)
	}
	userMap := nestedMapOrSelf(loginPayload, "user")
	extUID := firstNonEmptyString(userMap, "id", "user_id")
	extName := firstNonEmptyString(userMap, "username", "email")
	if extName == "" {
		extName = identifier
	}
	return resolvedKey, extUID, extName, nil
}

func (s *Store) doExternalJSON(ctx context.Context, method, targetURL string, body any, headers map[string]string) (map[string]any, http.Header, error) {
	if err := validateOutboundURL(targetURL, s.allowPrivateURLs, true); err != nil {
		return nil, nil, err
	}
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, nil, err
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, targetURL, reader)
	if err != nil {
		return nil, nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, nil, newAuthError("EXTERNAL_PROVIDER_REQUEST_FAILED", err.Error(), http.StatusBadGateway)
	}
	defer resp.Body.Close()
	rawResp, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	var parsed map[string]any
	_ = json.Unmarshal(rawResp, &parsed)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, newAuthError("EXTERNAL_PROVIDER_REQUEST_FAILED", fmt.Sprintf("External provider returned HTTP %d.", resp.StatusCode), http.StatusBadGateway)
	}
	if codeVal, hasCode := parsed["code"]; hasCode {
		if num, ok := asInt64(codeVal); ok && num != 0 {
			msg, _ := parsed["message"].(string)
			if msg == "" {
				msg = "External provider rejected the request."
			}
			return nil, nil, newAuthError("EXTERNAL_PROVIDER_REQUEST_FAILED", msg, http.StatusBadGateway)
		}
		if b, ok := codeVal.(bool); ok && !b {
			return nil, nil, newAuthError("EXTERNAL_PROVIDER_REQUEST_FAILED", "External provider rejected the request.", http.StatusBadGateway)
		}
		if dataMap, ok := parsed["data"].(map[string]any); ok {
			return dataMap, resp.Header, nil
		}
	}
	if parsed == nil {
		parsed = map[string]any{}
	}
	return parsed, resp.Header, nil
}

// --- Platform Providers ---

type PlatformModelPrices struct {
	Image *int64 `json:"image"`
	Edit  *int64 `json:"edit"`
	Video *int64 `json:"video"`
}

type PlatformModelCapabilities struct {
	TextToImage     bool `json:"textToImage"`
	ImageEdit       bool `json:"imageEdit"`
	VideoGeneration bool `json:"videoGeneration"`
}

type PlatformModel struct {
	ID           string                    `json:"id"`
	Name         string                    `json:"name"`
	Enabled      bool                      `json:"enabled"`
	Available    bool                      `json:"available"`
	Supported    bool                      `json:"supported"`
	Prices       PlatformModelPrices       `json:"prices"`
	Capabilities PlatformModelCapabilities `json:"capabilities"`
}

type PublicPlatformProvider struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	ProviderID   string          `json:"providerId"`
	BaseURL      string          `json:"baseUrl"`
	Enabled      bool            `json:"enabled"`
	HasAPIKey    bool            `json:"hasApiKey"`
	Models       []PlatformModel `json:"models"`
	LastSyncedAt *string         `json:"lastSyncedAt"`
	CreatedAt    string          `json:"createdAt"`
	UpdatedAt    string          `json:"updatedAt"`
}

type PlatformCatalogProvider struct {
	ID         string          `json:"id"`
	Name       string          `json:"name"`
	ProviderID string          `json:"providerId"`
	Models     []PlatformModel `json:"models"`
}

type PlatformCatalog struct {
	CreditsEnabled bool                      `json:"creditsEnabled"`
	Providers      []PlatformCatalogProvider `json:"providers"`
}

type PlatformRuntime struct {
	APIKey                string
	GatewayBaseURL        string
	ProviderType          string
	ConnectionFingerprint string
	APIKeySource          string
	PlatformProviderID    string
	ProviderLabel         string
	CostAmount            int64
	CostUnit              int64
	CostQuantity          int
	Operation             string
}

func (s *Store) ListPlatformProviders() ([]PublicPlatformProvider, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`
		SELECT id, name, provider_id, base_url, enabled, secret_ciphertext, models_json, last_synced_at, created_at, updated_at
		FROM studio_platform_providers
		ORDER BY created_at, id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PublicPlatformProvider{}
	for rows.Next() {
		p, err := scanPlatformProvider(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, nil
}

func (s *Store) PlatformCatalog(creditsEnabled bool) (PlatformCatalog, error) {
	cat := PlatformCatalog{
		CreditsEnabled: creditsEnabled,
		Providers:      []PlatformCatalogProvider{},
	}
	if !creditsEnabled || !s.MasterKeyConfigured() {
		return cat, nil
	}
	providers, err := s.ListPlatformProviders()
	if err != nil {
		return cat, err
	}
	for _, p := range providers {
		if !p.Enabled || !p.HasAPIKey {
			continue
		}
		var usableModels []PlatformModel
		for _, m := range p.Models {
			if modelIsUsable(m) {
				usableModels = append(usableModels, m)
			}
		}
		if len(usableModels) > 0 {
			cat.Providers = append(cat.Providers, PlatformCatalogProvider{
				ID:         p.ID,
				Name:       p.Name,
				ProviderID: p.ProviderID,
				Models:     usableModels,
			})
		}
	}
	return cat, nil
}

func (s *Store) SavePlatformProvider(input map[string]any, existingID string) (PublicPlatformProvider, error) {
	if input == nil {
		return PublicPlatformProvider{}, newAuthError("INVALID_PLATFORM_PROVIDER", "INVALID_PLATFORM_PROVIDER", http.StatusBadRequest)
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	var oldRow *platformRow
	if existingID != "" {
		r, err := s.getPlatformRowLocked(existingID)
		if err != nil {
			return PublicPlatformProvider{}, err
		}
		oldRow = &r
	}
	if oldRow == nil {
		if en, ok := input["enabled"].(bool); ok && en {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DRAFT_REQUIRED", "PLATFORM_PROVIDER_DRAFT_REQUIRED", http.StatusBadRequest)
		}
	}

	providerIDRaw := "openai-compatible"
	if oldRow != nil {
		providerIDRaw = oldRow.providerID
	}
	if v, ok := input["providerId"]; ok {
		sVal, err := requiredPlatformText(v, 160)
		if err != nil {
			return PublicPlatformProvider{}, err
		}
		providerIDRaw = sVal
	}
	if !isAllowedProviderType(providerIDRaw) {
		return PublicPlatformProvider{}, newAuthError("INVALID_PROVIDER_TYPE", "INVALID_PROVIDER_TYPE", http.StatusBadRequest)
	}

	var name string
	if v, ok := input["name"]; ok {
		sVal, err := requiredPlatformText(v, 160)
		if err != nil {
			return PublicPlatformProvider{}, err
		}
		name = sVal
	} else if oldRow != nil {
		name = oldRow.name
	} else {
		return PublicPlatformProvider{}, newAuthError("INVALID_PLATFORM_PROVIDER", "INVALID_PLATFORM_PROVIDER", http.StatusBadRequest)
	}

	var baseURLRaw string
	if v, ok := input["baseUrl"]; ok {
		sVal, _ := v.(string)
		baseURLRaw = sVal
	} else if oldRow != nil {
		baseURLRaw = oldRow.baseURL
	}
	if err := validateOutboundURL(baseURLRaw, s.allowPrivateURLs, false); err != nil {
		return PublicPlatformProvider{}, err
	}
	baseURL := strings.TrimRight(strings.TrimSpace(baseURLRaw), "/")

	providerKey := newUUID()
	if oldRow != nil {
		providerKey = oldRow.id
	}
	cipherB64, ivB64, tagB64 := "", "", ""
	if oldRow != nil {
		cipherB64, ivB64, tagB64 = oldRow.ciphertext, oldRow.iv, oldRow.tag
	}
	var apiKey string
	if rawKey, hasKey := input["apiKey"]; hasKey {
		if rawKey == nil {
			cipherB64, ivB64, tagB64 = "", "", ""
		} else if ks, ok := rawKey.(string); ok && ks != "" {
			if !s.MasterKeyConfigured() {
				return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDERS_NOT_CONFIGURED", "PLATFORM_PROVIDERS_NOT_CONFIGURED", http.StatusServiceUnavailable)
			}
			cleanKey, err := requiredPlatformText(ks, 4000)
			if err != nil {
				return PublicPlatformProvider{}, err
			}
			apiKey = cleanKey
			cipherB64, ivB64, tagB64, err = EncryptSecret(s.masterKey, "platform", providerKey, apiKey, "")
			if err != nil {
				return PublicPlatformProvider{}, err
			}
		}
	}

	changedConn := oldRow != nil && (providerIDRaw != oldRow.providerID || baseURL != oldRow.baseURL || cipherB64 != oldRow.ciphertext)
	var models []PlatformModel
	if oldRow != nil && oldRow.modelsJSON != "" {
		_ = json.Unmarshal([]byte(oldRow.modelsJSON), &models)
	}
	if rawModels, hasModels := input["models"]; hasModels {
		parsed, err := normalizePlatformModels(rawModels, models)
		if err != nil {
			return PublicPlatformProvider{}, err
		}
		models = parsed
	}
	if models == nil {
		models = []PlatformModel{}
	}
	if changedConn {
		for i := range models {
			models[i].Available = false
		}
	}

	enabled := false
	if oldRow != nil && !changedConn {
		enabled = oldRow.enabled
	}
	if rawEn, hasEn := input["enabled"]; hasEn {
		b, ok := rawEn.(bool)
		if !ok {
			return PublicPlatformProvider{}, newAuthError("INVALID_PLATFORM_PROVIDER", "INVALID_PLATFORM_PROVIDER", http.StatusBadRequest)
		}
		enabled = b
	}
	if enabled {
		hasUsable := false
		for _, m := range models {
			caps := computeModelCapabilities(providerIDRaw, m.ID)
			m.Supported = caps.TextToImage || caps.ImageEdit || caps.VideoGeneration
			m.Capabilities = caps
			if modelIsUsable(m) {
				hasUsable = true
				break
			}
		}
		if !s.MasterKeyConfigured() || cipherB64 == "" || !hasUsable {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_NOT_READY", "PLATFORM_PROVIDER_NOT_READY", http.StatusConflict)
		}
	}

	if apiKey == "" && oldRow != nil && oldRow.ciphertext != "" && s.MasterKeyConfigured() {
		if dec, err := DecryptSecret(s.masterKey, oldRow.ciphertext, oldRow.iv, oldRow.tag, "platform", oldRow.id); err == nil {
			apiKey = dec.APIKey
		}
	}
	modelsBytes, _ := json.Marshal(models)
	if apiKey != "" && (strings.Contains(name, apiKey) || strings.Contains(baseURL, apiKey) || strings.Contains(string(modelsBytes), apiKey)) {
		return PublicPlatformProvider{}, newAuthError("PROVIDER_SECRET_IN_PUBLIC_CONFIG", "PROVIDER_SECRET_IN_PUBLIC_CONFIG", http.StatusBadRequest)
	}

	nowTS := s.now()
	createdAt := nowTS
	var lastSynced any = nil
	if oldRow != nil {
		createdAt = oldRow.createdAt
		if !changedConn && oldRow.lastSyncedAt.Valid {
			lastSynced = oldRow.lastSyncedAt.Int64
		}
	}
	enInt := 0
	if enabled {
		enInt = 1
	}

	_, err := s.db.Exec(`
		INSERT INTO studio_platform_providers
			(id, name, provider_id, base_url, enabled, secret_ciphertext, secret_iv, secret_tag, models_json, last_synced_at, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			name=excluded.name, provider_id=excluded.provider_id, base_url=excluded.base_url,
			enabled=excluded.enabled, secret_ciphertext=excluded.secret_ciphertext, secret_iv=excluded.secret_iv,
			secret_tag=excluded.secret_tag, models_json=excluded.models_json, last_synced_at=excluded.last_synced_at,
			revision=studio_platform_providers.revision+1, updated_at=excluded.updated_at
	`, providerKey, name, providerIDRaw, baseURL, enInt, cipherB64, ivB64, tagB64, string(modelsBytes), lastSynced, createdAt, nowTS)
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	saved, err := s.getPlatformRowLocked(providerKey)
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	return saved.toPublic(), nil
}

func (s *Store) RemovePlatformProvider(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.getPlatformRowLocked(id); err != nil {
		return err
	}
	_, err := s.db.Exec(`DELETE FROM studio_platform_providers WHERE id = ?`, id)
	return err
}

func (s *Store) SyncPlatformProvider(ctx context.Context, id string) (PublicPlatformProvider, error) {
	s.mu.Lock()
	row, err := s.getPlatformRowLocked(id)
	s.mu.Unlock()
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	if !s.MasterKeyConfigured() {
		return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDERS_NOT_CONFIGURED", "PLATFORM_PROVIDERS_NOT_CONFIGURED", http.StatusServiceUnavailable)
	}
	if row.ciphertext == "" {
		return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_KEY_REQUIRED", "PLATFORM_PROVIDER_KEY_REQUIRED", http.StatusConflict)
	}
	secret, err := DecryptSecret(s.masterKey, row.ciphertext, row.iv, row.tag, "platform", row.id)
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	apiKey := secret.APIKey
	base := platformGatewayURL(row.baseURL, row.providerID)

	var discovered []PlatformModel
	seen := map[string]bool{}
	pageToken := ""
	tokens := map[string]bool{}
	for page := 1; page <= 32; page++ {
		endpoint := base + "/models"
		if row.providerID == "gemini-compatible" {
			endpoint = base + "/v1beta/models"
		}
		if pageToken != "" {
			u, _ := url.Parse(endpoint)
			q := u.Query()
			q.Set("pageToken", pageToken)
			u.RawQuery = q.Encode()
			endpoint = u.String()
		}
		if err := validateOutboundURL(endpoint, s.allowPrivateURLs, true); err != nil {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DISCOVERY_FAILED", err.Error(), http.StatusBadGateway)
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DISCOVERY_FAILED", err.Error(), http.StatusBadGateway)
		}
		req.Header.Set("Authorization", "Bearer "+apiKey)
		if row.providerID == "gemini-compatible" {
			req.Header.Set("X-Goog-Api-Key", apiKey)
		}
		resp, err := s.httpClient.Do(req)
		if err != nil {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DISCOVERY_FAILED", err.Error(), http.StatusBadGateway)
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 2<<20+1))
		_ = resp.Body.Close()
		if readErr != nil || len(body) > 2<<20 || resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DISCOVERY_FAILED", "Model discovery failed.", http.StatusBadGateway)
		}

		var rawItems []any
		var nextToken string
		var obj map[string]any
		if err := json.Unmarshal(body, &obj); err == nil && obj != nil {
			if arr, ok := obj["data"].([]any); ok {
				rawItems = arr
			} else if arr, ok := obj["models"].([]any); ok {
				rawItems = arr
			}
			if nt, ok := obj["nextPageToken"].(string); ok && row.providerID == "gemini-compatible" {
				nextToken = nt
			}
		} else {
			var arr []any
			if err := json.Unmarshal(body, &arr); err == nil {
				rawItems = arr
			}
		}
		if rawItems == nil {
			return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DISCOVERY_FAILED", "Invalid discovery payload.", http.StatusBadGateway)
		}
		for _, item := range rawItems {
			var mID string
			switch x := item.(type) {
			case string:
				mID = x
			case map[string]any:
				if v, ok := x["id"].(string); ok && v != "" {
					mID = v
				} else if v, ok := x["name"].(string); ok {
					mID = v
				}
			}
			mID = strings.TrimPrefix(strings.TrimSpace(mID), "models/")
			if mID == "" || len(mID) > 160 || ctrlCharPattern.MatchString(mID) {
				continue
			}
			if apiKey != "" && strings.Contains(mID, apiKey) {
				continue
			}
			if !seen[mID] {
				seen[mID] = true
				discovered = append(discovered, PlatformModel{ID: mID, Name: mID, Prices: PlatformModelPrices{}})
			}
			if len(discovered) > maxPlatformModels {
				return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_DISCOVERY_FAILED", "Too many models discovered.", http.StatusBadGateway)
			}
		}
		if nextToken == "" || tokens[nextToken] {
			break
		}
		tokens[nextToken] = true
		pageToken = nextToken
	}

	var prevModels []PlatformModel
	_ = json.Unmarshal([]byte(row.modelsJSON), &prevModels)
	nextModels := make([]PlatformModel, 0, len(prevModels)+len(discovered))
	existingIDs := map[string]bool{}
	for _, old := range prevModels {
		old.Available = seen[old.ID]
		existingIDs[old.ID] = true
		nextModels = append(nextModels, old)
	}
	for _, d := range discovered {
		if !existingIDs[d.ID] {
			nextModels = append(nextModels, PlatformModel{
				ID:        d.ID,
				Name:      d.Name,
				Enabled:   false,
				Available: true,
				Prices:    PlatformModelPrices{},
			})
		}
	}
	if len(nextModels) > maxPlatformModels {
		return PublicPlatformProvider{}, newAuthError("INVALID_PLATFORM_MODELS", "INVALID_PLATFORM_MODELS", http.StatusBadRequest)
	}
	encoded, _ := json.Marshal(nextModels)
	nowTS := s.now()

	s.mu.Lock()
	res, err := s.db.Exec(`
		UPDATE studio_platform_providers SET models_json = ?, last_synced_at = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND revision = ?
	`, string(encoded), nowTS, nowTS, id, row.revision)
	if err != nil {
		s.mu.Unlock()
		return PublicPlatformProvider{}, err
	}
	affected, _ := res.RowsAffected()
	if affected != 1 {
		s.mu.Unlock()
		return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_CHANGED", "PLATFORM_PROVIDER_CHANGED", http.StatusConflict)
	}
	updated, err := s.getPlatformRowLocked(id)
	s.mu.Unlock()
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	return updated.toPublic(), nil
}

func (s *Store) PlatformProviderRuntime(platformProviderID, modelID, mode, route string, quantity int, creditsEnabled bool) (PlatformRuntime, error) {
	if !creditsEnabled {
		return PlatformRuntime{}, newAuthError("PLATFORM_CREDITS_DISABLED", "PLATFORM_CREDITS_DISABLED", http.StatusForbidden)
	}
	s.mu.Lock()
	row, err := s.getPlatformRowLocked(platformProviderID)
	s.mu.Unlock()
	if err != nil {
		return PlatformRuntime{}, err
	}
	if !row.enabled {
		return PlatformRuntime{}, newAuthError("PLATFORM_PROVIDER_DISABLED", "PLATFORM_PROVIDER_DISABLED", http.StatusForbidden)
	}
	if !s.MasterKeyConfigured() {
		return PlatformRuntime{}, newAuthError("PLATFORM_PROVIDERS_NOT_CONFIGURED", "PLATFORM_PROVIDERS_NOT_CONFIGURED", http.StatusServiceUnavailable)
	}
	if row.ciphertext == "" {
		return PlatformRuntime{}, newAuthError("PLATFORM_PROVIDER_KEY_REQUIRED", "PLATFORM_PROVIDER_KEY_REQUIRED", http.StatusConflict)
	}
	secret, err := DecryptSecret(s.masterKey, row.ciphertext, row.iv, row.tag, "platform", row.id)
	if err != nil {
		return PlatformRuntime{}, err
	}

	pub := row.toPublic()
	var model *PlatformModel
	for i := range pub.Models {
		if pub.Models[i].ID == modelID {
			model = &pub.Models[i]
			break
		}
	}
	if model == nil || !model.Enabled || !model.Available {
		return PlatformRuntime{}, newAuthError("PLATFORM_MODEL_UNAVAILABLE", "PLATFORM_MODEL_UNAVAILABLE", http.StatusBadRequest)
	}
	op := "image"
	if mode == "video" {
		op = "video"
	} else if mode == "edit" || mode == "mask" || route == "edits" {
		op = "edit"
	}
	var supported bool
	var unitPtr *int64
	switch op {
	case "video":
		supported = model.Capabilities.VideoGeneration
		unitPtr = model.Prices.Video
	case "edit":
		supported = model.Capabilities.ImageEdit
		unitPtr = model.Prices.Edit
	default:
		supported = model.Capabilities.TextToImage
		unitPtr = model.Prices.Image
	}
	if !supported {
		return PlatformRuntime{}, newAuthError("MODEL_INVOCATION_NOT_VERIFIED", "MODEL_INVOCATION_NOT_VERIFIED", http.StatusBadRequest)
	}
	if unitPtr == nil {
		return PlatformRuntime{}, newAuthError("PLATFORM_MODEL_OPERATION_UNPRICED", "PLATFORM_MODEL_OPERATION_UNPRICED", http.StatusBadRequest)
	}
	maxQ := 4
	if op == "video" {
		maxQ = 1
	}
	if quantity < 1 || quantity > maxQ {
		return PlatformRuntime{}, newAuthError("INVALID_GENERATION_COUNT", "INVALID_GENERATION_COUNT", http.StatusBadRequest)
	}
	fpRaw, _ := json.Marshal([]string{row.baseURL, row.providerID, row.ciphertext})
	fpSum := sha256.Sum256(fpRaw)
	return PlatformRuntime{
		APIKey:                secret.APIKey,
		GatewayBaseURL:        platformGatewayURL(row.baseURL, row.providerID),
		ProviderType:          row.providerID,
		ConnectionFingerprint: hex.EncodeToString(fpSum[:]),
		APIKeySource:          "platform",
		PlatformProviderID:    row.id,
		ProviderLabel:         row.name,
		CostAmount:            (*unitPtr) * int64(quantity),
		CostUnit:              *unitPtr,
		CostQuantity:          quantity,
		Operation:             op,
	}, nil
}

type platformRow struct {
	id           string
	name         string
	providerID   string
	baseURL      string
	enabled      bool
	ciphertext   string
	iv           string
	tag          string
	modelsJSON   string
	lastSyncedAt sql.NullInt64
	revision     int64
	createdAt    int64
	updatedAt    int64
}

func (r platformRow) toPublic() PublicPlatformProvider {
	var models []PlatformModel
	_ = json.Unmarshal([]byte(r.modelsJSON), &models)
	for i := range models {
		caps := computeModelCapabilities(r.providerID, models[i].ID)
		models[i].Capabilities = caps
		models[i].Supported = caps.TextToImage || caps.ImageEdit || caps.VideoGeneration
	}
	if models == nil {
		models = []PlatformModel{}
	}
	var lastSynced *string
	if r.lastSyncedAt.Valid {
		v := toISO(r.lastSyncedAt.Int64)
		lastSynced = &v
	}
	return PublicPlatformProvider{
		ID:           r.id,
		Name:         r.name,
		ProviderID:   r.providerID,
		BaseURL:      r.baseURL,
		Enabled:      r.enabled,
		HasAPIKey:    r.ciphertext != "",
		Models:       models,
		LastSyncedAt: lastSynced,
		CreatedAt:    toISO(r.createdAt),
		UpdatedAt:    toISO(r.updatedAt),
	}
}

func (s *Store) getPlatformRowLocked(id string) (platformRow, error) {
	var r platformRow
	var enInt int
	err := s.db.QueryRow(`
		SELECT id, name, provider_id, base_url, enabled, secret_ciphertext, secret_iv, secret_tag, models_json, last_synced_at, revision, created_at, updated_at
		FROM studio_platform_providers WHERE id = ?
	`, id).Scan(
		&r.id, &r.name, &r.providerID, &r.baseURL, &enInt,
		&r.ciphertext, &r.iv, &r.tag, &r.modelsJSON,
		&r.lastSyncedAt, &r.revision, &r.createdAt, &r.updatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return platformRow{}, newAuthError("PLATFORM_PROVIDER_NOT_FOUND", "PLATFORM_PROVIDER_NOT_FOUND", http.StatusNotFound)
	}
	if err != nil {
		return platformRow{}, err
	}
	r.enabled = enInt != 0
	return r, nil
}

func scanPlatformProvider(s rowScanner) (PublicPlatformProvider, error) {
	var r platformRow
	var enInt int
	err := s.Scan(&r.id, &r.name, &r.providerID, &r.baseURL, &enInt, &r.ciphertext, &r.modelsJSON, &r.lastSyncedAt, &r.createdAt, &r.updatedAt)
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	r.enabled = enInt != 0
	return r.toPublic(), nil
}

func scanPublicConnection(s rowScanner) (PublicProviderConnection, error) {
	var c PublicProviderConnection
	var activeInt int
	var lastChecked sql.NullInt64
	var createdAt, updatedAt int64
	err := s.Scan(
		&c.ID, &c.ProviderType, &c.BaseURL, &c.ExternalUserID, &c.ExternalUsername,
		&activeInt, &lastChecked, &c.LastError, &createdAt, &updatedAt,
	)
	if err != nil {
		return PublicProviderConnection{}, err
	}
	c.Active = activeInt != 0
	c.CredentialConfigured = true
	if lastChecked.Valid {
		v := toISO(lastChecked.Int64)
		c.LastCheckedAt = &v
	}
	c.CreatedAt = toISO(createdAt)
	c.UpdatedAt = toISO(updatedAt)
	return c, nil
}

func normalizeConnectionURL(raw, providerType string, allowPrivate bool) (origin, apiBase, gatewayBase string, err error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Host == "" {
		return "", "", "", newAuthError("INVALID_PROVIDER_URL", "Provider URL is invalid.", http.StatusBadRequest)
	}
	if !allowPrivate && IsPrivateHost(u.Hostname()) {
		return "", "", "", newAuthError("INVALID_PROVIDER_URL", "Provider URL must be a public http(s) endpoint.", http.StatusBadRequest)
	}
	origin = u.Scheme + "://" + u.Host
	rootPath := strings.TrimRight(apiSuffixPattern.ReplaceAllString(u.Path, ""), "/")
	root := origin + rootPath
	if root == "" {
		root = origin
	}
	apiSuffix := "/api"
	if providerType == "sub2api-compatible" {
		apiSuffix = "/api/v1"
	}
	apiBase = strings.TrimRight(root+apiSuffix, "/")
	gatewayBase = strings.TrimRight(root+"/v1", "/")
	return origin, apiBase, gatewayBase, nil
}

func validateOutboundURL(raw string, allowPrivate, allowQuery bool) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.Fragment != "" || (!allowQuery && u.RawQuery != "") {
		return newAuthError("INVALID_PROVIDER_URL", "INVALID_PROVIDER_URL", http.StatusBadRequest)
	}
	if !allowPrivate && IsPrivateHost(u.Hostname()) {
		return newAuthError("INVALID_PROVIDER_URL", "INVALID_PROVIDER_URL", http.StatusBadRequest)
	}
	return nil
}

func IsPrivateHost(hostname string) bool {
	h := strings.TrimSuffix(strings.Trim(strings.ToLower(strings.TrimSpace(hostname)), "[]"), ".")
	if h == "" {
		return true
	}
	if addr, err := netip.ParseAddr(h); err == nil {
		return addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() || addr.IsMulticast() || addr.IsUnspecified()
	}
	if !strings.Contains(h, ".") || h == "localhost" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".local") || strings.HasSuffix(h, ".internal") || strings.HasSuffix(h, ".home") || strings.HasSuffix(h, ".lan") || h == "metadata.google.internal" {
		return true
	}
	return false
}

func NewSafeHTTPClient(allowPrivate bool, timeout time.Duration) *http.Client {
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	tr := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			if allowPrivate {
				return dialer.DialContext(ctx, network, addr)
			}
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			if ip, err := netip.ParseAddr(host); err == nil {
				if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
					return nil, newAuthError("INVALID_PROVIDER_URL", "Blocked private IP address.", http.StatusBadRequest)
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			}
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if err != nil || len(ips) == 0 {
				return nil, newAuthError("INVALID_PROVIDER_URL", "DNS lookup failed.", http.StatusBadGateway)
			}
			for _, ip := range ips {
				if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
					return nil, newAuthError("INVALID_PROVIDER_URL", "DNS resolved to private IP address.", http.StatusBadRequest)
				}
			}
			return dialer.DialContext(ctx, network, net.JoinHostPort(ips[0].String(), port))
		},
	}
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: tr,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func computeModelCapabilities(providerID, modelID string) PlatformModelCapabilities {
	textToImg := ResolveInvocationCompat(providerID, modelID, "image").Status == "verified"
	lower := strings.ToLower(modelID)
	edit := textToImg && !strings.Contains(lower, "dall-e-3") && !strings.Contains(lower, "dall_e_3")
	video := ResolveInvocationCompat(providerID, modelID, "video").Status == "verified"
	return PlatformModelCapabilities{
		TextToImage:     textToImg,
		ImageEdit:       edit,
		VideoGeneration: video,
	}
}

// ResolveInvocationCompat wraps provider.ResolveInvocation with full video-compatible support matching providerProfiles.js.
func ResolveInvocationCompat(providerType, modelID, mode string) provider.InvocationDecision {
	pt := strings.ToLower(strings.TrimSpace(providerType))
	m := strings.ToLower(strings.TrimSpace(modelID))
	if pt == "video-compatible" {
		if mode == "image" {
			if strings.Contains(m, "grok") && strings.Contains(m, "image") {
				return provider.InvocationDecision{Status: "verified", Adapter: provider.AdapterXAIImages}
			}
			return provider.ResolveInvocation("openai-compatible", modelID, "image", nil)
		}
		if mode == "video" {
			if strings.Contains(m, "grok") && strings.Contains(m, "video") {
				return provider.InvocationDecision{Status: "verified", Adapter: provider.AdapterXAIVideos}
			}
			if strings.Contains(m, "sora") {
				return provider.InvocationDecision{Status: "verified", Adapter: provider.AdapterOpenAIVideos}
			}
			return provider.ResolveInvocation("newapi-compatible", modelID, "video", nil)
		}
	}
	return provider.ResolveInvocation(pt, modelID, mode, nil)
}

func modelIsUsable(m PlatformModel) bool {
	return m.Enabled && m.Available && m.Supported &&
		((m.Capabilities.TextToImage && m.Prices.Image != nil) ||
			(m.Capabilities.ImageEdit && m.Prices.Edit != nil) ||
			(m.Capabilities.VideoGeneration && m.Prices.Video != nil))
}

func platformGatewayURL(baseURL, providerID string) string {
	b := strings.TrimRight(baseURL, "/")
	if providerID == "gemini-compatible" {
		return geminiVerTailPattern.ReplaceAllString(b, "")
	}
	if strings.HasSuffix(b, "/v1") {
		return b
	}
	return b + "/v1"
}

func isAllowedProviderType(v string) bool {
	switch v {
	case "openai-compatible", "newapi-compatible", "sub2api-compatible", "gemini-compatible", "xai-compatible", "video-compatible":
		return true
	default:
		return false
	}
}

func requiredPlatformText(v any, maxLen int) (string, error) {
	s, ok := v.(string)
	if !ok {
		return "", newAuthError("INVALID_PLATFORM_PROVIDER", "INVALID_PLATFORM_PROVIDER", http.StatusBadRequest)
	}
	trimmed := strings.TrimSpace(s)
	if trimmed == "" || len(trimmed) > maxLen || ctrlCharPattern.MatchString(trimmed) {
		return "", newAuthError("INVALID_PLATFORM_PROVIDER", "INVALID_PLATFORM_PROVIDER", http.StatusBadRequest)
	}
	return trimmed, nil
}

func normalizePlatformModels(raw any, previous []PlatformModel) ([]PlatformModel, error) {
	arr, ok := raw.([]any)
	if !ok || len(arr) > maxPlatformModels {
		return nil, newAuthError("INVALID_PLATFORM_MODELS", "INVALID_PLATFORM_MODELS", http.StatusBadRequest)
	}
	prevByID := map[string]PlatformModel{}
	for _, m := range previous {
		prevByID[m.ID] = m
	}
	seen := map[string]bool{}
	out := make([]PlatformModel, 0, len(arr))
	for _, entry := range arr {
		m, ok := entry.(map[string]any)
		if !ok {
			return nil, newAuthError("INVALID_PLATFORM_MODELS", "INVALID_PLATFORM_MODELS", http.StatusBadRequest)
		}
		id, err := requiredPlatformText(m["id"], 160)
		if err != nil {
			return nil, err
		}
		if seen[id] {
			return nil, newAuthError("DUPLICATE_PLATFORM_MODEL", "DUPLICATE_PLATFORM_MODEL", http.StatusBadRequest)
		}
		seen[id] = true
		old, hasOld := prevByID[id]
		name := id
		if hasOld && old.Name != "" {
			name = old.Name
		}
		if rawName, ok := m["name"]; ok && rawName != nil {
			name, err = requiredPlatformText(rawName, 160)
			if err != nil {
				return nil, err
			}
		}
		enabled := false
		if rawEn, ok := m["enabled"]; ok {
			b, ok := rawEn.(bool)
			if !ok {
				return nil, newAuthError("INVALID_PLATFORM_PROVIDER", "INVALID_PLATFORM_PROVIDER", http.StatusBadRequest)
			}
			enabled = b
		}
		var prices PlatformModelPrices
		if rawPrices, hasP := m["prices"]; hasP && rawPrices != nil {
			pm, ok := rawPrices.(map[string]any)
			if !ok {
				return nil, newAuthError("INVALID_PLATFORM_MODEL_PRICE", "INVALID_PLATFORM_MODEL_PRICE", http.StatusBadRequest)
			}
			if prices.Image, err = parseNullablePrice(pm["image"]); err != nil {
				return nil, err
			}
			if prices.Edit, err = parseNullablePrice(pm["edit"]); err != nil {
				return nil, err
			}
			if prices.Video, err = parseNullablePrice(pm["video"]); err != nil {
				return nil, err
			}
		}
		available := false
		if hasOld {
			available = old.Available
		}
		out = append(out, PlatformModel{
			ID:        id,
			Name:      name,
			Enabled:   enabled,
			Available: available,
			Prices:    prices,
		})
	}
	return out, nil
}

func parseNullablePrice(v any) (*int64, error) {
	if v == nil {
		return nil, nil
	}
	n, ok := asInt64(v)
	if !ok || n < 0 || n > maxPlatformPrice {
		return nil, newAuthError("INVALID_PLATFORM_MODEL_PRICE", "INVALID_PLATFORM_MODEL_PRICE", http.StatusBadRequest)
	}
	return &n, nil
}

func extractListItems(payload map[string]any) []map[string]any {
	for _, key := range []string{"items", "list", "tokens", "keys", "data"} {
		if arr, ok := payload[key].([]any); ok {
			out := make([]map[string]any, 0, len(arr))
			for _, v := range arr {
				if m, ok := v.(map[string]any); ok {
					out = append(out, m)
				}
			}
			return out
		}
	}
	return nil
}

func nestedMapOrSelf(m map[string]any, key string) map[string]any {
	if inner, ok := m[key].(map[string]any); ok {
		return inner
	}
	if data, ok := m["data"].(map[string]any); ok {
		if inner, ok := data[key].(map[string]any); ok {
			return inner
		}
		return data
	}
	return m
}

func firstNonEmptyString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			s := strings.TrimSpace(fmt.Sprint(v))
			if s != "" && s != "<nil>" {
				return s
			}
		}
	}
	if data, ok := m["data"].(map[string]any); ok {
		for _, k := range keys {
			if v, ok := data[k]; ok && v != nil {
				s := strings.TrimSpace(fmt.Sprint(v))
				if s != "" && s != "<nil>" {
					return s
				}
			}
		}
	}
	return ""
}

func truthy(v any) bool {
	if b, ok := v.(bool); ok {
		return b
	}
	if data, ok := v.(map[string]any); ok {
		return truthy(data["requires_2fa"])
	}
	return false
}
