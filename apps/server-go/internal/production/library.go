package production

import (
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var (
	localLibImagePattern = regexp.MustCompile(`^(?:\./)?/?images/(.+)\.(png|jpe?g)$`)
	safeAssetIDPattern   = regexp.MustCompile(`^/studio-api/(?:history|community-prompts)/[a-zA-Z0-9_-]{8,80}/assets/[0-9]{1,3}\.(?:png|jpe?g|webp|mp4|webm)$`)
)

var LibraryLicense = map[string]any{
	"name":   "社区提示词模板 · CC BY 4.0",
	"spdx":   "CC-BY-4.0",
	"url":    "https://creativecommons.org/licenses/by/4.0/",
	"notice": "提示词模板内容来自公开社区，遵循 CC BY 4.0 许可证；使用和改编时请保留原作者或来源归属。",
}

var PromptPresets = []map[string]any{
	{"id": "image-product-poster", "mode": "image", "title": "产品海报", "tag": "product", "prompt": "生成一张高级产品海报：主体清晰居中，保留产品真实结构和材质，使用精致棚拍光线，背景干净，有足够标题留白，整体适合商业投放。"},
	{"id": "image-social-cover", "mode": "image", "title": "社媒封面", "tag": "social", "prompt": "生成一张社媒封面图：画面有强焦点，版式现代，颜色鲜明但不过度，预留短标题空间，光影精致，适合内容平台、短视频或活动封面。"},
	{"id": "image-portrait", "mode": "image", "title": "头像写真", "tag": "portrait", "prompt": "生成一张精修头像写真：保留自然肤质和真实五官，眼神有表达力，背景干净，柔和侧光，气质自信，成片接近高端编辑写真。"},
	{"id": "image-commerce-main", "mode": "image", "title": "电商主图", "tag": "commerce", "prompt": "生成一张电商主图：保持产品身份不变，提升光线和质感，去除杂乱元素，主体居中清楚，画面适合商城首图展示。"},
	{"id": "video-product-spot", "mode": "video", "title": "产品短片", "prompt": "生成一段 5 秒产品广告视频：产品保持真实结构和材质，镜头缓慢推进，精致棚拍光线，背景干净，有高级商业感，运动稳定，不要文字水印。"},
	{"id": "video-cinematic-shot", "mode": "video", "title": "电影镜头", "prompt": "生成一段电影感视频：主体清晰，浅景深，柔和逆光，镜头缓慢横移，环境有真实空间层次，动作自然，画面稳定。"},
	{"id": "video-architecture-tour", "mode": "video", "title": "建筑漫游", "prompt": "生成一段建筑空间漫游视频：镜头沿空间轴线缓慢前进，保持垂直线稳定，展示材质、光线和空间尺度，真实摄影风格。"},
	{"id": "video-social-motion", "mode": "video", "title": "社媒动态", "prompt": "生成一段适合短视频封面的动态视频：主体有轻微动作，镜头节奏清晰，色彩干净，第一秒抓人，画面不要出现字幕或水印。"},
}

var VideoInspirations = []map[string]any{
	{"id": "video-product-launch", "kind": "video-inspiration", "title": "产品发布短片", "intent": "商业广告", "summary": "棚拍质感，镜头推近，突出材质和卖点。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-product-launch.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-product-launch.webp", "prompt": "生成一段 5 秒产品发布短片：产品保持真实结构和材质，镜头从中景缓慢推近到细节特写，背景干净，灯光有高级棚拍质感，画面稳定，不出现字幕、水印或变形。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 24, "videoMotion": "push_in", "videoStyle": "product_ad", "videoQuality": "high", "negativePrompt": "文字、水印、畸变、产品结构变化、手指遮挡"},
	{"id": "video-social-hook", "kind": "video-inspiration", "title": "社媒开场钩子", "intent": "短视频封面", "summary": "第一秒有动作，竖屏抓人，适合社媒投放。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-social-hook.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-social-hook.webp", "prompt": "生成一段适合社媒开场的 5 秒竖屏视频：主体在第一秒有清晰动作，镜头轻微前推，色彩干净，节奏明确，画面有封面感，不出现字幕或平台水印。", "videoAspect": "9:16", "videoDuration": 5, "videoFps": 24, "videoMotion": "push_in", "videoStyle": "realistic", "videoQuality": "standard", "negativePrompt": "字幕、水印、过度闪烁、脸部变形、背景穿帮"},
	{"id": "video-architecture-walkthrough", "kind": "video-inspiration", "title": "建筑空间漫游", "intent": "空间展示", "summary": "沿空间轴线前进，展示材质、光线和尺度。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-architecture-walkthrough.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-architecture-walkthrough.webp", "prompt": "生成一段建筑空间漫游视频：镜头沿空间轴线缓慢前进，保持垂直线稳定，展示墙面材质、自然光线和空间尺度，真实摄影风格，运动顺滑。", "videoAspect": "16:9", "videoDuration": 10, "videoFps": 24, "videoMotion": "push_in", "videoStyle": "realistic", "videoQuality": "high", "negativePrompt": "透视扭曲、墙体变形、漂浮家具、文字水印"},
	{"id": "video-cinematic-portrait", "kind": "video-inspiration", "title": "电影感人物镜头", "intent": "人物氛围", "summary": "浅景深、逆光、轻微横移，突出情绪。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-cinematic-portrait.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-cinematic-portrait.webp", "prompt": "生成一段电影感人物视频：主体表情自然，浅景深，柔和逆光，镜头缓慢横移，背景有真实空间层次，动作克制，画面稳定，有胶片质感。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 24, "videoMotion": "pan", "videoStyle": "cinematic", "videoQuality": "high", "negativePrompt": "脸部变形、多余手指、眼神漂移、字幕、水印"},
	{"id": "video-ui-flow", "kind": "video-inspiration", "title": "界面操作演示", "intent": "产品功能", "summary": "干净界面，模拟点击和状态切换。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-ui-flow.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-ui-flow.webp", "prompt": "生成一段产品界面操作演示视频：界面清晰，镜头固定，按钮和面板状态自然切换，动效克制，像真实软件录屏的高级演示，不出现多余文字或水印。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 30, "videoMotion": "static", "videoStyle": "product_ad", "videoQuality": "standard", "negativePrompt": "乱码文字、错位界面、闪烁、鼠标变形、水印"},
	{"id": "video-food-closeup", "kind": "video-inspiration", "title": "美食细节特写", "intent": "餐饮内容", "summary": "微距、热气、材质流动，适合菜单宣传。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-food-closeup.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-food-closeup.webp", "prompt": "生成一段美食微距特写视频：镜头缓慢推近，能看到食物表面质感、热气和轻微流动，光线温暖自然，背景简洁，画面真实诱人。", "videoAspect": "9:16", "videoDuration": 5, "videoFps": 24, "videoMotion": "push_in", "videoStyle": "realistic", "videoQuality": "high", "negativePrompt": "过度油腻、食物变形、文字、水印、餐具穿模"},
	{"id": "video-fashion-turntable", "kind": "video-inspiration", "title": "服饰环绕展示", "intent": "电商种草", "summary": "人物或单品环绕，展示轮廓和材质。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-fashion-turntable.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-fashion-turntable.webp", "prompt": "生成一段服饰环绕展示视频：主体保持稳定，镜头轻微环绕，展示衣料质感、廓形和细节，光线干净，动作自然，适合电商和种草短片。", "videoAspect": "9:16", "videoDuration": 5, "videoFps": 24, "videoMotion": "orbit", "videoStyle": "realistic", "videoQuality": "standard", "negativePrompt": "肢体变形、衣服融化、图案漂移、文字水印"},
	{"id": "video-animation-mascot", "kind": "video-inspiration", "title": "角色动画循环", "intent": "IP角色", "summary": "轻动作循环，适合品牌角色和表情包。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-animation-mascot.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-animation-mascot.webp", "prompt": "生成一段角色动画循环视频：角色保持一致，做一个轻微挥手或点头动作，动作可循环，背景简洁，表情友好，画面干净，不出现字幕或水印。", "videoAspect": "1:1", "videoDuration": 5, "videoFps": 24, "videoMotion": "static", "videoStyle": "animation", "videoQuality": "standard", "negativePrompt": "角色漂移、五官变化、肢体断裂、文字、水印"},
	{"id": "video-event-kv-motion", "kind": "video-inspiration", "title": "活动主视觉动态化", "intent": "营销物料", "summary": "把主视觉做成轻动态，适合投屏和社媒。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-event-kv-motion.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-event-kv-motion.webp", "prompt": "生成一段活动主视觉动态视频：保留主视觉主体，背景元素轻微漂移，光影有层次，镜头缓慢拉远，适合大屏和社媒投放，不出现额外文字或水印。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 24, "videoMotion": "pull_out", "videoStyle": "cinematic", "videoQuality": "standard", "negativePrompt": "文字错乱、主体变形、过度粒子、水印"},
	{"id": "video-scene-establishing", "kind": "video-inspiration", "title": "场景建立镜头", "intent": "故事开场", "summary": "从环境到主体，建立氛围和叙事空间。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-scene-establishing.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-scene-establishing.webp", "prompt": "生成一段故事开场的场景建立镜头：镜头从环境缓慢移动到主体，空间层次清楚，光线自然，有电影感，动作克制，适合作为短片第一镜。", "videoAspect": "16:9", "videoDuration": 10, "videoFps": 24, "videoMotion": "pan", "videoStyle": "cinematic", "videoQuality": "high", "negativePrompt": "镜头抖动、主体消失、空间变形、字幕、水印"},
	{"id": "video-fpv-canyon", "kind": "video-inspiration", "title": "FPV 峡谷穿梭", "intent": "航拍奇观", "summary": "第一视角高速掠过岩壁与瀑布，空间纵深强烈。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-fpv-canyon.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-fpv-canyon.webp", "prompt": "生成一段 5 秒 FPV 峡谷穿梭航拍视频：第一视角无人机贴近陡峭岩壁与飞瀑高速掠过，空间纵深强烈，阳光穿过水雾形成丁达尔光束，运动流畅稳定，真实航拍摄影质感，不出现字幕或水印。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 24, "videoMotion": "push_in", "videoStyle": "cinematic", "videoQuality": "high", "negativePrompt": "画面卡顿、几何扭曲、撞墙穿模、字幕、水印"},
	{"id": "video-cyber-rain-street", "kind": "video-inspiration", "title": "霓虹雨夜街景", "intent": "氛围叙事", "summary": "湿润地面倒映霓虹灯牌，镜头平稳前推。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-cyber-rain-street.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-cyber-rain-street.webp", "prompt": "生成一段 5 秒霓虹雨夜街景视频：细雨夜色中的城市巷道，湿润柏油路面清晰倒映霓虹光影，镜头平稳前推，景深层次分明，雨丝与薄雾自然流动，电影感调色，不出现乱码招牌、字幕或水印。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 24, "videoMotion": "push_in", "videoStyle": "cinematic", "videoQuality": "high", "negativePrompt": "乱码文字、闪烁噪点、人物畸变、字幕、水印"},
	{"id": "video-ink-fluid-art", "kind": "video-inspiration", "title": "水墨流金演化", "intent": "国风视觉", "summary": "宣纸上墨韵与金粉自然晕染流动，适合片头包装。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-ink-fluid-art.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-ink-fluid-art.webp", "prompt": "生成一段 5 秒国风意境水墨流金视频：生宣纸肌理上浓淡墨韵与细腻金粉随水流自然晕染、舒展旋转，镜头轻微环绕推近，留白克制高级，东方美学片头质感，不出现文字或水印。", "videoAspect": "16:9", "videoDuration": 5, "videoFps": 24, "videoMotion": "orbit", "videoStyle": "animation", "videoQuality": "high", "negativePrompt": "生硬贴图、色块闪烁、多余汉字、现代元素、水印"},
	{"id": "video-macro-watchwork", "kind": "video-inspiration", "title": "精密机芯微距", "intent": "奢品微距", "summary": "微距浅景深展现齿轮擒纵机械律动与金属光泽。", "sourceLabel": "开源视频模板 · CC BY 4.0", "image": "/studio-api/library-assets/videos/video-macro-watchwork.webp", "thumbnail": "/studio-api/library-assets/thumbs/videos/video-macro-watchwork.webp", "prompt": "生成一段 5 秒精密机械表机芯微距视频：极浅景深特写展现游丝、齿轮组与擒纵机构的规律运转，拉丝精钢与倒角黄铜折射细腻冷暖高光，镜头缓缓推近，奢品商业摄影质感，不出现文字或水印。", "videoAspect": "1:1", "videoDuration": 5, "videoFps": 30, "videoMotion": "push_in", "videoStyle": "product_ad", "videoQuality": "high", "negativePrompt": "齿轮穿模、金属融化、抖动模糊、文字、水印"},
}

func (u *UserStore) ReadVisibleCommunityPrompts(auth *AuthContext) ([]map[string]any, error) {
	if auth == nil || auth.UserKey == "" {
		return []map[string]any{}, nil
	}
	own, err := u.ReadCommunityPrompts(auth.UserDir)
	if err != nil {
		return nil, err
	}
	pub, err := u.ListPublicCommunityPrompts(*auth)
	if err != nil {
		return nil, err
	}
	pubIDs := make(map[string]bool, len(pub))
	for _, item := range pub {
		pubIDs[strField(item, "id")] = true
	}
	merged := make([]map[string]any, 0, len(pub)+len(own))
	merged = append(merged, pub...)
	for _, item := range own {
		if pubIDs[strField(item, "id")] {
			continue
		}
		cloned := make(map[string]any, len(item)+2)
		for k, v := range item {
			cloned[k] = v
		}
		cloned["visibility"] = "private"
		cloned["canWithdraw"] = false
		merged = append(merged, cloned)
	}
	return merged, nil
}

func (u *UserStore) readLibraryJSON(name string) map[string]any {
	p := filepath.Join(u.cfg.LibraryDir, name)
	if raw, err := os.ReadFile(p); err == nil {
		var m map[string]any
		if parseRootJSON(raw, &m) == nil && m != nil {
			return m
		}
	}
	if u.cfg.StaticFS != nil {
		if raw, err := fs.ReadFile(u.cfg.StaticFS, name); err == nil {
			var m map[string]any
			if parseRootJSON(raw, &m) == nil && m != nil {
				return m
			}
		}
	}
	return map[string]any{"cases": []any{}}
}

var allowedLibraryExts = map[string]bool{
	"png":  true,
	"jpg":  true,
	"jpeg": true,
	"webp": true,
	"svg":  true,
}

func (u *UserStore) resolveLibraryAssetFile(segments []string) string {
	if len(segments) == 0 {
		return ""
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(segments[len(segments)-1]), "."))
	if !allowedLibraryExts[ext] {
		return ""
	}
	for _, dir := range u.cfg.LibraryAssetDirs {
		evalDir, err := filepath.EvalSymlinks(dir)
		if err != nil {
			continue
		}
		full := filepath.Join(append([]string{dir}, segments...)...)
		evalFull, err := filepath.EvalSymlinks(full)
		if err != nil {
			continue
		}
		rel, err := filepath.Rel(evalDir, evalFull)
		if err != nil || rel == "." || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
			continue
		}
		if info, err := os.Stat(evalFull); err == nil && info.Mode().IsRegular() {
			return evalFull
		}
	}
	return ""
}

func (u *UserStore) libraryAssetExists(raw string) bool {
	if !strings.HasPrefix(strings.ToLower(raw), "/studio-api/library-assets/") {
		return false
	}
	trimmed := raw[len("/studio-api/library-assets/"):]
	decoded, err := url.PathUnescape(trimmed)
	if err != nil {
		return false
	}
	segs := safeLibrarySegments(decoded)
	if len(segs) == 0 {
		return false
	}
	if u.resolveLibraryAssetFile(segs) != "" {
		return true
	}
	if u.cfg.StaticFS != nil {
		f, err := u.cfg.StaticFS.Open("images/" + strings.Join(segs, "/"))
		if err == nil {
			_ = f.Close()
			return true
		}
	}
	return false
}

func safeLibrarySegments(raw string) []string {
	parts := strings.Split(strings.ReplaceAll(raw, "\\", "/"), "/")
	var segs []string
	for _, p := range parts {
		if p == "" {
			continue
		}
		if p == ".." || p == "." || strings.ContainsRune(p, '\x00') {
			return nil
		}
		segs = append(segs, p)
	}
	return segs
}

func protectedLibraryAssetURL(value string) string {
	raw := strings.TrimSpace(value)
	if raw == "" {
		return ""
	}
	lower := strings.ToLower(raw)
	if strings.HasPrefix(lower, "/studio-api/library-assets/") {
		return raw
	}
	if safeAssetIDPattern.MatchString(raw) {
		return raw
	}
	if strings.HasPrefix(lower, "./images/") {
		return "/studio-api/library-assets/" + raw[len("./images/"):]
	}
	if strings.HasPrefix(lower, "/images/") {
		return "/studio-api/library-assets/" + raw[len("/images/"):]
	}
	if strings.HasPrefix(lower, "images/") {
		return "/studio-api/library-assets/" + raw[len("images/"):]
	}
	if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
		return raw
	}
	return ""
}

func (u *UserStore) libraryAssetExistsWithIndex(raw string, index map[string]bool) bool {
	if index == nil {
		return u.libraryAssetExists(raw)
	}
	if !strings.HasPrefix(strings.ToLower(raw), "/studio-api/library-assets/") {
		return false
	}
	trimmed := raw[len("/studio-api/library-assets/"):]
	decoded, err := url.PathUnescape(trimmed)
	if err != nil {
		return false
	}
	segs := safeLibrarySegments(decoded)
	if len(segs) == 0 {
		return false
	}
	return index[strings.Join(segs, "/")]
}

func (u *UserStore) protectedLibraryThumbnailURLWithIndex(item map[string]any, assetIndex map[string]bool) string {
	direct := protectedLibraryAssetURL(firstNonEmpty(strField(item, "thumbnail"), strField(item, "thumb"), strField(item, "thumbnail_url"), strField(item, "thumbnailUrl")))
	if direct != "" && (strings.HasPrefix(direct, "http://") || strings.HasPrefix(direct, "https://") || u.libraryAssetExistsWithIndex(direct, assetIndex)) {
		return direct
	}
	rawImg := firstNonEmpty(strField(item, "image"), strField(item, "image_url"))
	localImg := protectedLibraryAssetURL(rawImg)
	if strings.HasPrefix(localImg, "http://") || strings.HasPrefix(localImg, "https://") ||
		strings.HasPrefix(localImg, "/studio-api/history/") || strings.HasPrefix(localImg, "/studio-api/community-prompts/") {
		return localImg
	}
	if strings.Contains(strings.ToLower(rawImg), "thumbs/") {
		return localImg
	}
	if m := localLibImagePattern.FindStringSubmatch(rawImg); len(m) == 3 {
		gen := "/studio-api/library-assets/thumbs/" + m[1] + ".webp"
		if u.libraryAssetExistsWithIndex(gen, assetIndex) {
			return gen
		}
	}
	if u.libraryAssetExistsWithIndex(localImg, assetIndex) {
		return localImg
	}
	return ""
}

func (u *UserStore) protectedLibraryThumbnailURL(item map[string]any) string {
	return u.protectedLibraryThumbnailURLWithIndex(item, nil)
}

func (u *UserStore) sanitizeLibrarySummaryWithIndex(item map[string]any, assetIndex map[string]bool) map[string]any {
	img := protectedLibraryAssetURL(firstNonEmpty(strField(item, "image"), strField(item, "image_url")))
	thumb := u.protectedLibraryThumbnailURLWithIndex(item, assetIndex)
	srcURL := firstNonEmpty(strField(item, "sourceUrl"), strField(item, "githubUrl"), strField(item, "sourceRepository"))
	if len(srcURL) > 600 {
		srcURL = srcURL[:600]
	}
	vis := "private"
	if strField(item, "visibility") == "public" {
		vis = "public"
	}
	ur := strField(item, "userReaction")
	if ur != "up" && ur != "down" {
		ur = ""
	}
	reactions := item["reactions"]
	if reactions == nil {
		reactions = map[string]any{"up": 0, "down": 0}
	}
	gen := item["generation"]
	if gen == nil {
		gen = map[string]any{}
	}
	return map[string]any{
		"id":                     item["id"],
		"title":                  limitText(strField(item, "title"), 180),
		"image":                  img,
		"thumbnail":              thumb,
		"imageAlt":               limitText(strField(item, "imageAlt"), 240),
		"sourceLabel":            limitText(strField(item, "sourceLabel"), 120),
		"sourceName":             limitText(strField(item, "sourceName"), 120),
		"promptPreview":          limitText(firstNonEmpty(strField(item, "promptPreview"), strField(item, "prompt")), 160),
		"kind":                   limitText(strField(item, "kind"), 80),
		"visibility":             vis,
		"canWithdraw":            item["canWithdraw"] == true,
		"category":               limitText(strField(item, "category"), 120),
		"styles":                 limitStringSlice(item["styles"], 8, 80),
		"scenes":                 limitStringSlice(item["scenes"], 8, 80),
		"featured":               truthyVal(item["featured"]),
		"external":               truthyVal(item["external"]),
		"sourceUrl":              srcURL,
		"sourceLicense":          LibraryLicense["spdx"],
		"attributionRequired":    item["attributionRequired"] != false,
		"imageUnavailable":       truthyVal(item["imageUnavailable"]),
		"imageUnavailableReason": limitText(strField(item, "imageUnavailableReason"), 120),
		"riskTags":               limitStringSlice(item["riskTags"], 8, 80),
		"createdAt":              limitText(strField(item, "createdAt"), 60),
		"updatedAt":              limitText(strField(item, "updatedAt"), 60),
		"note":                   multilineLimit(item["note"], 800),
		"generationPrompt":       multilineLimit(item["generationPrompt"], PromptMaxLength),
		"generation":             gen,
		"reactions":              reactions,
		"copied":                 max(0, intField(item, "copied", 0)),
		"shared":                 max(0, intField(item, "shared", 0)),
		"userReaction":           ur,
	}
}

func (u *UserStore) sanitizeLibrarySummary(item map[string]any) map[string]any {
	return u.sanitizeLibrarySummaryWithIndex(item, nil)
}

func (u *UserStore) SanitizeLibraryDetail(item map[string]any) map[string]any {
	out := u.sanitizeLibrarySummary(item)
	out["prompt"] = multilineLimit(item["prompt"], PromptMaxLength)
	return out
}

type staticLibrarySnapshot struct {
	fingerprint string
	rawCases    []map[string]any
	summaries   []map[string]any
	categories  []string
	styles      []string
	scenes      []string
}

func statFingerprint(path string) string {
	info, err := os.Stat(path)
	if err != nil {
		return "missing"
	}
	return fmt.Sprintf("%d:%d", info.Size(), info.ModTime().UnixNano())
}

func (u *UserStore) staticLibraryFingerprint() string {
	var b strings.Builder
	b.WriteString(u.cfg.LibraryDir)
	b.WriteByte('|')
	b.WriteString(statFingerprint(filepath.Join(u.cfg.LibraryDir, "cases.json")))
	b.WriteByte('|')
	b.WriteString(statFingerprint(filepath.Join(u.cfg.LibraryDir, "inspirations.json")))
	for _, dir := range u.cfg.LibraryAssetDirs {
		b.WriteByte('|')
		b.WriteString(dir)
		b.WriteByte(':')
		b.WriteString(statFingerprint(dir))
		b.WriteByte('/')
		b.WriteString(statFingerprint(filepath.Join(dir, "thumbs")))
	}
	return b.String()
}

func (u *UserStore) buildLibraryAssetIndex() map[string]bool {
	index := make(map[string]bool, 1024)
	for _, dir := range u.cfg.LibraryAssetDirs {
		evalDir, err := filepath.EvalSymlinks(dir)
		if err != nil {
			continue
		}
		_ = filepath.WalkDir(evalDir, func(path string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return nil
			}
			if d.Type()&fs.ModeSymlink != 0 {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.IsDir() {
				return nil
			}
			ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(d.Name()), "."))
			if !allowedLibraryExts[ext] {
				return nil
			}
			rel, err := filepath.Rel(evalDir, path)
			if err != nil || rel == "." || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
				return nil
			}
			index[filepath.ToSlash(rel)] = true
			return nil
		})
	}
	if u.cfg.StaticFS != nil {
		_ = fs.WalkDir(u.cfg.StaticFS, "images", func(path string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil || d.IsDir() {
				return nil
			}
			ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(d.Name()), "."))
			if !allowedLibraryExts[ext] {
				return nil
			}
			rel := strings.TrimPrefix(path, "images/")
			if rel != "" && rel != path {
				index[rel] = true
			}
			return nil
		})
	}
	return index
}

func (u *UserStore) loadStaticLibrarySnapshot() *staticLibrarySnapshot {
	fp := u.staticLibraryFingerprint()
	u.libCacheMu.RLock()
	if u.libCache != nil && u.libCache.fingerprint == fp {
		snap := u.libCache
		u.libCacheMu.RUnlock()
		return snap
	}
	u.libCacheMu.RUnlock()

	u.libCacheMu.Lock()
	defer u.libCacheMu.Unlock()
	if u.libCache != nil && u.libCache.fingerprint == fp {
		return u.libCache
	}

	localData := u.readLibraryJSON("cases.json")
	inspData := u.readLibraryJSON("inspirations.json")
	assetIndex := u.buildLibraryAssetIndex()

	var rawCases []map[string]any
	for _, src := range []map[string]any{localData, inspData} {
		if arr, ok := src["cases"].([]any); ok {
			for _, item := range arr {
				if m, ok := item.(map[string]any); ok && m["id"] != nil {
					rawCases = append(rawCases, m)
				}
			}
		}
	}

	summaries := make([]map[string]any, 0, len(rawCases))
	catSet := map[string]bool{}
	styleSet := map[string]bool{}
	sceneSet := map[string]bool{}
	for _, cat := range extractStrings(localData["categories"]) {
		catSet[cat] = true
	}
	for _, cat := range extractStrings(inspData["categories"]) {
		catSet[cat] = true
	}
	for _, raw := range rawCases {
		c := u.sanitizeLibrarySummaryWithIndex(raw, assetIndex)
		summaries = append(summaries, c)
		if cat := strField(c, "category"); cat != "" {
			catSet[cat] = true
		}
		for _, s := range limitStringSlice(c["styles"], 8, 80) {
			styleSet[s] = true
		}
		for _, s := range limitStringSlice(c["scenes"], 8, 80) {
			sceneSet[s] = true
		}
	}

	snap := &staticLibrarySnapshot{
		fingerprint: fp,
		rawCases:    rawCases,
		summaries:   summaries,
		categories:  sortedKeys(catSet),
		styles:      sortedKeys(styleSet),
		scenes:      sortedKeys(sceneSet),
	}
	u.libCache = snap
	return snap
}

func (u *UserStore) ReadLibrary(auth *AuthContext) ([]map[string]any, map[string]any, error) {
	communityCases, err := u.ReadVisibleCommunityPrompts(auth)
	if err != nil {
		return nil, nil, err
	}
	snap := u.loadStaticLibrarySnapshot()

	rawCases := make([]map[string]any, 0, len(communityCases)+len(snap.rawCases))
	rawCases = append(rawCases, communityCases...)
	rawCases = append(rawCases, snap.rawCases...)

	cases := make([]map[string]any, 0, len(communityCases)+len(snap.summaries))
	catSet := make(map[string]bool, len(snap.categories))
	styleSet := make(map[string]bool, len(snap.styles))
	sceneSet := make(map[string]bool, len(snap.scenes))
	for _, cat := range snap.categories {
		catSet[cat] = true
	}
	for _, s := range snap.styles {
		styleSet[s] = true
	}
	for _, s := range snap.scenes {
		sceneSet[s] = true
	}
	for _, raw := range communityCases {
		c := u.sanitizeLibrarySummary(raw)
		cases = append(cases, c)
		if cat := strField(c, "category"); cat != "" {
			catSet[cat] = true
		}
		for _, s := range limitStringSlice(c["styles"], 8, 80) {
			styleSet[s] = true
		}
		for _, s := range limitStringSlice(c["scenes"], 8, 80) {
			sceneSet[s] = true
		}
	}
	cases = append(cases, snap.summaries...)

	presetSummaries := make([]map[string]any, 0, len(PromptPresets))
	for _, p := range PromptPresets {
		presetSummaries = append(presetSummaries, map[string]any{
			"id": p["id"], "mode": p["mode"], "title": p["title"], "tag": p["tag"],
		})
	}
	videoSummaries := make([]map[string]any, 0, len(VideoInspirations))
	for _, v := range VideoInspirations {
		videoSummaries = append(videoSummaries, map[string]any{
			"id": v["id"], "kind": v["kind"], "title": v["title"], "intent": v["intent"],
			"summary": v["summary"], "sourceLabel": v["sourceLabel"],
			"image":         protectedLibraryAssetURL(strField(v, "image")),
			"thumbnail":     protectedLibraryAssetURL(strField(v, "thumbnail")),
			"videoAspect":   v["videoAspect"], "videoDuration": v["videoDuration"],
			"videoFps":      v["videoFps"], "videoMotion": v["videoMotion"], "videoStyle": v["videoStyle"],
			"videoQuality":  v["videoQuality"],
		})
	}

	payload := map[string]any{
		"ok":                true,
		"license":           LibraryLicense,
		"totalCases":        len(cases),
		"categories":        sortedKeys(catSet),
		"styles":            sortedKeys(styleSet),
		"scenes":            sortedKeys(sceneSet),
		"promptPresets":     presetSummaries,
		"videoInspirations": videoSummaries,
		"cases":             cases,
	}
	return rawCases, payload, nil
}

func PaginateLibraryPayload(payload map[string]any, r *http.Request) map[string]any {
	qURL := r.URL.Query()
	hasQuery := qURL.Has("limit") || qURL.Has("offset") || qURL.Has("q") || qURL.Has("category") || qURL.Has("source")
	if !hasQuery {
		return payload
	}
	q := strings.ToLower(strings.TrimSpace(qURL.Get("q")))
	category := strings.TrimSpace(qURL.Get("category"))
	source := strings.ToLower(strings.TrimSpace(qURL.Get("source")))
	offset := parseOffsetQuery(r, "offset")
	limit := parseLimitQuery(r, "limit", 60, 500)

	allCases, _ := payload["cases"].([]map[string]any)
	filtered := make([]map[string]any, 0, len(allCases))
	for _, c := range allCases {
		if category != "" && category != "all" && strField(c, "category") != category {
			continue
		}
		if source != "" && source != "all" {
			itemSrc := strings.ToLower(strField(c, "source"))
			if itemSrc == "" {
				if c["isCommunity"] == true {
					itemSrc = "community"
				} else {
					itemSrc = "preset"
				}
			}
			if itemSrc != source {
				continue
			}
		}
		if q != "" {
			haystack := strings.ToLower(strings.Join([]string{
				strField(c, "title"),
				strField(c, "promptPreview"),
				strField(c, "category"),
				strings.Join(limitStringSlice(c["styles"], 8, 80), " "),
				strings.Join(limitStringSlice(c["scenes"], 8, 80), " "),
			}, " "))
			if !strings.Contains(haystack, q) {
				continue
			}
		}
		filtered = append(filtered, c)
	}
	end := offset + limit
	if end > len(filtered) {
		end = len(filtered)
	}
	start := offset
	if start > len(filtered) {
		start = len(filtered)
	}
	paged := filtered[start:end]
	out := make(map[string]any, len(payload)+4)
	for k, v := range payload {
		out[k] = v
	}
	out["cases"] = paged
	out["totalFiltered"] = len(filtered)
	out["limit"] = limit
	out["offset"] = offset
	out["hasMore"] = end < len(filtered)
	return out
}

func (u *UserStore) ServeLibraryAsset(w http.ResponseWriter, r *http.Request, parts []string) {
	joined := strings.Join(parts[2:], "/")
	decoded, err := url.PathUnescape(joined)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
		return
	}
	segs := safeLibrarySegments(decoded)
	if len(segs) == 0 {
		writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
		return
	}
	filePath := u.resolveLibraryAssetFile(segs)
	if filePath != "" {
		f, err := os.Open(filePath)
		if err != nil {
			writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
			return
		}
		defer f.Close()
		stat, err := f.Stat()
		if err != nil || stat.IsDir() {
			writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
			return
		}
		serveImmutableLibraryReader(w, r, filePath, stat.Size(), stat.ModTime().UnixMilli(), f)
		return
	}
	if u.cfg.StaticFS != nil {
		fsPath := "images/" + strings.Join(segs, "/")
		f, err := u.cfg.StaticFS.Open(fsPath)
		if err == nil {
			defer f.Close()
			if stat, sErr := f.Stat(); sErr == nil && !stat.IsDir() {
				if rs, ok := f.(io.ReadSeeker); ok {
					serveImmutableLibraryReader(w, r, fsPath, stat.Size(), stat.ModTime().UnixMilli(), rs)
					return
				}
			}
		}
	}
	writeJSONError(w, http.StatusNotFound, "ASSET_NOT_FOUND", "")
}

func serveImmutableLibraryReader(w http.ResponseWriter, r *http.Request, name string, size int64, mtimeMS int64, body io.ReadSeeker) {
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
	mime := "application/octet-stream"
	switch ext {
	case "png":
		mime = "image/png"
	case "jpg", "jpeg":
		mime = "image/jpeg"
	case "webp":
		mime = "image/webp"
	case "svg":
		mime = "image/svg+xml"
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	}
	etag := fmt.Sprintf(`"%x-%x"`, size, mtimeMS)
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "public, max-age=604800, stale-while-revalidate=604800")
	w.Header().Set("ETag", etag)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive")

	if inm := strings.TrimSpace(r.Header.Get("If-None-Match")); inm != "" {
		cleanEtag := strings.Trim(strings.TrimPrefix(etag, "W/"), `"`)
		for _, cand := range strings.Split(inm, ",") {
			c := strings.Trim(strings.TrimPrefix(strings.TrimSpace(cand), "W/"), `"`)
			if c == "*" || c == cleanEtag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
		}
	}
	w.Header().Set("Content-Length", fmt.Sprintf("%d", size))
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, body)
}

func limitText(s string, maxLen int) string {
	s = strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	if maxLen > 0 && len(s) > maxLen {
		return s[:maxLen]
	}
	return s
}

func limitStringSlice(raw any, maxItems, maxItemLen int) []string {
	arr, ok := raw.([]any)
	if !ok {
		if ss, ok2 := raw.([]string); ok2 {
			out := make([]string, 0, len(ss))
			for _, v := range ss {
				if t := limitText(v, maxItemLen); t != "" {
					out = append(out, t)
					if len(out) >= maxItems {
						break
					}
				}
			}
			return out
		}
		return []string{}
	}
	out := make([]string, 0, len(arr))
	for _, v := range arr {
		if s, ok := v.(string); ok {
			if t := limitText(s, maxItemLen); t != "" {
				out = append(out, t)
				if len(out) >= maxItems {
					break
				}
			}
		}
	}
	return out
}

func extractStrings(raw any) []string {
	arr, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, v := range arr {
		if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func truthyVal(v any) bool {
	b, _ := v.(bool)
	return b
}
