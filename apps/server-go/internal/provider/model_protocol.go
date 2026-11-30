package provider

import "strings"

const (
	AdapterOpenAIImages    = "openai-images"
	AdapterOpenAIChatImage = "openai-chat-images"
	AdapterGeminiImages    = "gemini-images"
	AdapterXAIImages       = "xai-images"
	AdapterOpenAIVideos    = "openai-videos"
	AdapterXAIVideos       = "xai-videos"
	AdapterNewAPITaskVideo = "newapi-task-video"
)

type InvocationDecision struct {
	Status  string `json:"status"`
	Adapter string `json:"adapter,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

// AnnotateModels keeps discovery separate from executable protocol support.
// A model returned by /models is selectable only when its mode is verified.
func AnnotateModels(providerType string, models []map[string]any) []map[string]any {
	annotated := make([]map[string]any, 0, len(models))
	for _, source := range models {
		model := make(map[string]any, len(source)+2)
		for key, value := range source {
			model[key] = value
		}
		id, _ := model["id"].(string)
		model["discoveryStatus"] = "discovered"
		model["invocations"] = map[string]InvocationDecision{
			"image": ResolveInvocation(providerType, id, "image", model),
			"video": ResolveInvocation(providerType, id, "video", model),
		}
		annotated = append(annotated, model)
	}
	return annotated
}

func ResolveInvocation(providerType, modelID, mode string, meta map[string]any) InvocationDecision {
	providerType = strings.ToLower(strings.TrimSpace(providerType))
	model := strings.ToLower(strings.TrimSpace(modelID))
	mode = strings.ToLower(strings.TrimSpace(mode))
	if model == "" {
		return unsupportedInvocation("Model id is empty")
	}

	switch mode {
	case "image":
		if providerType == "xai-compatible" && isXAIImageModel(model) {
			return verifiedInvocation(AdapterXAIImages)
		}
		if providerType == "gemini-compatible" && (isGeminiImageModel(model) || metaIndicatesImage(meta)) {
			return verifiedInvocation(AdapterGeminiImages)
		}
		if supportsOpenAIChatImageRoute(providerType) && isChatImageModel(model) {
			return verifiedInvocation(AdapterOpenAIChatImage)
		}
		if supportsOpenAIImageRoute(providerType) && (isDirectImageModel(model) || (metaIndicatesImage(meta) && !metaIndicatesVideo(meta))) {
			return verifiedInvocation(AdapterOpenAIImages)
		}
	case "video":
		if providerType == "xai-compatible" && isXAIVideoModel(model) {
			return verifiedInvocation(AdapterXAIVideos)
		}
		if supportsOpenAIVideoRoute(providerType) && isSoraModel(model) {
			return verifiedInvocation(AdapterOpenAIVideos)
		}
		if supportsNewAPITaskRoute(providerType) && (isTaskVideoModel(model) || metaIndicatesVideo(meta)) {
			return verifiedInvocation(AdapterNewAPITaskVideo)
		}
	default:
		return unsupportedInvocation("Unknown generation mode")
	}

	return unsupportedInvocation("No verified invocation adapter for this provider and model")
}

func verifiedInvocation(adapter string) InvocationDecision {
	return InvocationDecision{Status: "verified", Adapter: adapter}
}

func unsupportedInvocation(reason string) InvocationDecision {
	return InvocationDecision{Status: "unsupported", Reason: reason}
}

func supportsOpenAIImageRoute(providerType string) bool {
	switch providerType {
	case "openai-compatible", "newapi-compatible", "sub2api-compatible":
		return true
	default:
		return false
	}
}

func supportsOpenAIChatImageRoute(providerType string) bool {
	switch providerType {
	case "openai-compatible", "newapi-compatible", "sub2api-compatible":
		return true
	default:
		return false
	}
}

func supportsOpenAIVideoRoute(providerType string) bool {
	switch providerType {
	case "openai-compatible", "newapi-compatible", "sub2api-compatible":
		return true
	default:
		return false
	}
}

func supportsNewAPITaskRoute(providerType string) bool {
	return providerType == "newapi-compatible" || providerType == "sub2api-compatible"
}

func metaTags(meta map[string]any) []string {
	if len(meta) == 0 {
		return nil
	}
	var out []string
	for _, key := range []string{"type", "modality", "category"} {
		if s, ok := meta[key].(string); ok && s != "" {
			out = append(out, strings.ToLower(s))
		}
	}
	appendSlice := func(raw any) {
		switch items := raw.(type) {
		case []string:
			for _, item := range items {
				if item != "" {
					out = append(out, strings.ToLower(item))
				}
			}
		case []any:
			for _, item := range items {
				if s, ok := item.(string); ok && s != "" {
					out = append(out, strings.ToLower(s))
				}
			}
		}
	}
	appendSlice(meta["supported_endpoint_types"])
	if arch, ok := meta["architecture"].(map[string]any); ok {
		appendSlice(arch["output_modalities"])
	}
	return out
}

func metaIndicatesImage(meta map[string]any) bool {
	for _, tag := range metaTags(meta) {
		if tag == "image" || tag == "images" || strings.Contains(tag, "dall-e") || strings.Contains(tag, "image-generation") {
			return true
		}
	}
	return false
}

func metaIndicatesVideo(meta map[string]any) bool {
	for _, tag := range metaTags(meta) {
		if tag == "video" || tag == "videos" || strings.Contains(tag, "video-generation") {
			return true
		}
	}
	return false
}

func isDirectImageModel(model string) bool {
	return (strings.Contains(model, "grok") && strings.Contains(model, "image")) || containsAny(model,
		"gpt-image", "gpt-4o-image", "gpt_4o_image", "chatgpt-image", "chatgpt_image",
		"sora-image", "sora_image", "dall-e", "dall_e", "grok-imagine-image", "imagen",
		"seedream", "flux", "ideogram", "recraft", "stable-diffusion", "stable_diffusion",
		"sdxl", "sd3", "doubao-image", "doubao_image", "qwen-image", "qwen_image", "wanx",
		"cogview", "kolors", "hunyuan-image", "hunyuan_image", "midjourney", "mj-imagine",
		"mj_imagine", "playground", "firefly", "leonardo", "hidream", "photon", "omnigen", "janus",
	) || isJimengImageModel(model)
}

func isChatImageModel(model string) bool {
	return strings.Contains(model, "nano-banana") || strings.Contains(model, "nano_banana") ||
		(strings.Contains(model, "gemini") && strings.Contains(model, "image"))
}

func isGeminiImageModel(model string) bool {
	return strings.Contains(model, "gemini") && strings.Contains(model, "image")
}

func isXAIImageModel(model string) bool {
	return strings.Contains(model, "grok") && strings.Contains(model, "image")
}

func isXAIVideoModel(model string) bool {
	return strings.Contains(model, "grok") && strings.Contains(model, "video")
}

func isSoraModel(model string) bool {
	return strings.Contains(model, "sora")
}

func isTaskVideoModel(model string) bool {
	return containsAny(model,
		"veo", "kling", "seedance", "vidu", "hailuo", "hunyuan-video", "hunyuan_video",
		"pixverse", "pika", "runway", "dreamina",
	) || isJimengVideoModel(model) ||
		((strings.Contains(model, "wan") || strings.Contains(model, "minimax") || strings.Contains(model, "luma")) && hasVideoMarker(model))
}

func isJimengImageModel(model string) bool {
	return strings.Contains(model, "jimeng") && !hasVideoMarker(model) &&
		containsAny(model, "high_aes", "image", "imagegen")
}

func isJimengVideoModel(model string) bool {
	return strings.Contains(model, "jimeng") && (hasVideoMarker(model) || strings.Contains(model, "v30"))
}

func hasVideoMarker(model string) bool {
	return containsAny(model, "video", "t2v", "i2v", "ti2v", "vgfm")
}

func containsAny(value string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(value, needle) {
			return true
		}
	}
	return false
}
