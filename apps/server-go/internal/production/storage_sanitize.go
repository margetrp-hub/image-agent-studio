package production

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

func isSensitiveStorageKey(key string) bool {
	switch strings.ToLower(strings.TrimSpace(key)) {
	case "apikey", "api_key",
		"gatewaybaseurl", "gateway_base_url",
		"accesstoken", "access_token",
		"refreshtoken", "refresh_token",
		"clientsecret", "client_secret",
		"x-goog-api-key",
		"token", "password", "secret", "authorization":
		return true
	default:
		return false
	}
}

func sanitizeMapSecrets(src map[string]any) map[string]any {
	if src == nil {
		return nil
	}
	out := make(map[string]any, len(src))
	for k, v := range src {
		if isSensitiveStorageKey(k) {
			continue
		}
		out[k] = sanitizeAnySecrets(v)
	}
	return out
}

func sanitizeAnySecrets(v any) any {
	switch x := v.(type) {
	case map[string]any:
		return sanitizeMapSecrets(x)
	case []any:
		arr := make([]any, len(x))
		for i, item := range x {
			arr[i] = sanitizeAnySecrets(item)
		}
		return arr
	default:
		return v
	}
}

func (u *UserStore) SanitizeSession(auth AuthContext, body map[string]any) (map[string]any, error) {
	sessionID, err := u.SafeSessionID(strField(body, "sessionId"), true)
	if err != nil {
		return nil, err
	}
	assetID, err := u.SessionAssetID(sessionID)
	if err != nil {
		return nil, err
	}
	assetIdx := 0
	nextURL := func(val string) string {
		stored, _ := u.StoreResultURL(auth.UserDir, assetID, val, assetIdx)
		assetIdx++
		return stored
	}

	var refs []string
	if arr, ok := body["referenceImages"].([]any); ok {
		for _, item := range arr {
			if len(refs) >= u.cfg.SessionURLLimit {
				break
			}
			if s, ok := item.(string); ok && s != "" {
				if u := nextURL(s); u != "" {
					refs = append(refs, u)
				}
			}
		}
	}
	if refs == nil {
		refs = []string{}
	}

	var genQueue []any
	if arr, ok := body["generationQueue"].([]any); ok {
		for _, item := range arr {
			if u.cfg.SessionQueueLimit > 0 && len(genQueue) >= u.cfg.SessionQueueLimit {
				break
			}
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			cloned := sanitizeMapSecrets(m)
			genQueue = append(genQueue, cloned)
		}
	}
	if genQueue == nil {
		genQueue = []any{}
	}

	var canvasNodes []any
	if arr, ok := body["canvasNodes"].([]any); ok {
		for _, item := range arr {
			if len(canvasNodes) >= u.cfg.SessionNodeLimit {
				break
			}
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			cloned := sanitizeMapSecrets(m)
			if img := strField(cloned, "imageUrl"); img != "" {
				cloned["imageUrl"] = nextURL(img)
			}
			if vid := strField(cloned, "videoUrl"); vid != "" {
				cloned["videoUrl"] = nextURL(vid)
			}
			canvasNodes = append(canvasNodes, cloned)
		}
	}
	if canvasNodes == nil {
		canvasNodes = []any{}
	}

	out := sanitizeMapSecrets(body)
	if out == nil {
		out = map[string]any{}
	}
	if arr, ok := body["assistantMessages"].([]any); ok {
		messages := make([]any, 0, len(arr))
		for _, item := range arr {
			if item == nil {
				continue
			}
			messages = append(messages, sanitizeAnySecrets(item))
		}
		if u.cfg.SessionMessageLimit > 0 && len(messages) > u.cfg.SessionMessageLimit {
			messages = messages[len(messages)-u.cfg.SessionMessageLimit:]
		}
		out["assistantMessages"] = messages
	}
	out["sessionId"] = sessionID
	out["referenceImages"] = refs
	out["generationQueue"] = genQueue
	out["canvasNodes"] = canvasNodes
	out["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")

	// Prune orphaned files under assets/<assetID>/ no longer referenced by this session.
	sessionAssetDir := filepath.Join(auth.UserDir, "assets", assetID)
	if entries, rErr := os.ReadDir(sessionAssetDir); rErr == nil {
		keepFiles := make(map[string]bool)
		assetPrefix := "/studio-api/history/" + assetID + "/assets/"
		collectKeep := func(uStr string) {
			if strings.HasPrefix(uStr, assetPrefix) {
				keepFiles[strings.TrimPrefix(uStr, assetPrefix)] = true
			}
		}
		for _, uStr := range refs {
			collectKeep(uStr)
		}
		for _, item := range canvasNodes {
			if m, ok := item.(map[string]any); ok {
				collectKeep(strField(m, "imageUrl"))
				collectKeep(strField(m, "videoUrl"))
			}
		}
		for _, ent := range entries {
			if !ent.IsDir() && !keepFiles[ent.Name()] {
				_ = os.Remove(filepath.Join(sessionAssetDir, ent.Name()))
			}
		}
	}
	return out, nil
}

func (u *UserStore) SanitizeRecord(auth AuthContext, body map[string]any) (map[string]any, error) {
	id := strField(body, "id")
	if id == "" {
		id = "rec-" + newHexID(8)
	}
	if !recordIDPattern.MatchString(id) {
		return nil, errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
	}
	var resultURLs []string
	if arr, ok := body["resultUrls"].([]any); ok {
		for i, raw := range arr {
			if s, ok := raw.(string); ok && s != "" {
				stored, _ := u.StoreResultURL(auth.UserDir, id, s, i)
				if stored != "" {
					resultURLs = append(resultURLs, stored)
				}
			}
		}
	}
	if resultURLs == nil {
		resultURLs = []string{}
	}
	out := sanitizeMapSecrets(body)
	out["id"] = id
	out["resultUrls"] = resultURLs
	if strField(out, "createdAt") == "" {
		out["createdAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	return out, nil
}

func sanitizeCommunityList(arr []any) []map[string]any {
	out := []map[string]any{}
	for _, raw := range arr {
		if m, ok := raw.(map[string]any); ok {
			c := SanitizeCommunityPrompt(m)
			if strField(c, "prompt") != "" {
				out = append(out, c)
			}
		}
	}
	return out
}

func SanitizeCommunityPrompt(value map[string]any) map[string]any {
	if value == nil {
		value = map[string]any{}
	}
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	createdAt := firstNonEmpty(strField(value, "createdAt"), nowISO)
	prompt := multilineLimit(value["prompt"], PromptMaxLength)
	title := strField(value, "title")
	if title == "" {
		title = prompt
		if len(title) > 80 {
			title = title[:80]
		}
		if title == "" {
			title = "Untitled prompt"
		}
	}
	if len(title) > 160 {
		title = title[:160]
	}
	category := firstNonEmpty(strField(value, "category"), "Community Prompts")
	id := firstNonEmpty(strField(value, "id"), "share-"+newHexID(16))

	reactionsMap, _ := value["reactions"].(map[string]any)
	up := max(0, intField(reactionsMap, "up", intField(value, "up", 0)))
	down := max(0, intField(reactionsMap, "down", intField(value, "down", 0)))

	img := firstNonEmpty(strField(value, "image"), strField(value, "image_url"))
	if !(strings.HasPrefix(img, "http://") || strings.HasPrefix(img, "https://") ||
		strings.HasPrefix(img, "/studio-api/history/") || strings.HasPrefix(img, "/studio-api/generation-jobs/") ||
		strings.HasPrefix(img, "/studio-api/community-prompts/")) {
		img = ""
	}
	vis := strField(value, "visibility")
	if vis != "private" && vis != "public" {
		vis = "workspace"
	}
	ur := strField(value, "userReaction")
	if ur != "up" && ur != "down" {
		ur = ""
	}
	return map[string]any{
		"id":               id,
		"kind":             "community-prompt",
		"title":            title,
		"prompt":           prompt,
		"generationPrompt": firstNonEmpty(multilineLimit(value["generationPrompt"], PromptMaxLength), prompt),
		"promptPreview":    firstNonEmpty(strField(value, "promptPreview"), prompt),
		"category":         category,
		"image":            img,
		"imageAlt":         firstNonEmpty(strField(value, "imageAlt"), title),
		"generation":       sanitizeAnySecrets(value["generation"]),
		"sourceName":       firstNonEmpty(strField(value, "sourceName"), "User shared"),
		"note":             multilineLimit(value["note"], 800),
		"tags":             value["tags"],
		"visibility":       vis,
		"createdAt":        createdAt,
		"updatedAt":        firstNonEmpty(strField(value, "updatedAt"), createdAt),
		"reactions":        map[string]any{"up": up, "down": down},
		"copied":           max(0, intField(value, "copied", 0)),
		"shared":           max(0, intField(value, "shared", 0)),
		"userReaction":     ur,
	}
}

func (u *UserStore) ServeUserAsset(w http.ResponseWriter, r *http.Request, baseAssetDir string, fileName string, isPublic bool) {
	if !assetFilePattern.MatchString(fileName) {
		writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
		return
	}
	full := filepath.Join(baseAssetDir, fileName)
	rel, err := filepath.Rel(baseAssetDir, full)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
		return
	}
	f, err := os.Open(full)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
		return
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || !stat.Mode().IsRegular() {
		writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
		return
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(fileName)), ".")
	mime := "application/octet-stream"
	switch ext {
	case "png":
		mime = "image/png"
	case "jpg", "jpeg":
		mime = "image/jpeg"
	case "webp":
		mime = "image/webp"
	case "mp4":
		mime = "video/mp4"
	case "webm":
		mime = "video/webm"
	}
	cc := "private, max-age=3600"
	if isPublic {
		cc = "private, no-store"
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", cc)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive")
	http.ServeContent(w, r, fileName, stat.ModTime(), f)
}

func (u *UserStore) readJSONArray(filePath string) ([]map[string]any, error) {
	raw, err := os.ReadFile(filePath)
	if os.IsNotExist(err) {
		return []map[string]any{}, nil
	}
	if err != nil {
		return nil, err
	}
	var out []map[string]any
	if err := parseRootJSON(raw, &out); err != nil {
		return nil, err
	}
	if out == nil {
		return []map[string]any{}, nil
	}
	return out, nil
}

func parseRootJSON(raw []byte, dst any) error {
	trimmed := bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))
	trimmed = bytes.TrimSpace(trimmed)
	if len(trimmed) == 0 {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	return dec.Decode(dst)
}

func atomicWriteJSON(filePath string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	return atomicWriteFile(filePath, b)
}

func atomicWriteFile(filePath string, data []byte) error {
	dir := filepath.Dir(filePath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp := filepath.Join(dir, fmt.Sprintf(".%s.%d.%s.tmp", filepath.Base(filePath), os.Getpid(), newHexID(4)))
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		if err := os.Rename(tmp, filePath); err == nil {
			if runtime.GOOS != "windows" {
				if dirHandle, dErr := os.Open(dir); dErr == nil {
					_ = dirHandle.Sync()
					_ = dirHandle.Close()
				}
			}
			return nil
		} else {
			lastErr = err
			if runtime.GOOS != "windows" {
				break
			}
			time.Sleep(time.Duration(25*(attempt+1)) * time.Millisecond)
		}
	}
	_ = os.Remove(tmp)
	return lastErr
}

func decodeImageDataURL(raw string, maxBytes int64) (string, []byte, bool) {
	if !strings.HasPrefix(raw, "data:") {
		return "", nil, false
	}
	idx := strings.Index(raw, ";base64,")
	if idx < 5 {
		return "", nil, false
	}
	mime := strings.ToLower(raw[5:idx])
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
	default:
		return "", nil, false
	}
	cleanB64 := strings.NewReplacer(" ", "", "\n", "", "\r", "", "\t", "").Replace(raw[idx+8:])
	if cleanB64 == "" {
		return "", nil, false
	}
	if maxBytes > 0 && int64(base64.StdEncoding.DecodedLen(len(cleanB64))) > maxBytes+4 {
		return "", nil, false
	}
	buf, err := base64.StdEncoding.DecodeString(cleanB64)
	if err != nil || len(buf) == 0 || (maxBytes > 0 && int64(len(buf)) > maxBytes) {
		return "", nil, false
	}
	detectedMIME, ok := detectSupportedImageMIME(buf)
	if !ok || detectedMIME != mime {
		return "", nil, false
	}
	return detectedMIME, buf, true
}

func decodeSharedMediaDataURL(raw string, maxImageBytes, maxVideoBytes int64) (string, []byte, error) {
	if !strings.HasPrefix(raw, "data:") {
		return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Invalid shared media data URL.")
	}
	idx := strings.Index(raw, ";base64,")
	if idx < 5 {
		return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Invalid shared media data URL.")
	}
	mime := strings.ToLower(strings.TrimSpace(raw[5:idx]))
	isVideo := false
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
	case "video/mp4", "video/webm":
		isVideo = true
	default:
		return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Unsupported shared media type.")
	}
	limit := maxImageBytes
	if isVideo {
		const maxShareVideoBytes int64 = 88 * 1024 * 1024
		limit = maxShareVideoBytes
		if maxVideoBytes > 0 && maxVideoBytes < limit {
			limit = maxVideoBytes
		}
	}
	cleanB64 := strings.NewReplacer(" ", "", "\n", "", "\r", "", "\t", "").Replace(raw[idx+8:])
	if cleanB64 == "" {
		return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Shared media data URL payload is empty.")
	}
	if limit > 0 && int64(base64.StdEncoding.DecodedLen(len(cleanB64))) > limit+4 {
		return "", nil, errAPI(http.StatusRequestEntityTooLarge, "SHARE_ASSET_SIZE_INVALID", "Shared media exceeds the maximum allowed size.")
	}
	buf, err := base64.StdEncoding.DecodeString(cleanB64)
	if err != nil || len(buf) == 0 {
		return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Shared media base64 payload is invalid.")
	}
	if limit > 0 && int64(len(buf)) > limit {
		return "", nil, errAPI(http.StatusRequestEntityTooLarge, "SHARE_ASSET_SIZE_INVALID", "Shared media exceeds the maximum allowed size.")
	}
	if isVideo {
		detectedMIME, ok := detectSupportedVideoMIME(buf)
		if !ok || detectedMIME != mime {
			return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Shared video signature does not match declared MIME type.")
		}
		return detectedMIME, buf, nil
	}
	detectedMIME, ok := detectSupportedImageMIME(buf)
	if !ok || detectedMIME != mime {
		return "", nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Shared image signature does not match declared MIME type.")
	}
	return detectedMIME, buf, nil
}

func assetExt(mime string) string {
	switch strings.ToLower(strings.TrimSpace(mime)) {
	case "image/jpeg":
		return "jpg"
	case "image/webp":
		return "webp"
	case "video/mp4":
		return "mp4"
	case "video/webm":
		return "webm"
	default:
		return "png"
	}
}

func multilineLimit(v any, maxLen int) string {
	if v == nil {
		return ""
	}
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n"))
	if maxLen > 0 && len(s) > maxLen {
		return s[:maxLen]
	}
	return s
}

func newHexID(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		panic(fmt.Errorf("crypto/rand unavailable: %w", err))
	}
	return hex.EncodeToString(b)
}

func sha256Hex(v string) string {
	sum := sha256.Sum256([]byte(v))
	return hex.EncodeToString(sum[:])
}

func parseLimitQuery(r *http.Request, name string, def, maxVal int) int {
	raw := strings.TrimSpace(r.URL.Query().Get(name))
	if raw == "" {
		return def
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return def
	}
	if maxVal > 0 && n > maxVal {
		return maxVal
	}
	return n
}

func parseOffsetQuery(r *http.Request, name string) int {
	raw := strings.TrimSpace(r.URL.Query().Get(name))
	if raw == "" {
		return 0
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		http.Error(w, `{"ok":false,"error":"JSON_ENCODE_FAILED"}`, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func writeJSONError(w http.ResponseWriter, status int, code, _ string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": code})
}

func isActiveJobStatus(status string) bool {
	switch status {
	case "queued", "dispatching", "gateway", "upstream", "image", "video", "saving":
		return true
	default:
		return false
	}
}
