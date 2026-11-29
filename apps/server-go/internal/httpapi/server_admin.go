package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/providerconnections"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

func (s *Server) handleProviderConnectionModels(w http.ResponseWriter, r *http.Request, connection providerconnections.Connection) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	if s.vault == nil {
		writeJSON(w, http.StatusFailedDependency, map[string]any{"ok": false, "error": "PROVIDER_ENCRYPTION_NOT_CONFIGURED"})
		return
	}
	credentials, err := providerconnections.Open(s.vault, connection)
	if err != nil {
		writeError(w, err)
		return
	}
	token := credentials.APIKey
	if token == "" {
		token = credentials.AccessToken
	}
	endpoint := providerModelsEndpoint(store.ProviderLink{
		ProviderType: connection.ProviderType,
		BaseURL:      connection.BaseURL,
		ModelBaseURL: connection.ModelBaseURL,
	})
	client, err := newPersonalProviderHTTPClient(r.Context(), endpoint, s.cfg.AllowPrivateProviderURLs)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "PROVIDER_URL_NOT_ALLOWED"})
		return
	}
	models, upstreamStatus, upstreamBody, err := fetchProviderModels(r.Context(), endpoint, connection.ProviderType, token, client)
	if err != nil {
		if upstreamStatus != 0 {
			writeJSON(w, http.StatusBadGateway, map[string]any{
				"ok": false, "error": "PROVIDER_MODELS_UPSTREAM_FAILED", "upstreamStatus": upstreamStatus,
				"upstreamBody": trimForClient(upstreamBody, 1200),
			})
			return
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "PROVIDER_MODELS_REQUEST_FAILED"})
		return
	}
	models = provider.AnnotateModels(connection.ProviderType, models)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "connection": providerconnections.Public(connection), "models": models,
		"count": len(models), "syncedAt": time.Now().UTC().Format(time.RFC3339),
	})
}

func fetchProviderModels(parent context.Context, endpoint, providerType, token string, client *http.Client) ([]map[string]any, int, string, error) {
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" || token == "" {
		return nil, 0, "", errors.New("provider model configuration invalid")
	}
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, "", err
	}
	req.Header.Set("Accept", "application/json")
	setProviderAuthHeaders(req.Header, providerType, token)
	if client == nil {
		client = netguard.NewSafeHTTPClient(false, 20*time.Second)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, 0, "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, resp.StatusCode, string(body), errors.New("provider models upstream failed")
	}
	models, err := parseProviderModels(body)
	return models, 0, "", err
}

func (s *Server) handleProviderModels(w http.ResponseWriter, r *http.Request, providerPath string) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}

	providerID, modelsPath, ok := strings.Cut(providerPath, "/")
	if !ok || modelsPath != "models" || strings.Contains(providerID, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "NOT_FOUND"})
		return
	}
	link, found, err := s.store.GetProviderLinkForUser(user, providerID)
	if err != nil {
		writeError(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]any{"ok": false, "error": "PROVIDER_NOT_FOUND"})
		return
	}

	endpoint := providerModelsEndpoint(link)
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "PROVIDER_MODEL_BASE_URL_REQUIRED"})
		return
	}
	if err := netguard.ValidateOutboundURL(endpoint, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "PROVIDER_URL_NOT_ALLOWED"})
		return
	}
	token := providerAuthToken(link)
	if token == "" {
		writeJSON(w, http.StatusFailedDependency, map[string]any{"ok": false, "error": "PROVIDER_SECRET_NOT_CONFIGURED"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "PROVIDER_MODELS_REQUEST_FAILED"})
		return
	}
	req.Header.Set("Accept", "application/json")
	setProviderAuthHeaders(req.Header, link.ProviderType, token)

	safeClient := netguard.NewSafeHTTPClient(s.cfg.AllowPrivateProviderURLs, 20*time.Second)
	resp, err := safeClient.Do(req)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "PROVIDER_MODELS_REQUEST_FAILED"})
		return
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "PROVIDER_MODELS_READ_FAILED"})
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":             false,
			"error":          "PROVIDER_MODELS_UPSTREAM_FAILED",
			"upstreamStatus": resp.StatusCode,
			"upstreamBody":   trimForClient(string(body), 1200),
		})
		return
	}

	models, err := parseProviderModels(body)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "PROVIDER_MODELS_BAD_RESPONSE"})
		return
	}
	models = provider.AnnotateModels(link.ProviderType, models)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"provider": store.PublicProvider(link),
		"models":   models,
		"count":    len(models),
		"syncedAt": time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleAdminUsers(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		users, err := s.store.ListUsers()
		if err != nil {
			writeError(w, err)
			return
		}
		publicUsers := make([]store.PublicUser, 0, len(users))
		for _, user := range users {
			publicUsers = append(publicUsers, store.Public(user))
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "users": publicUsers})
	case http.MethodPost:
		var body struct {
			Email       string `json:"email"`
			Password    string `json:"password"`
			DisplayName string `json:"displayName"`
			Role        string `json:"role"`
		}
		if !decodeJSON(w, r, &body) {
			return
		}
		user, err := s.store.CreateUser(body.Email, body.Password, body.DisplayName, body.Role)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "user": store.Public(user)})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func (s *Server) handleAdminUser(w http.ResponseWriter, r *http.Request, id string) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	if r.Method != http.MethodPatch {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
		return
	}
	var patch map[string]any
	if !decodeJSON(w, r, &patch) {
		return
	}
	user, err := s.store.UpdateUser(id, patch)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": store.Public(user)})
}

func (s *Server) handleAdminProviderLinks(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		links, err := s.store.ListProviderLinks()
		if err != nil {
			writeError(w, err)
			return
		}
		publicLinks := make([]store.PublicProviderLink, 0, len(links))
		for _, link := range links {
			publicLinks = append(publicLinks, store.PublicProvider(link))
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "providerLinks": publicLinks})
	case http.MethodPost:
		var body store.ProviderLink
		if !decodeJSON(w, r, &body) {
			return
		}
		link, err := s.store.UpsertProviderLink(body)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "providerLink": store.PublicProvider(link)})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "METHOD_NOT_ALLOWED"})
	}
}

func providerModelsEndpoint(link store.ProviderLink) string {
	base := strings.TrimRight(link.ModelBaseURL, "/")
	if base == "" {
		base = strings.TrimRight(link.BaseURL, "/")
	}
	if base == "" {
		return ""
	}
	if strings.EqualFold(strings.TrimSpace(link.ProviderType), "gemini-compatible") {
		if strings.HasSuffix(base, "/models") {
			return base
		}
		if strings.HasSuffix(base, "/v1beta") {
			return base + "/models"
		}
		base = strings.TrimSuffix(base, "/v1")
		return base + "/v1beta/models"
	}
	if strings.HasSuffix(base, "/models") {
		return base
	}
	return base + "/models"
}

func setProviderAuthHeaders(headers http.Header, providerType, token string) {
	headers.Set("Authorization", "Bearer "+token)
	if strings.EqualFold(strings.TrimSpace(providerType), "gemini-compatible") {
		headers.Set("X-Goog-Api-Key", token)
	}
}

func providerAuthToken(link store.ProviderLink) string {
	for _, key := range []string{link.SecretEnv, link.AccessTokenEnv} {
		if value := strings.TrimSpace(key); value != "" {
			if token := strings.TrimSpace(getenv(value)); token != "" {
				return token
			}
		}
	}
	return ""
}

func parseProviderModels(body []byte) ([]map[string]any, error) {
	var payload struct {
		Data   []map[string]any `json:"data"`
		Models []map[string]any `json:"models"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	sources := payload.Data
	if len(sources) == 0 {
		sources = payload.Models
	}
	models := make([]map[string]any, 0, len(sources))
	for _, item := range sources {
		id, _ := item["id"].(string)
		if strings.TrimSpace(id) == "" {
			if name, ok := item["name"].(string); ok {
				id = strings.TrimPrefix(name, "models/")
			}
		}
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		model := map[string]any{"id": id}
		for _, key := range []string{
			"name", "label", "model", "object", "type", "category", "mode", "modality", "endpoint",
			"capabilities", "capability", "features", "supported_generation_types", "supportedGenerationTypes", "supportedGenerationMethods", "created",
		} {
			if value, ok := item[key]; ok {
				model[key] = value
			}
		}
		if value, ok := item["owned_by"]; ok {
			model["ownedBy"] = value
		}
		models = append(models, model)
	}
	return models, nil
}

var (
	clientBearerPattern = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._\-/+=]{8,}`)
	clientKeyPattern    = regexp.MustCompile(`\b(?:sk|rk|pk)-[A-Za-z0-9._\-]{12,}\b`)
	clientGooglePattern = regexp.MustCompile(`\bAIza[0-9A-Za-z\-_]{20,}\b`)
	clientQueryPattern  = regexp.MustCompile(`([?&](?:key|api_key|token|secret)=)[^&\s"']+`)
)

func sanitizeClientText(value string) string {
	s := clientBearerPattern.ReplaceAllString(value, "Bearer [redacted]")
	s = clientKeyPattern.ReplaceAllString(s, "[redacted]")
	s = clientGooglePattern.ReplaceAllString(s, "[redacted]")
	return clientQueryPattern.ReplaceAllString(s, "${1}[redacted]")
}

func trimForClient(value string, limit int) string {
	value = sanitizeClientText(strings.TrimSpace(value))
	if limit <= 0 || len(value) <= limit {
		return value
	}
	return value[:limit]
}

var getenv = os.Getenv

func (s *Server) requireAdmin(w http.ResponseWriter, r *http.Request) (store.PublicUser, bool) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return store.PublicUser{}, false
	}
	if user.Role != store.RoleAdmin {
		writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "ADMIN_REQUIRED"})
		return store.PublicUser{}, false
	}
	return user, true
}

func (s *Server) requireUser(w http.ResponseWriter, r *http.Request) (store.PublicUser, bool) {
	user, ok, err := s.store.Authenticate(bearerToken(r))
	if err != nil {
		writeError(w, err)
		return store.PublicUser{}, false
	}
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "AUTH_REQUIRED"})
		return store.PublicUser{}, false
	}
	return user, true
}

func (s *Server) applyCORS(w http.ResponseWriter, r *http.Request) bool {
	origin := strings.TrimRight(r.Header.Get("Origin"), "/")
	if origin == "" {
		return true
	}
	allowed := false
	for _, candidate := range s.cfg.AllowedOrigins {
		if origin == candidate {
			allowed = true
			break
		}
	}
	if !allowed {
		if u, err := url.Parse(origin); err == nil && r.Host != "" {
			reqScheme := "http"
			if r.TLS != nil {
				reqScheme = "https"
			} else if s.isTrustedProxy(s.requestRemoteIP(r)) && strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
				reqScheme = "https"
			}
			if strings.EqualFold(u.Scheme, reqScheme) && strings.EqualFold(u.Host, r.Host) {
				allowed = true
			}
		}
	}
	if !allowed {
		return false
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Studio-Bootstrap-Token")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
	return true
}

func decodeJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	return decodeJSONWithLimit(w, r, target, 2<<20)
}

func decodeJSONWithLimit(w http.ResponseWriter, r *http.Request, target any, limit int64) bool {
	defer r.Body.Close()
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	if err := decoder.Decode(target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "BAD_JSON"})
		return false
	}
	return true
}

func queryInt(r *http.Request, key string, fallback int) int {
	value, err := strconv.Atoi(r.URL.Query().Get(key))
	if err != nil {
		return fallback
	}
	return value
}

func isSafeErrorCode(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_') {
			return false
		}
	}
	return true
}

func writeError(w http.ResponseWriter, err error) {
	status := http.StatusBadRequest
	message := err.Error()
	if errors.Is(err, http.ErrNoCookie) {
		status = http.StatusUnauthorized
	}
	switch message {
	case "AUTH_REQUIRED", "INVALID_CREDENTIALS", "USER_DISABLED":
		status = http.StatusUnauthorized
	case "ADMIN_REQUIRED":
		status = http.StatusForbidden
	case "USER_NOT_FOUND":
		status = http.StatusNotFound
	case "PROVIDER_NOT_FOUND":
		status = http.StatusNotFound
	case "PROJECT_NOT_FOUND":
		status = http.StatusNotFound
	case "EMAIL_ALREADY_EXISTS":
		status = http.StatusConflict
	case "PROJECT_ALREADY_EXISTS":
		status = http.StatusConflict
	case "PROJECT_STATUS_TRANSITION_NOT_ALLOWED":
		status = http.StatusConflict
	case "PROVIDER_CONNECTION_NOT_FOUND":
		status = http.StatusNotFound
	case "PROVIDER_CONNECTION_ALREADY_EXISTS":
		status = http.StatusConflict
	case "PROVIDER_CONNECTION_SECRET_UNAVAILABLE", "PROVIDER_CONNECTION_CREDENTIAL_OWNER_MISMATCH", "PROVIDER_CONNECTION_CREDENTIAL_ID_MISMATCH":
		status = http.StatusFailedDependency
	case "PARENT_PROMPT_REQUIRED", "CHANGE_PROMPT_REQUIRED":
		status = http.StatusBadRequest
	default:
		if !isSafeErrorCode(message) {
			status = http.StatusInternalServerError
			message = "INTERNAL_ERROR"
		}
	}
	writeJSON(w, status, map[string]any{"ok": false, "error": message})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	body, err := json.Marshal(value)
	if err != nil {
		http.Error(w, "JSON_ENCODE_FAILED", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func bearerToken(r *http.Request) string {
	header := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(header) < 8 || !strings.EqualFold(header[:7], "Bearer ") {
		return ""
	}
	return strings.TrimSpace(header[7:])
}

func parseHTTPAPITrustedProxies(raw string) []*net.IPNet {
	var nets []*net.IPNet
	for _, entry := range strings.Split(raw, ",") {
		item := strings.TrimSpace(entry)
		if item == "" {
			continue
		}
		if strings.Contains(item, "/") {
			if _, cidr, err := net.ParseCIDR(item); err == nil && cidr != nil {
				nets = append(nets, cidr)
			}
		} else if ip := net.ParseIP(item); ip != nil {
			bits := 32
			if ip.To4() == nil {
				bits = 128
			}
			nets = append(nets, &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)})
		}
	}
	return nets
}

func (s *Server) requestRemoteIP(r *http.Request) net.IP {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || host == "" {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	return net.ParseIP(host)
}

func (s *Server) isTrustedProxy(ip net.IP) bool {
	if ip == nil || len(s.trustedProxies) == 0 {
		return false
	}
	for _, network := range s.trustedProxies {
		if network.Contains(ip) {
			return true
		}
	}
	return false
}

func (s *Server) clientIP(r *http.Request) string {
	remoteIP := s.requestRemoteIP(r)
	if remoteIP != nil && s.isTrustedProxy(remoteIP) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				cand := strings.TrimSpace(parts[i])
				if parsed := net.ParseIP(cand); parsed != nil && !s.isTrustedProxy(parsed) {
					return parsed.String()
				}
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if parsed := net.ParseIP(xri); parsed != nil {
				return parsed.String()
			}
		}
	}
	if remoteIP != nil {
		return remoteIP.String()
	}
	return "unknown"
}
