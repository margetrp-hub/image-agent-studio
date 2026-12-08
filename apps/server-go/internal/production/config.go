package production

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

const (
	PromptMaxLength           = 100_000
	CommunityPromptLimit      = 300
	VideoPollNotFoundMaxRetry = 3
)

type Config struct {
	Host                         string
	Port                         string
	DataDir                      string
	LibraryDir                   string
	LibraryAssetDirs             []string
	StaticDir                    string
	StaticFS                     fs.FS
	AuthMode                     string
	AuthRegistrationMode         string
	AuthDatabasePath             string
	AuthSessionTTL               time.Duration
	AuthPasswordMinLength        int
	AuthPasswordIterations       int
	AuthLoginMaxFailures         int
	AuthLoginFailureWindow       time.Duration
	AuthGlobalLoginMaxAttempts   int
	AuthLoginMaxConcurrency      int
	AuthLoginMaxBodyBytes        int64
	CreditsEnabled               bool
	UserProviderOnly             bool
	MasterKey                    string
	AllowPrivateProviderURLs     bool
	AIGatewayBaseURL             string
	GatewayType                  string
	GatewayAuth                  string
	EmbedGatewayBaseURL          string
	EmbedOrigins                 []string
	ProviderBaseURL              string
	ProviderAPIKey               string
	ProviderType                 string
	ProviderChatModel            string
	HistoryLimit                 int
	SessionNodeLimit             int
	SessionURLLimit              int
	SessionQueueLimit            int
	SessionMessageLimit          int
	SessionAssetPrefix           string
	JobLimit                     int
	JobTimeout                   time.Duration
	GatewayFetchTimeout          time.Duration
	JobConcurrency               int
	VideoPollInterval            time.Duration
	VideoPollMaxTransientFailure int
	StartedAt                    time.Time
	Version                      string
	MaxBodyBytes                 int64
	MaxImageBytes                int64
	MaxVideoBytes                int64
	AllowedOrigins               []string
	LocalWorkspaceToken          string
	BootstrapToken               string
	BasePath                     string
	TrustedProxies               []*net.IPNet
	ManualUpdateDir              string
	ManualUpdateRequestFile      string
	ManualUpdateStatusFile       string
}

func LoadConfig() Config {
	cwd, _ := os.Getwd()
	dataDir := firstNonEmpty(os.Getenv("STUDIO_DATA_DIR"), filepath.Join(cwd, ".image-sub2api-studio-data"))
	dataDir, _ = filepath.Abs(dataDir)
	libraryDir := firstNonEmpty(os.Getenv("STUDIO_LIBRARY_DIR"), filepath.Join(cwd, "data"))
	libraryDir, _ = filepath.Abs(libraryDir)
	assetDir := firstNonEmpty(os.Getenv("STUDIO_LIBRARY_ASSET_DIR"), filepath.Join(libraryDir, "image-library"))
	assetDir, _ = filepath.Abs(assetDir)
	legacyAssetDir, _ := filepath.Abs(filepath.Join(libraryDir, "images"))
	assetDirs := []string{assetDir}
	if legacyAssetDir != assetDir {
		assetDirs = append(assetDirs, legacyAssetDir)
	}

	authMode := strings.ToLower(strings.TrimSpace(firstNonEmpty(os.Getenv("STUDIO_AUTH_MODE"), "gateway")))
	if authMode != "gateway" && authMode != "local" && authMode != "standalone" {
		authMode = "gateway"
	}
	regMode := strings.ToLower(strings.TrimSpace(firstNonEmpty(os.Getenv("STUDIO_AUTH_REGISTRATION_MODE"), "open")))
	if regMode != "open" && regMode != "disabled" {
		regMode = "open"
	}

	authDB := firstNonEmpty(os.Getenv("STUDIO_AUTH_DB_PATH"), filepath.Join(dataDir, "auth.sqlite"))
	authDB, _ = filepath.Abs(authDB)

	jobTimeoutMS := envInt64("STUDIO_JOB_TIMEOUT_MS", 45*60*1000)
	gatewayFetchMS := envInt64("STUDIO_GATEWAY_FETCH_TIMEOUT_MS", maxInt64(10*60*1000, jobTimeoutMS-30*1000))

	manualUpdateDir := firstNonEmpty(os.Getenv("STUDIO_MANUAL_UPDATE_DIR"), filepath.Join(dataDir, "manual-update"))
	manualUpdateReq := firstNonEmpty(os.Getenv("STUDIO_MANUAL_UPDATE_REQUEST_FILE"), filepath.Join(manualUpdateDir, "request"))
	manualUpdateStatus := firstNonEmpty(os.Getenv("STUDIO_MANUAL_UPDATE_STATUS_FILE"), filepath.Join(manualUpdateDir, "status.json"))

	allowedOrigins := parseOrigins(firstNonEmpty(
		os.Getenv("STUDIO_ALLOWED_ORIGINS"),
		"http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:5205,http://localhost:5205,http://127.0.0.1:5174,http://localhost:5174",
	))

	return Config{
		Host:                         firstNonEmpty(os.Getenv("HOST"), os.Getenv("STUDIO_HISTORY_HOST"), os.Getenv("STUDIO_GO_HOST"), "127.0.0.1"),
		Port:                         firstNonEmpty(os.Getenv("PORT"), os.Getenv("STUDIO_HISTORY_PORT"), os.Getenv("STUDIO_GO_PORT"), "8787"),
		DataDir:                      dataDir,
		LibraryDir:                   libraryDir,
		LibraryAssetDirs:             assetDirs,
		StaticDir:                    strings.TrimSpace(os.Getenv("STUDIO_STATIC_DIR")),
		AuthMode:                     authMode,
		AuthRegistrationMode:         regMode,
		AuthDatabasePath:             authDB,
		AuthSessionTTL:               time.Duration(envInt64("STUDIO_AUTH_SESSION_TTL_MS", 7*24*60*60*1000)) * time.Millisecond,
		AuthPasswordMinLength:        int(envInt64("STUDIO_AUTH_PASSWORD_MIN_LENGTH", 8)),
		AuthPasswordIterations:       int(envInt64("STUDIO_AUTH_PASSWORD_ITERATIONS", 600_000)),
		AuthLoginMaxFailures:         int(envInt64("STUDIO_AUTH_LOGIN_MAX_FAILURES", 5)),
		AuthLoginFailureWindow:       time.Duration(envInt64("STUDIO_AUTH_LOGIN_FAILURE_WINDOW_MS", 15*60*1000)) * time.Millisecond,
		AuthGlobalLoginMaxAttempts:   int(envInt64("STUDIO_AUTH_GLOBAL_LOGIN_MAX_ATTEMPTS", 120)),
		AuthLoginMaxConcurrency:      int(envInt64("STUDIO_AUTH_LOGIN_MAX_CONCURRENCY", 4)),
		AuthLoginMaxBodyBytes:        envInt64("STUDIO_AUTH_LOGIN_MAX_BODY_BYTES", 16*1024),
		CreditsEnabled:               envBool("STUDIO_CREDITS_ENABLED", false),
		UserProviderOnly:             envBool("STUDIO_USER_PROVIDER_ONLY", true),
		MasterKey:                    strings.TrimSpace(os.Getenv("STUDIO_MASTER_KEY")),
		AllowPrivateProviderURLs:     envBool("STUDIO_ALLOW_PRIVATE_PROVIDER_URLS", false),
		AIGatewayBaseURL:             strings.TrimRight(firstNonEmpty(os.Getenv("AI_GATEWAY_BASE_URL"), os.Getenv("SUB2API_BASE_URL")), "/"),
		GatewayType:                  strings.ToLower(strings.TrimSpace(firstNonEmpty(os.Getenv("STUDIO_GATEWAY_TYPE"), "sub2api"))),
		GatewayAuth:                  strings.ToLower(strings.TrimSpace(firstNonEmpty(os.Getenv("STUDIO_GATEWAY_AUTH"), "account"))),
		EmbedGatewayBaseURL:          strings.TrimRight(strings.TrimSpace(os.Getenv("STUDIO_EMBED_GATEWAY_BASE_URL")), "/"),
		EmbedOrigins:                 parseOrigins(os.Getenv("STUDIO_EMBED_ORIGINS")),
		ProviderBaseURL:              strings.TrimRight(strings.TrimSpace(os.Getenv("STUDIO_PROVIDER_BASE_URL")), "/"),
		ProviderAPIKey:               os.Getenv("STUDIO_PROVIDER_API_KEY"),
		ProviderType:                 strings.ToLower(strings.TrimSpace(firstNonEmpty(os.Getenv("STUDIO_PROVIDER_TYPE"), "openai-compatible"))),
		ProviderChatModel:            strings.TrimSpace(os.Getenv("STUDIO_PROVIDER_CHAT_MODEL")),
		HistoryLimit:                 int(envInt64("STUDIO_HISTORY_LIMIT", 200)),
		SessionNodeLimit:             int(envInt64("STUDIO_SESSION_NODE_LIMIT", 80)),
		SessionURLLimit:              int(envInt64("STUDIO_SESSION_URL_LIMIT", 24)),
		SessionQueueLimit:            int(envInt64NonNeg("STUDIO_SESSION_QUEUE_LIMIT", 0)),
		SessionMessageLimit:          int(envInt64("STUDIO_SESSION_MESSAGE_LIMIT", 24)),
		SessionAssetPrefix:           "session-",
		JobLimit:                     int(envInt64NonNeg("STUDIO_JOB_LIMIT", 0)),
		JobTimeout:                   time.Duration(jobTimeoutMS) * time.Millisecond,
		GatewayFetchTimeout:          time.Duration(gatewayFetchMS) * time.Millisecond,
		JobConcurrency:               int(envInt64NonNeg("STUDIO_JOB_CONCURRENCY", 0)),
		VideoPollInterval:            time.Duration(maxInt64(100, envInt64("STUDIO_VIDEO_POLL_INTERVAL_MS", 4000))) * time.Millisecond,
		VideoPollMaxTransientFailure: int(maxInt64(1, envInt64("STUDIO_VIDEO_POLL_MAX_TRANSIENT_FAILURES", 450))),
		StartedAt:                    time.Now(),
		Version:                      firstNonEmpty(os.Getenv("STUDIO_VERSION"), os.Getenv("npm_package_version"), "1.0.50"),
		MaxBodyBytes:                 envInt64("STUDIO_MAX_BODY_BYTES", 120*1024*1024),
		MaxImageBytes:                envInt64("STUDIO_MAX_IMAGE_BYTES", 32*1024*1024),
		MaxVideoBytes:                envInt64("STUDIO_MAX_VIDEO_BYTES", 256*1024*1024),
		AllowedOrigins:               allowedOrigins,
		LocalWorkspaceToken:          strings.TrimSpace(os.Getenv("STUDIO_LOCAL_WORKSPACE_TOKEN")),
		BootstrapToken:               strings.TrimSpace(firstNonEmpty(os.Getenv("STUDIO_BOOTSTRAP_TOKEN"), os.Getenv("STUDIO_GO_ADMIN_BOOTSTRAP_TOKEN"))),
		BasePath:                     normalizeBasePath(os.Getenv("STUDIO_BASE_PATH")),
		TrustedProxies:               parseTrustedProxies(os.Getenv("STUDIO_TRUSTED_PROXIES")),
		ManualUpdateDir:              manualUpdateDir,
		ManualUpdateRequestFile:      manualUpdateReq,
		ManualUpdateStatusFile:       manualUpdateStatus,
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func envInt64(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

func envInt64NonNeg(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n < 0 {
		return fallback
	}
	return n
}

func envBool(key string, fallback bool) bool {
	raw := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	if raw == "" {
		return fallback
	}
	return raw == "true" || raw == "1"
}

func maxInt64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

func parseOrigins(csv string) []string {
	parts := strings.Split(csv, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		trimmed := strings.TrimRight(strings.TrimSpace(p), "/")
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func normalizeBasePath(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "/" {
		return ""
	}
	if !strings.HasPrefix(trimmed, "/") {
		trimmed = "/" + trimmed
	}
	trimmed = strings.TrimRight(trimmed, "/")
	if trimmed == "" || trimmed == "/" {
		return ""
	}
	return trimmed
}

func parseTrustedProxies(csv string) []*net.IPNet {
	var nets []*net.IPNet
	for _, raw := range strings.Split(csv, ",") {
		item := strings.TrimSpace(raw)
		if item == "" {
			continue
		}
		if strings.Contains(item, "/") {
			if _, cidr, err := net.ParseCIDR(item); err == nil && cidr != nil {
				nets = append(nets, cidr)
			}
			continue
		}
		if ip := net.ParseIP(item); ip != nil {
			bits := 128
			if v4 := ip.To4(); v4 != nil {
				ip = v4
				bits = 32
			}
			nets = append(nets, &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)})
		}
	}
	return nets
}

// --- APIError ---

type APIError struct {
	Code         string
	Message      string
	Status       int
	RetryAfterMS int64
	Details      map[string]any
}

func (e *APIError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return e.Code
}

func errAPI(status int, code, message string) *APIError {
	if message == "" {
		message = code
	}
	return &APIError{Code: code, Message: message, Status: status}
}

// --- Provider Invocation Plan Builder (mirrors scripts/studio-service/providerProfiles.js) ---

type InvocationPlan struct {
	Status           string
	Adapter          string
	Endpoint         string
	RetrieveEndpoint string
	ContentEndpoint  string
	PayloadFormat    string // "json" or "multipart"
	Body             map[string]any
}

func NormalizeProviderType(value string) string {
	t := strings.ToLower(strings.TrimSpace(value))
	switch t {
	case "openai-compatible", "newapi-compatible", "sub2api-compatible", "gemini-compatible", "xai-compatible", "video-compatible":
		return t
	default:
		return "openai-compatible"
	}
}

func BuildJobInvocationPlan(providerType string, job map[string]any, imageDataURLs []string) (InvocationPlan, error) {
	mode := strField(job, "mode")
	route := strField(job, "route")
	model := strField(job, "model")
	prompt := firstNonEmpty(strField(job, "generationPrompt"), strField(job, "prompt"))

	if mode == "video" {
		decision := sqliteauth.ResolveInvocationCompat(providerType, model, "video")
		if decision.Status != "verified" {
			return InvocationPlan{}, errAPI(http.StatusBadRequest, "MODEL_INVOCATION_NOT_VERIFIED", "")
		}
		dur := intField(job, "duration", 5)
		width := intField(job, "width", 0)
		height := intField(job, "height", 0)
		vSize := ""
		if width > 0 && height > 0 {
			vSize = fmt.Sprintf("%dx%d", width, height)
		}
		if decision.Adapter == provider.AdapterOpenAIVideos {
			if dur != 4 && dur != 8 && dur != 12 {
				return InvocationPlan{}, errAPI(http.StatusBadRequest, "VIDEO_DURATION_NOT_SUPPORTED", "")
			}
			if vSize != "" && vSize != "720x1280" && vSize != "1280x720" && vSize != "1024x1792" && vSize != "1792x1024" {
				return InvocationPlan{}, errAPI(http.StatusBadRequest, "VIDEO_SIZE_NOT_SUPPORTED", "")
			}
			body := compactMap(map[string]any{
				"model": model, "prompt": prompt, "seconds": dur, "size": vSize,
			})
			return InvocationPlan{
				Status: "verified", Adapter: decision.Adapter, Endpoint: "/videos",
				RetrieveEndpoint: "/videos/{id}", ContentEndpoint: "/videos/{id}/content",
				PayloadFormat: "multipart", Body: body,
			}, nil
		}
		if decision.Adapter == provider.AdapterXAIVideos {
			if dur > 15 {
				return InvocationPlan{}, errAPI(http.StatusBadRequest, "VIDEO_DURATION_NOT_SUPPORTED", "")
			}
			img := ""
			if len(imageDataURLs) > 0 {
				img = imageDataURLs[0]
			}
			ar := firstNonEmpty(strField(job, "aspectRatio"), videoAspectRatio(width, height))
			res := videoResolution(width, height)
			body := compactMap(map[string]any{
				"model": model, "prompt": prompt, "duration": dur,
				"aspect_ratio": ar, "resolution": res, "image": img,
			})
			return InvocationPlan{
				Status: "verified", Adapter: decision.Adapter, Endpoint: "/videos/generations",
				RetrieveEndpoint: "/videos/{id}", ContentEndpoint: "/videos/{id}/content",
				PayloadFormat: "json", Body: body,
			}, nil
		}
		img := ""
		var imgs []string
		if len(imageDataURLs) > 0 && imageDataURLs[0] != "" {
			img = imageDataURLs[0]
			imgs = []string{img}
		}
		meta := compactMap(map[string]any{
			"aspect_ratio": strField(job, "aspectRatio"), "camera_motion": strField(job, "motion"),
			"style": strField(job, "videoStyle"), "quality_level": strField(job, "videoQuality"),
			"negative_prompt": strField(job, "negativePrompt"),
		})
		body := compactMap(map[string]any{
			"model": model, "prompt": prompt, "size": vSize, "duration": dur,
			"image": img, "n": 1,
		})
		if len(imgs) > 0 {
			body["images"] = imgs
		}
		if len(meta) > 0 {
			body["metadata"] = meta
		}
		return InvocationPlan{
			Status: "verified", Adapter: decision.Adapter, Endpoint: "/video/generations",
			RetrieveEndpoint: "/video/generations/{id}", PayloadFormat: "json", Body: body,
		}, nil
	}

	// Image generation or edit
	decision := sqliteauth.ResolveInvocationCompat(providerType, model, "image")
	if decision.Status != "verified" {
		return InvocationPlan{}, errAPI(http.StatusBadRequest, "MODEL_INVOCATION_NOT_VERIFIED", "")
	}
	if route == "edits" && decision.Adapter != provider.AdapterOpenAIChatImage && decision.Adapter != provider.AdapterGeminiImages {
		lm := strings.ToLower(model)
		if strings.Contains(lm, "dall-e-3") || strings.Contains(lm, "dall_e_3") {
			return InvocationPlan{}, errAPI(http.StatusBadRequest, "IMAGE_EDIT_MODEL_NOT_SUPPORTED", "")
		}
		if err := validateOpenAIImageParams(job); err != nil {
			return InvocationPlan{}, err
		}
		count := intField(job, "count", 1)
		body := map[string]any{
			"model": model, "prompt": prompt, "n": count,
		}
		if decision.Adapter == provider.AdapterOpenAIImages {
			if s := strField(job, "size"); s != "" {
				body["size"] = s
			}
			if q := strField(job, "quality"); q != "" {
				body["quality"] = q
			}
			if f := strField(job, "outputFormat"); f != "" {
				body["output_format"] = f
			}
			if m := strField(job, "moderation"); m != "" {
				body["moderation"] = m
			}
		}
		return InvocationPlan{
			Status: "verified", Adapter: decision.Adapter, Endpoint: "/images/edits",
			PayloadFormat: "multipart", Body: body,
		}, nil
	}

	if decision.Adapter == provider.AdapterGeminiImages {
		parts := []any{map[string]any{"text": prompt}}
		for _, du := range imageDataURLs {
			if inline := dataURLToInlineData(du); inline != nil {
				parts = append(parts, inline)
			}
		}
		genCfg := map[string]any{"responseModalities": []string{"TEXT", "IMAGE"}}
		if ar := imageAspectRatio(strField(job, "size")); ar != "" {
			genCfg["imageConfig"] = map[string]any{"aspectRatio": ar}
		}
		return InvocationPlan{
			Status: "verified", Adapter: decision.Adapter,
			Endpoint:      "/v1beta/models/" + url.PathEscape(model) + ":generateContent",
			PayloadFormat: "json",
			Body: map[string]any{
				"contents":         []any{map[string]any{"parts": parts}},
				"generationConfig": genCfg,
			},
		}, nil
	}

	if decision.Adapter == provider.AdapterOpenAIChatImage {
		var content any = prompt
		if len(imageDataURLs) > 0 {
			arr := []any{map[string]any{"type": "text", "text": prompt}}
			for _, u := range imageDataURLs {
				if u != "" {
					arr = append(arr, map[string]any{"type": "image_url", "image_url": map[string]any{"url": u}})
				}
			}
			content = arr
		}
		body := map[string]any{
			"model": model, "stream": false,
			"messages": []any{map[string]any{"role": "user", "content": content}},
		}
		if ar := imageAspectRatio(strField(job, "size")); ar != "" {
			body["extra_body"] = map[string]any{"google": map[string]any{"image_config": map[string]any{"aspect_ratio": ar}}}
		}
		return InvocationPlan{
			Status: "verified", Adapter: decision.Adapter, Endpoint: "/chat/completions",
			PayloadFormat: "json", Body: body,
		}, nil
	}

	if decision.Adapter == provider.AdapterXAIImages {
		return InvocationPlan{
			Status: "verified", Adapter: decision.Adapter, Endpoint: "/images/generations",
			PayloadFormat: "json",
			Body: compactMap(map[string]any{
				"model": model, "prompt": prompt, "n": 1, "response_format": "b64_json",
				"aspect_ratio": imageAspectRatio(strField(job, "size")),
			}),
		}, nil
	}

	if err := validateOpenAIImageParams(job); err != nil {
		return InvocationPlan{}, err
	}
	return InvocationPlan{
		Status: "verified", Adapter: decision.Adapter, Endpoint: "/images/generations",
		PayloadFormat: "json",
		Body: compactMap(map[string]any{
			"model": model, "prompt": prompt, "size": strField(job, "size"),
			"quality": strField(job, "quality"), "n": 1,
		}),
	}, nil
}

func validateOpenAIImageParams(job map[string]any) error {
	model := strings.ToLower(strField(job, "model"))
	size := strField(job, "size")
	quality := strings.ToLower(strField(job, "quality"))
	count := intField(job, "count", 1)
	if strings.Contains(model, "dall-e-3") || strings.Contains(model, "dall_e_3") {
		if count > 1 {
			return errAPI(http.StatusBadRequest, "IMAGE_COUNT_NOT_SUPPORTED", "")
		}
		if size != "" && size != "1024x1024" && size != "1792x1024" && size != "1024x1792" {
			return errAPI(http.StatusBadRequest, "IMAGE_SIZE_NOT_SUPPORTED", "")
		}
		if quality != "" && quality != "standard" && quality != "hd" {
			return errAPI(http.StatusBadRequest, "IMAGE_QUALITY_NOT_SUPPORTED", "")
		}
	}
	if strings.Contains(model, "gpt-image") {
		if size != "" && size != "auto" && size != "1024x1024" && size != "1536x1024" && size != "1024x1536" {
			return errAPI(http.StatusBadRequest, "IMAGE_SIZE_NOT_SUPPORTED", "")
		}
		if quality != "" && quality != "auto" && quality != "low" && quality != "medium" && quality != "high" {
			return errAPI(http.StatusBadRequest, "IMAGE_QUALITY_NOT_SUPPORTED", "")
		}
	}
	return nil
}

func imageAspectRatio(size string) string {
	switch size {
	case "1024x1024":
		return "1:1"
	case "1536x1024", "1792x1024":
		return "3:2"
	case "1024x1536", "1024x1792":
		return "2:3"
	default:
		return ""
	}
}

func videoAspectRatio(w, h int) string {
	if w == 1280 && h == 720 {
		return "16:9"
	}
	if w == 720 && h == 1280 {
		return "9:16"
	}
	if w > 0 && w == h {
		return "1:1"
	}
	return ""
}

func videoResolution(w, h int) string {
	short := w
	if h > 0 && (short == 0 || h < short) {
		short = h
	}
	if short >= 1080 {
		return "1080p"
	}
	if short >= 720 {
		return "720p"
	}
	if short > 0 {
		return "480p"
	}
	return ""
}

func dataURLToInlineData(val string) map[string]any {
	if !strings.HasPrefix(val, "data:") {
		return nil
	}
	idx := strings.Index(val, ";base64,")
	if idx < 5 {
		return nil
	}
	mime := val[5:idx]
	b64 := strings.NewReplacer(" ", "", "\n", "", "\r", "", "\t", "").Replace(val[idx+8:])
	if _, err := base64.StdEncoding.DecodeString(b64); err != nil {
		return nil
	}
	return map[string]any{"inlineData": map[string]any{"mimeType": mime, "data": b64}}
}

func compactMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for k, v := range in {
		if v == nil {
			continue
		}
		if s, ok := v.(string); ok && s == "" {
			continue
		}
		out[k] = v
	}
	return out
}

func NormalizeGatewayBaseURL(value, providerType string) string {
	raw := strings.TrimRight(strings.TrimSpace(value), "/")
	if providerType == "gemini-compatible" {
		if idx := strings.LastIndex(strings.ToLower(raw), "/v1"); idx >= 0 && (idx+3 == len(raw) || strings.ToLower(raw[idx:]) == "/v1beta") {
			return raw[:idx]
		}
		return raw
	}
	if strings.HasSuffix(raw, "/v1") {
		return raw
	}
	return raw + "/v1"
}

func strField(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	if v, ok := m[key].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

func intField(m map[string]any, key string, fallback int) int {
	if m == nil {
		return fallback
	}
	switch x := m[key].(type) {
	case int:
		return x
	case int64:
		return int(x)
	case float64:
		return int(x)
	case json.Number:
		if n, err := x.Int64(); err == nil {
			return int(n)
		}
	}
	return fallback
}

var (
	secretBearerPattern    = regexp.MustCompile(`(?i)\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]+`)
	secretSkPattern        = regexp.MustCompile(`\b(sk|rk|pk)-[A-Za-z0-9_-]{8,}\b`)
	secretGoogleKeyPattern = regexp.MustCompile(`\bAIza[0-9A-Za-z_-]{12,}\b`)
	secretGoogHdrPattern   = regexp.MustCompile(`(?i)(x-goog-api-key[:=\s]+['"]?)[^\s,;"']+`)
	secretQueryPattern     = regexp.MustCompile(`(?i)((?:[?&]key=|(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|token)=))[^&\s#" '<>]+`)
)

func redactSecret(value string) string {
	if value == "" {
		return ""
	}
	out := secretBearerPattern.ReplaceAllString(value, "$1[REDACTED]")
	out = secretSkPattern.ReplaceAllString(out, "$1-[REDACTED]")
	out = secretGoogleKeyPattern.ReplaceAllString(out, "[REDACTED_API_KEY]")
	out = secretGoogHdrPattern.ReplaceAllString(out, "$1[REDACTED]")
	out = secretQueryPattern.ReplaceAllString(out, "$1[REDACTED]")
	return out
}

func toErrorStatus(err error) (int, string, int64, map[string]any) {
	var ae *APIError
	if errors.As(err, &ae) {
		return ae.Status, ae.Code, ae.RetryAfterMS, ae.Details
	}
	var sae *sqliteauth.AuthError
	if errors.As(err, &sae) {
		return sae.Status, sae.Code, sae.RetryAfterMS, sae.Details
	}
	return http.StatusInternalServerError, "STUDIO_HISTORY_FAILED", 0, nil
}
