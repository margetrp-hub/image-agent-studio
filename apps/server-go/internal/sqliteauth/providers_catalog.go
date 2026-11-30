package sqliteauth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

func (s *Store) ListPlatformProviders() ([]PublicPlatformProvider, error) {
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	rows, err := s.reader().Query(`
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
	if err := rows.Err(); err != nil {
		return nil, err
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
	if err := s.lockWrite(); err != nil {
		return PublicPlatformProvider{}, err
	}
	defer s.unlockWrite()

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
	if err := s.lockWrite(); err != nil {
		return err
	}
	defer s.unlockWrite()
	if _, err := s.getPlatformRowLocked(id); err != nil {
		return err
	}
	_, err := s.db.Exec(`DELETE FROM studio_platform_providers WHERE id = ?`, id)
	return err
}

func (s *Store) SyncPlatformProvider(ctx context.Context, id string) (PublicPlatformProvider, error) {
	if err := s.lockWrite(); err != nil {
		return PublicPlatformProvider{}, err
	}
	row, err := s.getPlatformRowLocked(id)
	s.unlockWrite()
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

	if err := s.lockWrite(); err != nil {
		return PublicPlatformProvider{}, err
	}
	res, err := s.db.Exec(`
		UPDATE studio_platform_providers SET models_json = ?, last_synced_at = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND revision = ?
	`, string(encoded), nowTS, nowTS, id, row.revision)
	if err != nil {
		s.unlockWrite()
		return PublicPlatformProvider{}, err
	}
	affected, _ := res.RowsAffected()
	if affected != 1 {
		s.unlockWrite()
		return PublicPlatformProvider{}, newAuthError("PLATFORM_PROVIDER_CHANGED", "PLATFORM_PROVIDER_CHANGED", http.StatusConflict)
	}
	updated, err := s.getPlatformRowLocked(id)
	s.unlockWrite()
	if err != nil {
		return PublicPlatformProvider{}, err
	}
	return updated.toPublic(), nil
}

func (s *Store) PlatformProviderRuntime(platformProviderID, modelID, mode, route string, quantity int, creditsEnabled bool) (PlatformRuntime, error) {
	if !creditsEnabled {
		return PlatformRuntime{}, newAuthError("PLATFORM_CREDITS_DISABLED", "PLATFORM_CREDITS_DISABLED", http.StatusForbidden)
	}
	if err := s.lockRead(); err != nil {
		return PlatformRuntime{}, err
	}
	row, err := s.getPlatformRowFromDB(s.reader(), platformProviderID)
	s.unlockRead()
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
	return s.getPlatformRowFromDB(s.db, id)
}

func (s *Store) getPlatformRowFromDB(q *sql.DB, id string) (platformRow, error) {
	var r platformRow
	var enInt int
	err := q.QueryRow(`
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
