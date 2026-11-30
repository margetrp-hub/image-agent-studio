package sqliteauth

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/secrets"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	maxPlatformModels = 2000
	maxPlatformPrice  = 10_000_000
)

var (
	ctrlCharPattern      = regexp.MustCompile(`[\x00-\x1f\x7f]`)
	apiSuffixPattern     = regexp.MustCompile(`(?i)/(?:api/v1|api|v1)/?$`)
	geminiVerTailPattern = regexp.MustCompile(`(?i)/v1(?:beta)?$`)
)

type PublicProviderConnection struct {
	ID                   string  `json:"id"`
	ProviderType         string  `json:"providerType"`
	BaseURL              string  `json:"baseUrl"`
	ExternalUserID       string  `json:"externalUserId"`
	ExternalUsername     string  `json:"externalUsername"`
	Active               bool    `json:"active"`
	CredentialConfigured bool    `json:"credentialConfigured"`
	LastCheckedAt        *string `json:"lastCheckedAt"`
	LastError            string  `json:"lastError"`
	CreatedAt            string  `json:"createdAt"`
	UpdatedAt            string  `json:"updatedAt"`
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
	return secrets.ParseMasterKey(raw)
}

// EncryptSecret encodes a payload with AES-256-GCM matching Node crypto's detached tag format.
func EncryptSecret(key []byte, ownerID, connectionID, apiKey, gatewayBaseURL string) (ciphertextB64, ivB64, tagB64 string, err error) {
	if len(key) != secrets.KeySize {
		return "", "", "", newAuthError("PROVIDER_CONNECTIONS_NOT_CONFIGURED", "Provider connections require STUDIO_MASTER_KEY.", http.StatusServiceUnavailable)
	}
	payload, err := json.Marshal(secretPayload{
		OwnerID:        ownerID,
		ConnectionID:   connectionID,
		APIKey:         apiKey,
		GatewayBaseURL: gatewayBaseURL,
	})
	if err != nil {
		return "", "", "", err
	}
	aad := []byte(ownerID + ":" + connectionID)
	cipherBytes, iv, tagBytes, err := secrets.EncryptDetachedGCM(key, payload, aad)
	if err != nil {
		return "", "", "", err
	}
	return base64.StdEncoding.EncodeToString(cipherBytes),
		base64.StdEncoding.EncodeToString(iv),
		base64.StdEncoding.EncodeToString(tagBytes),
		nil
}

// DecryptSecret decodes an AES-256-GCM payload with detached auth tag matching Node standaloneProviderConnections.js.
func DecryptSecret(key []byte, ciphertextB64, ivB64, tagB64, ownerID, connectionID string) (secretPayload, error) {
	if len(key) != secrets.KeySize {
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
	aad := []byte(ownerID + ":" + connectionID)
	plain, err := secrets.DecryptDetachedGCM(key, ciphertext, iv, tag, aad)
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
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	rows, err := s.reader().Query(`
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
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) GetProviderConnection(userID, connectionID string) (*PublicProviderConnection, error) {
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	row := s.reader().QueryRow(`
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
	if err := s.lockRead(); err != nil {
		return ProviderConnectionRuntime{}, err
	}
	var id, pType, cipherText, iv, tag string
	err := s.reader().QueryRow(`
		SELECT id, provider_type, secret_ciphertext, secret_iv, secret_tag
		FROM studio_provider_connections
		WHERE user_id = ? AND id = ? AND active = 1
	`, userID, connectionID).Scan(&id, &pType, &cipherText, &iv, &tag)
	s.unlockRead()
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

	if err := s.lockWrite(); err != nil {
		return PublicProviderConnection{}, err
	}
	_, err = s.db.Exec(`
		INSERT INTO studio_provider_connections
			(id, user_id, provider_type, base_url, external_user_id, external_username,
			 secret_ciphertext, secret_iv, secret_tag, active, last_checked_at, last_error, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '', ?, ?)
	`, connID, ownerID, pType, origin, extUserID, extUsername, cipherB64, ivB64, tagB64, nowTS, nowTS, nowTS)
	s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return err
	}
	res, err := s.db.Exec(`DELETE FROM studio_provider_connections WHERE user_id = ? AND id = ?`, userID, connectionID)
	s.unlockWrite()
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
	if err := s.lockWrite(); err == nil {
		_, _ = s.db.Exec(`UPDATE studio_provider_connections SET last_checked_at = ?, last_error = '', updated_at = ? WHERE id = ? AND user_id = ?`,
			nowTS, nowTS, connectionID, userID)
		s.unlockWrite()
	}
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
	var cookiePairs []string
	for _, rawCookie := range respHeaders.Values("Set-Cookie") {
		pair := strings.TrimSpace(strings.SplitN(rawCookie, ";", 2)[0])
		if pair != "" {
			cookiePairs = append(cookiePairs, pair)
		}
	}
	if len(cookiePairs) == 0 {
		if fallbackRaw := firstNonEmptyString(loginPayload, "cookie"); fallbackRaw != "" {
			cookiePairs = parseFallbackCookiePairs(fallbackRaw)
		}
	}
	cookie := strings.Join(cookiePairs, "; ")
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
	if err := netguard.ValidateOutboundURL(raw, allowPrivate, allowQuery); err != nil {
		return newAuthError("INVALID_PROVIDER_URL", "INVALID_PROVIDER_URL", http.StatusBadRequest)
	}
	return nil
}

func IsPrivateHost(hostname string) bool {
	return netguard.IsPrivateHost(hostname)
}

func NewSafeHTTPClient(allowPrivate bool, timeout time.Duration) *http.Client {
	return netguard.NewSafeHTTPClient(allowPrivate, timeout)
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
	return ResolveInvocationCompatWithMeta(providerType, modelID, mode, nil)
}

// ResolveInvocationCompatWithMeta evaluates both model identifier and upstream metadata tags.
func ResolveInvocationCompatWithMeta(providerType, modelID, mode string, meta map[string]any) provider.InvocationDecision {
	pt := strings.ToLower(strings.TrimSpace(providerType))
	m := strings.ToLower(strings.TrimSpace(modelID))
	if pt == "video-compatible" {
		if mode == "image" {
			if strings.Contains(m, "grok") && strings.Contains(m, "image") {
				return provider.InvocationDecision{Status: "verified", Adapter: provider.AdapterXAIImages}
			}
			return provider.ResolveInvocation("openai-compatible", modelID, "image", meta)
		}
		if mode == "video" {
			if strings.Contains(m, "grok") && strings.Contains(m, "video") {
				return provider.InvocationDecision{Status: "verified", Adapter: provider.AdapterXAIVideos}
			}
			if strings.Contains(m, "sora") {
				return provider.InvocationDecision{Status: "verified", Adapter: provider.AdapterOpenAIVideos}
			}
			return provider.ResolveInvocation("newapi-compatible", modelID, "video", meta)
		}
	}
	return provider.ResolveInvocation(pt, modelID, mode, meta)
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

func splitFallbackSetCookies(raw string) []string {
	var parts []string
	start := 0
	for i := 0; i < len(raw); i++ {
		if raw[i] != ',' {
			continue
		}
		rest := strings.TrimSpace(raw[i+1:])
		semi := strings.IndexByte(rest, ';')
		head := rest
		if semi >= 0 {
			head = rest[:semi]
		}
		eq := strings.IndexByte(head, '=')
		if eq > 0 && !strings.ContainsAny(head[:eq], " \t\r\n,;") {
			parts = append(parts, raw[start:i])
			start = i + 1
		}
	}
	parts = append(parts, raw[start:])
	return parts
}

func parseFallbackCookiePairs(raw string) []string {
	var pairs []string
	for _, entry := range splitFallbackSetCookies(raw) {
		segments := strings.Split(entry, ";")
		for idx, seg := range segments {
			trimmed := strings.TrimSpace(seg)
			if trimmed == "" {
				continue
			}
			eq := strings.IndexByte(trimmed, '=')
			if eq <= 0 {
				continue
			}
			name := strings.TrimSpace(trimmed[:eq])
			if strings.ContainsAny(name, " \t\r\n,;") {
				continue
			}
			if idx > 0 {
				switch strings.ToLower(name) {
				case "path", "domain", "expires", "max-age", "samesite", "priority", "httponly", "secure", "partitioned":
					continue
				}
			}
			pairs = append(pairs, trimmed)
		}
	}
	return pairs
}
