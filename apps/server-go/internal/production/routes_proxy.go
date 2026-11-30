package production

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

var gwUserIDPattern = regexp.MustCompile(`^[1-9]\d*$`)

func (s *Server) handleGatewayRoute(w http.ResponseWriter, r *http.Request, parts []string) error {
	if s.cfg.AuthMode != "gateway" || r.Method != http.MethodGet {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	base := strings.TrimSuffix(s.cfg.AIGatewayBaseURL, "/v1")
	base = strings.TrimSuffix(base, "/api/v1")
	if len(parts) == 3 && parts[2] == "config" {
		gwBase := ""
		if base != "" {
			gwBase = base + "/v1"
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "type": s.cfg.GatewayType, "credentialMode": s.cfg.GatewayAuth,
			"configured": base != "", "siteUrl": base, "gatewayBaseUrl": gwBase,
		})
		return nil
	}
	auth, err := s.authenticate(r)
	if err != nil {
		return err
	}
	if len(parts) == 4 && (parts[2]+"/"+parts[3] == "auth/me" || parts[2]+"/"+parts[3] == "user/profile") {
		writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": auth.GwUser})
		return nil
	}
	if parts[2] == "keys" && (len(parts) == 3 || len(parts) == 4) {
		token := bearerToken(r)
		if s.cfg.GatewayAuth == "api-key" {
			item := map[string]any{"id": 1, "name": "当前 API Key", "status": "active", "key": token}
			if len(parts) == 3 {
				writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": []any{item}})
			} else {
				writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": item})
			}
			return nil
		}
		ep := "/api/v1/keys?page=1&page_size=50"
		if s.cfg.GatewayType == "newapi" {
			ep = "/api/token/?p=0&page_size=50"
		}
		payload, err := s.gatewayAccountRequest(r.Context(), ep, token, base, fmt.Sprint(auth.GwUser["id"]))
		if err != nil {
			return err
		}
		var list []map[string]any
		switch x := payload.(type) {
		case []any:
			for _, it := range x {
				if m, ok := it.(map[string]any); ok {
					list = append(list, m)
				}
			}
		case map[string]any:
			for _, k := range []string{"items", "list", "keys"} {
				if arr, ok := x[k].([]any); ok {
					for _, it := range arr {
						if m, ok := it.(map[string]any); ok {
							list = append(list, m)
						}
					}
					break
				}
			}
		}
		items := make([]map[string]any, 0, len(list))
		for _, it := range list {
			keyStr := firstNonEmpty(strField(it, "key"), strField(it, "plain"))
			if s.cfg.GatewayType != "sub2api" || strings.Contains(keyStr, "*") {
				keyStr = ""
			}
			items = append(items, map[string]any{"id": it["id"], "name": it["name"], "status": it["status"], "key": keyStr})
		}
		if len(parts) == 3 {
			writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": items})
			return nil
		}
		if !gwUserIDPattern.MatchString(parts[3]) {
			return errAPI(http.StatusBadRequest, "GATEWAY_KEY_ID_INVALID", "")
		}
		for _, it := range items {
			if fmt.Sprint(it["id"]) == parts[3] {
				if strField(it, "key") != "" {
					writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": it})
					return nil
				}
				dep := fmt.Sprintf("/api/v1/keys/%s", parts[3])
				meth := http.MethodGet
				if s.cfg.GatewayType == "newapi" {
					dep = fmt.Sprintf("/api/token/%s/key", parts[3])
					meth = http.MethodPost
				}
				det, dErr := s.gatewayRequestMethod(r.Context(), meth, dep, token, base, fmt.Sprint(auth.GwUser["id"]))
				if dErr != nil {
					return dErr
				}
				dm, _ := det.(map[string]any)
				sec := firstNonEmpty(strField(dm, "key"), strField(dm, "plain"))
				if sec == "" || strings.Contains(sec, "*") {
					return errAPI(http.StatusUnprocessableEntity, "GATEWAY_KEY_UNAVAILABLE", "")
				}
				it["key"] = sec
				writeJSON(w, http.StatusOK, map[string]any{"code": 0, "data": it})
				return nil
			}
		}
		return errAPI(http.StatusNotFound, "GATEWAY_KEY_NOT_FOUND", "")
	}
	return errAPI(http.StatusNotFound, "NOT_FOUND", "")
}

func (s *Server) handleModelSyncRoute(w http.ResponseWriter, r *http.Request, auth AuthContext) error {
	body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
	if err != nil {
		return err
	}
	if s.cfg.AuthMode == "standalone" && strField(body, "apiKeySource") == "platform" {
		cat, err := s.authStore.PlatformCatalog(s.authStore.GetBillingSettings().CreditsEnabled)
		if err != nil {
			return err
		}
		pid := strField(body, "platformProviderId")
		for _, p := range cat.Providers {
			if p.ID == pid {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "models": map[string]any{"data": p.Models}})
				return nil
			}
		}
		return errAPI(http.StatusForbidden, "PLATFORM_PROVIDER_UNAVAILABLE", "")
	}
	var apiKey, base, pType string
	if s.cfg.AuthMode == "standalone" {
		rt, err := s.resolveStandaloneProvider(body, auth.UserID())
		if err != nil {
			return err
		}
		apiKey, base, pType = rt.APIKey, rt.GatewayBaseURL, rt.ProviderType
	} else {
		apiKey = strField(body, "apiKey")
		pType = s.gatewayRuntimeType(firstNonEmpty(strField(body, "providerType"), strField(body, "providerId")))
		base = s.resolveGatewayBase(strField(body, "gatewayBaseUrl"), pType)
	}
	if apiKey == "" {
		return errAPI(http.StatusBadRequest, "MODEL_SYNC_API_KEY_REQUIRED", "")
	}
	modelsPayload, err := s.fetchGatewayModels(r.Context(), apiKey, base, pType)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "models": annotateGatewayModels(modelsPayload, pType)})
	return nil
}

func (s *Server) fetchGatewayProfile(ctx context.Context, base, token, newApiUser string) (map[string]any, error) {
	if s.cfg.GatewayAuth == "api-key" {
		if _, err := s.gatewayAccountRequest(ctx, "/v1/models", token, base, ""); err != nil {
			return nil, err
		}
		keyHash := sha256Hex(s.cfg.GatewayType + ":" + base + "\x00" + token)
		return map[string]any{"id": "gateway-key:" + keyHash, "username": "API Key 工作区"}, nil
	}
	var payload any
	var err error
	if s.cfg.GatewayType == "newapi" {
		payload, err = s.gatewayAccountRequest(ctx, "/api/user/self", token, base, newApiUser)
	} else {
		payload, err = s.gatewayAccountRequest(ctx, "/api/v1/auth/me", token, base, "")
		if err != nil {
			var ae *APIError
			if errors.As(err, &ae) && ae.Status == http.StatusNotFound {
				payload, err = s.gatewayAccountRequest(ctx, "/api/v1/user/profile", token, base, "")
			}
		}
	}
	if err != nil {
		return nil, err
	}
	m, _ := payload.(map[string]any)
	sub, _ := m["user"].(map[string]any)
	uid := firstNonEmpty(strField(m, "id"), strField(sub, "id"))
	if uid == "" {
		if v, ok := m["id"]; ok && v != nil && fmt.Sprint(v) != "<nil>" {
			uid = fmt.Sprint(v)
		} else if v, ok := sub["id"]; ok && v != nil && fmt.Sprint(v) != "<nil>" {
			uid = fmt.Sprint(v)
		}
	}
	if uid == "" {
		return nil, errAPI(http.StatusUnauthorized, "GATEWAY_USER_ID_MISSING", "")
	}
	return map[string]any{
		"id":       uid,
		"username": firstNonEmpty(strField(m, "username"), strField(sub, "username")),
		"email":    strField(m, "email"),
		"balance":  m["balance"],
	}, nil
}

func (s *Server) gatewayAccountRequest(ctx context.Context, ep, token, base, userID string) (any, error) {
	return s.gatewayRequestMethod(ctx, http.MethodGet, ep, token, base, userID)
}

func (s *Server) gatewayRequestMethod(ctx context.Context, method, ep, token, base, userID string) (any, error) {
	if base == "" {
		return nil, errAPI(http.StatusServiceUnavailable, "GATEWAY_AUTH_NOT_CONFIGURED", "")
	}
	if err := netguard.ValidateOutboundURL(base, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return nil, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	if token == "" || len(token) > 4096 {
		return nil, errAPI(http.StatusUnauthorized, "AUTH_REQUIRED", "")
	}
	req, err := http.NewRequestWithContext(ctx, method, base+ep, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	if s.cfg.GatewayType == "newapi" && userID != "" {
		req.Header.Set("New-Api-User", userID)
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, errAPI(http.StatusServiceUnavailable, "GATEWAY_AUTH_UNAVAILABLE", "")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		code := "GATEWAY_AUTH_UNAVAILABLE"
		if resp.StatusCode == 401 || resp.StatusCode == 403 {
			code = "GATEWAY_AUTH_INVALID"
		}
		return nil, errAPI(resp.StatusCode, code, "")
	}
	var payload map[string]any
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&payload); err != nil {
		return nil, errAPI(http.StatusBadGateway, "GATEWAY_RESPONSE_INVALID", "")
	}
	if payload["success"] == false {
		return nil, errAPI(http.StatusUnauthorized, "GATEWAY_AUTH_INVALID", "")
	}
	if codeVal, ok := payload["code"]; ok {
		if n, isNum := asIntVal(codeVal); isNum && n != 0 {
			return nil, errAPI(http.StatusUnauthorized, "GATEWAY_AUTH_INVALID", "")
		}
		return payload["data"], nil
	}
	if payload["success"] == true {
		return payload["data"], nil
	}
	return payload, nil
}

func (s *Server) resolveStandaloneProvider(reqMap map[string]any, userID string) (jobRuntime, error) {
	src := strField(reqMap, "apiKeySource")
	if src == "platform" && s.authStore != nil {
		mode := firstNonEmpty(strField(reqMap, "mode"), "image")
		route := strField(reqMap, "route")
		qty := intField(reqMap, "n", intField(reqMap, "count", 1))
		plat, err := s.authStore.PlatformProviderRuntime(
			strField(reqMap, "platformProviderId"),
			strField(reqMap, "model"),
			mode, route, qty,
			s.authStore.GetBillingSettings().CreditsEnabled,
		)
		if err != nil {
			return jobRuntime{}, err
		}
		return jobRuntime{
			APIKey: plat.APIKey, GatewayBaseURL: plat.GatewayBaseURL, ProviderType: plat.ProviderType,
			ConnectionFingerprint: plat.ConnectionFingerprint, APIKeySource: "platform",
			PlatformProviderID: plat.PlatformProviderID, ProviderLabel: plat.ProviderLabel,
			CostAmount: plat.CostAmount, CostUnit: plat.CostUnit, CostQuantity: plat.CostQuantity, Operation: plat.Operation,
		}, nil
	}
	if src == "linked" && s.authStore != nil {
		cid := limitText(firstNonEmpty(strField(reqMap, "providerConnectionId"), strField(reqMap, "providerProfileId")), 160)
		if cid == "" || userID == "" {
			return jobRuntime{}, errAPI(http.StatusBadRequest, "PROVIDER_CONNECTION_REQUIRED", "")
		}
		if !s.authStore.GetBillingSettings().ProviderBindingEnabled {
			return jobRuntime{}, errAPI(http.StatusForbidden, "PROVIDER_BINDING_DISABLED", "")
		}
		conn, err := s.authStore.GetProviderConnectionRuntime(userID, cid)
		if err != nil {
			return jobRuntime{}, err
		}
		pType := NormalizeProviderType(firstNonEmpty(strField(reqMap, "providerType"), strField(reqMap, "providerId"), conn.ProviderType))
		normalized := NormalizeGatewayBaseURL(conn.GatewayBaseURL, pType)
		if err := netguard.ValidateOutboundURL(normalized, s.cfg.AllowPrivateProviderURLs, false); err != nil {
			return jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
		}
		return jobRuntime{
			APIKey: conn.APIKey, GatewayBaseURL: normalized,
			ConnectionID: conn.ConnectionID, APIKeySource: "linked", ProviderType: pType,
		}, nil
	}
	manual := s.cfg.AuthMode == "standalone" && (s.cfg.UserProviderOnly || src == "manual")
	apiKey := s.cfg.ProviderAPIKey
	baseURL := s.cfg.ProviderBaseURL
	if manual {
		apiKey = strField(reqMap, "apiKey")
		baseURL = strField(reqMap, "gatewayBaseUrl")
	}
	if apiKey == "" || baseURL == "" {
		code := "STUDIO_PROVIDER_NOT_CONFIGURED"
		if manual {
			code = "MANUAL_PROVIDER_NOT_CONFIGURED"
		}
		return jobRuntime{}, errAPI(http.StatusServiceUnavailable, code, "")
	}
	pTypeRaw := s.cfg.ProviderType
	if manual {
		pTypeRaw = firstNonEmpty(strField(reqMap, "providerType"), strField(reqMap, "providerId"))
	}
	pType := NormalizeProviderType(pTypeRaw)
	srcTag := "legacy-env"
	if manual {
		srcTag = "manual"
	}
	normalized := NormalizeGatewayBaseURL(baseURL, pType)
	if err := netguard.ValidateOutboundURL(normalized, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	return jobRuntime{
		APIKey: apiKey, APIKeySource: srcTag,
		GatewayBaseURL: normalized,
		ProviderType:   pType,
	}, nil
}

func isValidReverseImageInput(raw string, maxBytes int64, allowPrivate bool) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	if strings.HasPrefix(trimmed, "data:") {
		idx := strings.Index(trimmed, ";base64,")
		if idx < 5 {
			return false
		}
		mimeType := strings.ToLower(trimmed[5:idx])
		switch mimeType {
		case "image/png", "image/jpeg", "image/webp", "image/gif":
		default:
			return false
		}
		cleanB64 := strings.NewReplacer(" ", "", "\n", "", "\r", "", "\t", "").Replace(trimmed[idx+8:])
		if maxBytes > 0 && int64(base64.StdEncoding.DecodedLen(len(cleanB64))) > maxBytes+4 {
			return false
		}
		buf, err := base64.StdEncoding.DecodeString(cleanB64)
		if err != nil || len(buf) == 0 || (maxBytes > 0 && int64(len(buf)) > maxBytes) {
			return false
		}
		if mimeType == "image/gif" {
			return len(buf) >= 6 && (string(buf[:6]) == "GIF87a" || string(buf[:6]) == "GIF89a")
		}
		detected, ok := detectSupportedImageMIME(buf)
		return ok && detected == mimeType
	}
	return netguard.ValidateOutboundURL(trimmed, allowPrivate, true) == nil
}

func (s *Server) handlePromptRoute(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) error {
	if r.Method != http.MethodPost || len(parts) != 3 {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
	if err != nil {
		return err
	}
	if strField(body, "apiKeySource") == "platform" {
		return errAPI(http.StatusBadRequest, "PLATFORM_PROMPT_NOT_SUPPORTED", "")
	}

	var rt jobRuntime
	if s.cfg.AuthMode == "standalone" {
		rt, err = s.resolveStandaloneProvider(body, auth.UserID())
		if err != nil {
			return err
		}
	} else {
		pType := s.gatewayRuntimeType(firstNonEmpty(strField(body, "providerType"), strField(body, "providerId")))
		rt = jobRuntime{
			APIKey:         strField(body, "apiKey"),
			GatewayBaseURL: s.resolveGatewayBase(strField(body, "gatewayBaseUrl"), pType),
		}
		if rt.APIKey == "" {
			return errAPI(http.StatusBadRequest, "GENERATION_JOB_API_KEY_REQUIRED", "")
		}
	}
	chatModel := firstNonEmpty(strField(body, "model"), s.cfg.ProviderChatModel, "gpt-4o-mini")

	var messages []map[string]any
	switch parts[2] {
	case "optimize":
		prompt := multilineLimit(body["prompt"], PromptMaxLength)
		if prompt == "" {
			return errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
		}
		inst := limitText(strField(body, "instruction"), 4000)
		userMsg := "Original prompt:\n" + prompt
		if inst != "" {
			userMsg = inst + "\n\n" + userMsg
		}
		messages = []map[string]any{
			{"role": "system", "content": "You are an image prompt editor. Return only the improved image generation prompt, with no preamble or quotation marks."},
			{"role": "user", "content": userMsg},
		}
	case "assistant":
		if arr, ok := body["messages"].([]any); ok {
			for _, it := range arr {
				if m, ok := it.(map[string]any); ok {
					messages = append(messages, m)
				}
			}
		}
		if inst := limitText(firstNonEmpty(strField(body, "userInstruction"), strField(body, "instruction")), 4000); inst != "" {
			messages = append(messages, map[string]any{"role": "user", "content": inst})
		} else if p := multilineLimit(body["prompt"], PromptMaxLength); len(messages) == 0 && p != "" {
			messages = append(messages, map[string]any{"role": "user", "content": "Current prompt:\n" + p})
		}
		if len(messages) == 0 {
			return errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
		}
	case "reverse":
		rawImg := firstNonEmpty(strField(body, "imageDataUrl"), strField(body, "imageUrl"))
		if rawImg == "" {
			return errAPI(http.StatusBadRequest, "IMAGE_REQUIRED", "")
		}
		if !isValidReverseImageInput(rawImg, s.cfg.MaxImageBytes, s.cfg.AllowPrivateProviderURLs) {
			return errAPI(http.StatusBadRequest, "INVALID_IMAGE_URL", "")
		}
		lang := strField(body, "language")
		sysPrompt := "你是资深图像提示词逆向分析师。请仔细观察参考图中的主体细节、姿态服饰、构图视角、景深镜头、光影气氛、色彩搭配与材质风格。仅输出一段可直接用于生成的高质量提示词（简体中文为主，可保留必要英文光学/风格专有名词），不要添加任何前缀说明或 Markdown 代码块。"
		if strings.HasPrefix(lang, "en") {
			sysPrompt = "You are a senior AI visual prompt analyst. Inspect the attached reference image carefully and return ONLY one polished, high-detail English image generation prompt ready to paste."
		}
		messages = []map[string]any{
			{"role": "system", "content": sysPrompt},
			{"role": "user", "content": []any{
				map[string]any{"type": "text", "text": firstNonEmpty(strField(body, "hint"), "请精确反推还原这张图片的高质量图像生成提示词。")},
				map[string]any{"type": "image_url", "image_url": map[string]any{"url": rawImg}},
			}},
		}
	default:
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}

	if err := netguard.ValidateOutboundURL(rt.GatewayBaseURL, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	payload, _, err := s.gen.postJSON(r.Context(), rt.GatewayBaseURL+"/chat/completions", rt.APIKey, map[string]any{
		"model": chatModel, "messages": messages, "temperature": 0.7, "stream": false,
	}, "studio-prompt-"+newUUIDStr(), "")
	if err != nil {
		return err
	}
	textOut := extractChatCompletionText(payload)
	if textOut == "" {
		return errAPI(http.StatusBadGateway, "STUDIO_PROVIDER_EMPTY_RESPONSE", "")
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "prompt": textOut, "text": textOut, "model": chatModel})
	return nil
}

func (s *Server) fetchGatewayModels(ctx context.Context, apiKey, base, providerType string) (any, error) {
	if err := netguard.ValidateOutboundURL(base, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return nil, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}
	ep := base + "/models"
	if providerType == "gemini-compatible" {
		ep = base + "/v1beta/models"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ep, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	if providerType == "gemini-compatible" {
		req.Header.Set("X-Goog-Api-Key", apiKey)
	}
	resp, err := s.gen.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	payload, _, err := readGatewayJSON(resp, apiKey)
	if err != nil {
		return nil, err
	}
	return payload, nil
}

func annotateGatewayModels(payload any, providerType string) any {
	m, ok := payload.(map[string]any)
	if !ok {
		return payload
	}
	annotateArr := func(arr []any) []map[string]any {
		out := make([]map[string]any, 0, len(arr))
		for _, item := range arr {
			var model map[string]any
			if s, ok := item.(string); ok {
				model = map[string]any{"id": s}
			} else if mm, ok := item.(map[string]any); ok {
				model = make(map[string]any, len(mm)+2)
				for k, v := range mm {
					model[k] = v
				}
			} else {
				continue
			}
			id := strings.TrimPrefix(firstNonEmpty(strField(model, "id"), strField(model, "name"), strField(model, "model")), "models/")
			model["id"] = id
			model["discoveryStatus"] = "discovered"
			model["invocations"] = map[string]any{
				"image": sqliteauth.ResolveInvocationCompatWithMeta(providerType, id, "image", model),
				"video": sqliteauth.ResolveInvocationCompatWithMeta(providerType, id, "video", model),
			}
			out = append(out, model)
		}
		return out
	}
	if arr, ok := m["data"].([]any); ok {
		m["data"] = annotateArr(arr)
	} else if arr, ok := m["models"].([]any); ok {
		m["models"] = annotateArr(arr)
	}
	return m
}

func (s *Server) gatewayRuntimeType(val string) string {
	if s.cfg.AuthMode == "gateway" && (val == "" || val == "gateway-account") {
		return NormalizeProviderType(s.cfg.GatewayType + "-compatible")
	}
	return NormalizeProviderType(val)
}

func (s *Server) resolveGatewayBase(requested, providerType string) string {
	return NormalizeGatewayBaseURL(firstNonEmpty(requested, s.cfg.AIGatewayBaseURL), providerType)
}

func extractChatCompletionText(payload map[string]any) string {
	choices, _ := payload["choices"].([]any)
	if len(choices) == 0 {
		return ""
	}
	c0, _ := choices[0].(map[string]any)
	msg, _ := c0["message"].(map[string]any)
	switch x := msg["content"].(type) {
	case string:
		return strings.TrimSpace(x)
	case []any:
		var sb strings.Builder
		for _, item := range x {
			if s, ok := item.(string); ok {
				sb.WriteString(s)
			} else if m, ok := item.(map[string]any); ok {
				sb.WriteString(strField(m, "text"))
			}
		}
		return strings.TrimSpace(sb.String())
	default:
		return ""
	}
}
