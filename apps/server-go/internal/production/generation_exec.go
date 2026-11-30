package production

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math/bits"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/provider"
)

func (g *GenerationManager) executeImage(ctx context.Context, auth AuthContext, job map[string]any, rt jobRuntime) ([]string, []string, any, error) {
	plan := rt.Plan
	count := max(1, intField(job, "count", 1))
	total := count
	if strField(job, "route") == "edits" && plan.PayloadFormat == "multipart" {
		g.updateJob(auth, strField(job, "id"), map[string]any{
			"status":            "gateway",
			"stage":             "gateway",
			"endpoint":          publicEndpoint(plan.Endpoint),
			"invocationAdapter": plan.Adapter,
		})
		endpoint := joinGatewayEndpoint(rt.GatewayBaseURL, plan.Endpoint)
		payload, reqID, err := g.postMultipart(ctx, endpoint, rt, plan.Body, strField(job, "clientRequestId"), false)
		if err != nil {
			return nil, nil, nil, err
		}
		items := normalizeImageItems(plan.Adapter, payload)
		if len(items) == 0 {
			return nil, nil, nil, fmt.Errorf("IMAGES_EDITS_RETURNED_NO_IMAGES")
		}
		g.updateJob(auth, strField(job, "id"), map[string]any{"status": "saving", "stage": "saving"})
		var urls []string
		for _, item := range items {
			stored, err := g.persistImageItem(ctx, auth, strField(job, "id"), item, len(urls), strField(job, "outputFormat"), rt)
			if err != nil {
				return nil, nil, nil, err
			}
			if stored != "" {
				urls = append(urls, stored)
				if rt.APIKeySource == "platform" && g.authStore != nil && auth.User != nil {
					if recErr := g.authStore.RecordGenerationOutput(auth.User.ID, strField(job, "id"), stored); recErr != nil {
						slog.Warn("failed to record platform image edit output", "jobId", strField(job, "id"), "error", recErr)
					}
				}
			}
		}
		return urls, compactNonEmpty(reqID), payload["usage"], nil
	}

	var resultURLs []string
	var requestIDs []string
	var usage any
	for i := 0; i < total; i++ {
		clientReqID := fmt.Sprintf("%s-%d", strField(job, "clientRequestId"), i+1)
		g.updateJob(auth, strField(job, "id"), map[string]any{
			"status":            "gateway",
			"stage":             "gateway",
			"completed":         len(resultURLs),
			"total":             total,
			"endpoint":          publicEndpoint(plan.Endpoint),
			"invocationAdapter": plan.Adapter,
		})
		endpoint := joinGatewayEndpoint(rt.GatewayBaseURL, plan.Endpoint)
		payload, reqID, err := g.postJSON(ctx, endpoint, rt.APIKey, plan.Body, clientReqID, rt.ProviderType)
		if err != nil {
			return nil, nil, nil, err
		}
		items := normalizeImageItems(plan.Adapter, payload)
		if len(items) == 0 {
			return nil, nil, nil, fmt.Errorf("IMAGES_GENERATIONS_RETURNED_NO_IMAGES")
		}
		if reqID != "" {
			requestIDs = append(requestIDs, reqID)
		}
		for _, item := range items {
			stored, err := g.persistImageItem(ctx, auth, strField(job, "id"), item, len(resultURLs), strField(job, "outputFormat"), rt)
			if err != nil {
				return nil, nil, nil, err
			}
			if stored != "" {
				resultURLs = append(resultURLs, stored)
				if rt.APIKeySource == "platform" && g.authStore != nil && auth.User != nil {
					if recErr := g.authStore.RecordGenerationOutput(auth.User.ID, strField(job, "id"), stored); recErr != nil {
						slog.Warn("failed to record platform image generation output", "jobId", strField(job, "id"), "error", recErr)
					}
				}
			}
		}
		if payload["usage"] != nil {
			usage = payload["usage"]
		}
	}
	return resultURLs, requestIDs, usage, nil
}

func (g *GenerationManager) executeVideo(ctx context.Context, auth AuthContext, job map[string]any, rt jobRuntime, resumeTaskID string) ([]string, []string, any, error) {
	plan := rt.Plan
	jobID := strField(job, "id")
	clientReqID := strField(job, "clientRequestId")

	var taskID, taskStatus, videoURL, taskErr string
	if resumeTaskID != "" {
		taskID = resumeTaskID
		taskStatus = "in_progress"
	} else {
		g.updateJob(auth, jobID, map[string]any{
			"status":            "gateway",
			"stage":             "gateway",
			"endpoint":          publicEndpoint(plan.Endpoint),
			"invocationAdapter": plan.Adapter,
		})
		createURL := joinGatewayEndpoint(rt.GatewayBaseURL, plan.Endpoint)
		var payload map[string]any
		var err error
		if plan.PayloadFormat == "multipart" {
			payload, _, err = g.postMultipart(ctx, createURL, rt, plan.Body, clientReqID, true)
		} else {
			payload, _, err = g.postJSON(ctx, createURL, rt.APIKey, plan.Body, clientReqID, rt.ProviderType)
		}
		if err != nil {
			return nil, nil, nil, err
		}
		taskID, taskStatus, videoURL, taskErr = extractVideoTask(payload)
	}

	if taskID == "" {
		return nil, nil, nil, fmt.Errorf("VIDEO_TASK_ID_MISSING")
	}
	if rt.APIKeySource == "platform" && resumeTaskID == "" && g.authStore != nil && auth.User != nil {
		_ = g.authStore.AttachGenerationTask(auth.User.ID, jobID, taskID)
	}
	g.updateJob(auth, jobID, map[string]any{
		"status":         chooseIf(taskStatus == "completed", "saving", "upstream"),
		"stage":          chooseIf(taskStatus == "completed", "saving", "upstream"),
		"requestIds":     []string{taskID},
		"upstreamTaskId": taskID,
	})

	transientFailures := 0
	for taskStatus != "completed" && taskStatus != "failed" {
		select {
		case <-ctx.Done():
			return nil, nil, nil, ctx.Err()
		case <-time.After(g.cfg.VideoPollInterval):
		}
		retrieveURL := joinGatewayEndpoint(rt.GatewayBaseURL, strings.ReplaceAll(plan.RetrieveEndpoint, "{id}", url.PathEscape(taskID)))
		payload, statusCode, err := g.getJSON(ctx, retrieveURL, rt.APIKey, clientReqID)
		if err != nil {
			transientFailures++
			isNotFoundOK := statusCode == http.StatusNotFound && transientFailures <= VideoPollNotFoundMaxRetry
			if !isNotFoundOK && (!isTransientHTTP(statusCode) || transientFailures > g.cfg.VideoPollMaxTransientFailure) {
				return nil, nil, nil, err
			}
			continue
		}
		transientFailures = 0
		nID, nStatus, nURL, nErr := extractVideoTask(payload)
		if nID != "" {
			taskID = nID
		}
		taskStatus = nStatus
		if nURL != "" {
			videoURL = nURL
		}
		if nErr != "" {
			taskErr = nErr
		}
		g.updateJob(auth, jobID, map[string]any{
			"status": chooseIf(taskStatus == "completed", "saving", chooseIf(taskStatus == "failed", "failed", "upstream")),
			"stage":  chooseIf(taskStatus == "completed", "saving", chooseIf(taskStatus == "failed", "failed", "upstream")),
		})
	}
	if taskStatus == "failed" {
		if taskErr == "" {
			taskErr = "VIDEO_GENERATION_FAILED"
		}
		return nil, nil, nil, fmt.Errorf("%s", taskErr)
	}
	if videoURL == "" && plan.ContentEndpoint != "" {
		videoURL = joinGatewayEndpoint(rt.GatewayBaseURL, strings.ReplaceAll(plan.ContentEndpoint, "{id}", url.PathEscape(taskID)))
	}
	if videoURL == "" {
		return nil, nil, nil, fmt.Errorf("VIDEO_GENERATION_RETURNED_NO_VIDEO")
	}

	return g.persistVideoResult(ctx, auth, jobID, taskID, videoURL, clientReqID, rt)
}

func (g *GenerationManager) persistVideoResult(ctx context.Context, auth AuthContext, jobID, taskID, videoURL, clientReqID string, rt jobRuntime) ([]string, []string, any, error) {
	resolved, err := resolveRelativeURL(rt.GatewayBaseURL, videoURL)
	if err != nil {
		return nil, nil, nil, err
	}
	if err := netguard.ValidateOutboundURL(resolved, g.cfg.AllowPrivateProviderURLs, true); err != nil {
		return nil, nil, nil, fmt.Errorf("VIDEO_URL_NOT_ALLOWED")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, resolved, nil)
	if err != nil {
		return nil, nil, nil, err
	}
	if sameHTTPOrigin(resolved, rt.GatewayBaseURL) {
		req.Header.Set("Authorization", "Bearer "+rt.APIKey)
		if clientReqID != "" {
			req.Header.Set("X-Client-Request-ID", clientReqID)
		}
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, nil, nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, nil, fmt.Errorf("VIDEO_DOWNLOAD_HTTP_%d", resp.StatusCode)
	}
	ct := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	if ct != "" && ct != "application/octet-stream" && ct != "binary/octet-stream" && !strings.HasPrefix(ct, "video/") {
		return nil, nil, nil, fmt.Errorf("INVALID_VIDEO_MEDIA")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, g.cfg.MaxVideoBytes+1))
	if err != nil || int64(len(data)) > g.cfg.MaxVideoBytes {
		return nil, nil, nil, fmt.Errorf("VIDEO_ASSET_TOO_LARGE")
	}
	videoMIME, ok := detectSupportedVideoMIME(data)
	if !ok {
		return nil, nil, nil, fmt.Errorf("INVALID_VIDEO_MEDIA")
	}
	if ct == "video/webm" && videoMIME != "video/webm" {
		return nil, nil, nil, fmt.Errorf("INVALID_VIDEO_MEDIA")
	}
	if (ct == "video/mp4" || ct == "video/quicktime") && videoMIME != "video/mp4" {
		return nil, nil, nil, fmt.Errorf("INVALID_VIDEO_MEDIA")
	}
	stored, err := g.store.WriteAssetBuffer(auth.UserDir, jobID, data, videoMIME, 0)
	if err != nil || stored == "" {
		return nil, nil, nil, fmt.Errorf("VIDEO_ASSET_SAVE_FAILED")
	}
	if rt.APIKeySource == "platform" && g.authStore != nil && auth.User != nil {
		if recErr := g.authStore.RecordGenerationOutput(auth.User.ID, jobID, stored); recErr != nil {
			slog.Warn("failed to record platform video generation output", "jobId", jobID, "error", recErr)
		}
	}
	return []string{stored}, []string{taskID}, nil, nil
}

func readEBMLVINT(buf []byte, pos int, keepMarker bool) (uint64, int, bool) {
	if pos >= len(buf) || buf[pos] == 0 {
		return 0, 0, false
	}
	width := bits.LeadingZeros8(buf[pos]) + 1
	if width <= 0 || width > 8 || pos+width > len(buf) {
		return 0, 0, false
	}
	first := buf[pos]
	if !keepMarker {
		first &= byte(0xFF >> width)
	}
	val := uint64(first)
	for i := 1; i < width; i++ {
		val = (val << 8) | uint64(buf[pos+i])
	}
	return val, width, true
}

func parseEBMLDocType(buf []byte) (string, bool) {
	if len(buf) < 6 || !bytes.Equal(buf[:4], []byte{0x1A, 0x45, 0xDF, 0xA3}) {
		return "", false
	}
	hdrSize, hdrLenBytes, ok := readEBMLVINT(buf, 4, false)
	if !ok || hdrSize == 0 || hdrSize == (uint64(1)<<uint(hdrLenBytes*7))-1 {
		return "", false
	}
	pos := 4 + hdrLenBytes
	maxEnd := len(buf)
	if maxEnd > 4096 {
		maxEnd = 4096
	}
	headerEnd := maxEnd
	if hdrSize < uint64(maxEnd-pos) {
		headerEnd = pos + int(hdrSize)
	}
	for pos < headerEnd {
		elemID, idBytes, ok := readEBMLVINT(buf, pos, true)
		if !ok || idBytes > 4 {
			break
		}
		sizePos := pos + idBytes
		elemSize, sizeBytes, ok := readEBMLVINT(buf, sizePos, false)
		if !ok {
			break
		}
		dataStart := sizePos + sizeBytes
		if dataStart > headerEnd || elemSize > uint64(headerEnd-dataStart) {
			break
		}
		if elemID == 0x4282 {
			docType := strings.ToLower(strings.TrimRight(string(buf[dataStart:dataStart+int(elemSize)]), "\x00"))
			return docType, docType != ""
		}
		pos = dataStart + int(elemSize)
	}
	return "", false
}

var blockedISOBMFFImageBrands = map[string]bool{
	"heic": true, "heix": true, "hevc": true, "hevx": true,
	"mif1": true, "msf1": true, "avif": true, "avis": true,
	"tiff": true, "jp2 ": true,
}

var allowedISOBMFFVideoBrands = map[string]bool{
	"isom": true, "iso2": true, "iso3": true, "iso4": true, "iso5": true, "iso6": true,
	"mp41": true, "mp42": true, "avc1": true, "hvc1": true, "hev1": true, "av01": true,
	"qt  ": true, "m4v ": true, "f4v ": true, "msnv": true, "dash": true, "mp71": true,
	"3gp4": true, "3gp5": true, "3gp6": true,
}

func detectSupportedVideoMIME(buf []byte) (string, bool) {
	if len(buf) >= 16 && string(buf[4:8]) == "ftyp" {
		boxSize := binary.BigEndian.Uint32(buf[0:4])
		brandPos := 8
		compatStart := 16
		boxEnd := len(buf)
		switch {
		case boxSize == 1:
			// ISO BMFF 64-bit largesize box places extended size in buf[8:16] and major brand at buf[16:20].
			if len(buf) < 24 {
				return "", false
			}
			largeSize := binary.BigEndian.Uint64(buf[8:16])
			if largeSize < 24 {
				return "", false
			}
			if largeSize < uint64(boxEnd) {
				boxEnd = int(largeSize)
			}
			brandPos = 16
			compatStart = 24
		case boxSize == 0:
			return "", false
		case boxSize >= 16:
			if uint64(boxSize) < uint64(boxEnd) {
				boxEnd = int(boxSize)
			}
		default:
			return "", false
		}
		if boxEnd > 4096 {
			boxEnd = 4096
		}
		majorBrand := strings.ToLower(string(buf[brandPos : brandPos+4]))
		if blockedISOBMFFImageBrands[majorBrand] {
			return "", false
		}
		brandMatched := allowedISOBMFFVideoBrands[majorBrand]
		for pos := compatStart; pos+4 <= boxEnd; pos += 4 {
			compat := strings.ToLower(string(buf[pos : pos+4]))
			if blockedISOBMFFImageBrands[compat] {
				return "", false
			}
			if allowedISOBMFFVideoBrands[compat] {
				brandMatched = true
			}
		}
		if !brandMatched {
			return "", false
		}
		return "video/mp4", true
	}
	if docType, ok := parseEBMLDocType(buf); ok && docType == "webm" {
		return "video/webm", true
	}
	return "", false
}

func detectSupportedImageMIME(buf []byte) (string, bool) {
	if len(buf) >= 8 && bytes.Equal(buf[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
		return "image/png", true
	}
	if len(buf) >= 3 && buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff {
		return "image/jpeg", true
	}
	if len(buf) >= 12 && string(buf[:4]) == "RIFF" && string(buf[8:12]) == "WEBP" {
		return "image/webp", true
	}
	return "", false
}

func (g *GenerationManager) persistImageItem(ctx context.Context, auth AuthContext, recordID string, item map[string]any, index int, outputFormat string, rt jobRuntime) (string, error) {
	if b64 := firstNonEmpty(strField(item, "b64_json"), strField(item, "image_base64")); b64 != "" {
		clean := strings.NewReplacer(" ", "", "\n", "", "\r", "", "\t", "").Replace(b64)
		if g.cfg.MaxImageBytes > 0 && int64(base64.StdEncoding.DecodedLen(len(clean))) > g.cfg.MaxImageBytes+4 {
			return "", fmt.Errorf("IMAGE_ASSET_TOO_LARGE")
		}
		buf, err := base64.StdEncoding.DecodeString(clean)
		if err != nil || len(buf) == 0 {
			return "", fmt.Errorf("INVALID_BASE64_IMAGE")
		}
		if g.cfg.MaxImageBytes > 0 && int64(len(buf)) > g.cfg.MaxImageBytes {
			return "", fmt.Errorf("IMAGE_ASSET_TOO_LARGE")
		}
		mime, ok := detectSupportedImageMIME(buf)
		if !ok {
			return "", fmt.Errorf("INVALID_BASE64_IMAGE")
		}
		_ = outputFormat
		return g.store.WriteAssetBuffer(auth.UserDir, recordID, buf, mime, index)
	}
	rawURL := firstNonEmpty(strField(item, "url"), strField(item, "image_url"))
	if strings.HasPrefix(rawURL, "data:") {
		return g.store.StoreResultURL(auth.UserDir, recordID, rawURL, index)
	}
	if strings.HasPrefix(rawURL, "http://") || strings.HasPrefix(rawURL, "https://") {
		if err := netguard.ValidateOutboundURL(rawURL, g.cfg.AllowPrivateProviderURLs, true); err != nil {
			return "", fmt.Errorf("IMAGE_URL_NOT_ALLOWED")
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
		if err != nil {
			return "", fmt.Errorf("IMAGE_FETCH_FAILED")
		}
		resp, err := g.httpClient.Do(req)
		if err != nil {
			return "", fmt.Errorf("IMAGE_FETCH_FAILED")
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			ct := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
			if ct == "image/png" || ct == "image/jpeg" || ct == "image/webp" {
				data, rErr := io.ReadAll(io.LimitReader(resp.Body, g.cfg.MaxImageBytes+1))
				if rErr == nil && int64(len(data)) > g.cfg.MaxImageBytes {
					return "", fmt.Errorf("IMAGE_ASSET_TOO_LARGE")
				}
				if rErr == nil && len(data) > 0 {
					if detectedMIME, ok := detectSupportedImageMIME(data); ok && detectedMIME == ct {
						if stored, wErr := g.store.WriteAssetBuffer(auth.UserDir, recordID, data, detectedMIME, index); wErr == nil && stored != "" {
							return stored, nil
						}
					}
				}
			}
		}
		return "", fmt.Errorf("IMAGE_PERSIST_FAILED")
	}
	return "", nil
}

func (g *GenerationManager) writeHistoryRecordForJob(auth AuthContext, job map[string]any) {
	urls, _ := job["resultUrls"].([]string)
	if len(urls) == 0 {
		return
	}
	record := map[string]any{
		"id":                 job["id"],
		"sessionId":          job["sessionId"],
		"createdAt":          job["createdAt"],
		"mode":               job["mode"],
		"providerId":         job["providerId"],
		"providerFamily":     job["providerFamily"],
		"apiKeySource":       job["apiKeySource"],
		"platformProviderId": strField(job, "platformProviderId"),
		"providerLabel":      job["providerLabel"],
		"prompt":             job["prompt"],
		"generationPrompt":   firstNonEmpty(strField(job, "generationPrompt"), strField(job, "prompt")),
		"workflow":           job["workflow"],
		"model":              job["model"],
		"size":               job["size"],
		"quality":            job["quality"],
		"outputFormat":       job["outputFormat"],
		"moderation":         job["moderation"],
		"aspect":             job["aspectRatio"],
		"aspectRatio":        job["aspectRatio"],
		"resolutionTier":     job["resolutionTier"],
		"videoAspect":        job["aspectRatio"],
		"videoAspectRatio":   job["aspectRatio"],
		"duration":           job["duration"],
		"videoDuration":      job["duration"],
		"width":              job["width"],
		"height":             job["height"],
		"fps":                job["fps"],
		"videoFps":           job["fps"],
		"videoMotion":        job["motion"],
		"videoStyle":         job["videoStyle"],
		"videoQuality":       job["videoQuality"],
		"negativePrompt":     job["negativePrompt"],
		"count":              job["count"],
		"resultUrls":         urls,
		"requestIds":         job["requestIds"],
		"timing":             job["timing"],
		"case":               nil,
	}
	unlock := g.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	records, rErr := g.store.ReadRecords(auth.UserDir)
	if rErr != nil {
		slog.Warn("failed to read generation history records before append", "jobId", strField(record, "id"), "error", rErr)
	}
	filtered := make([]map[string]any, 0, len(records)+1)
	filtered = append(filtered, record)
	rid := strField(record, "id")
	for _, r := range records {
		if strField(r, "id") != rid {
			filtered = append(filtered, r)
		}
	}
	if wErr := g.store.WriteRecords(auth.UserDir, filtered); wErr != nil {
		slog.Warn("failed to persist generation history record", "jobId", rid, "error", wErr)
	}
}

func (g *GenerationManager) postJSON(ctx context.Context, endpoint, apiKey string, body any, clientReqID, providerType string) (map[string]any, string, error) {
	rawBody, err := json.Marshal(body)
	if err != nil {
		return nil, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBody))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	if providerType == "gemini-compatible" {
		req.Header.Set("X-Goog-Api-Key", apiKey)
	}
	req.Header.Set("Content-Type", "application/json")
	if clientReqID != "" {
		req.Header.Set("X-Client-Request-ID", clientReqID)
		req.Header.Set("X-Request-ID", clientReqID)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	return readGatewayJSON(resp, apiKey)
}

func (g *GenerationManager) postMultipart(ctx context.Context, endpoint string, rt jobRuntime, fields map[string]any, clientReqID string, videoRef bool) (map[string]any, string, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for k, v := range fields {
		if v == nil {
			continue
		}
		_ = writer.WriteField(k, fmt.Sprint(v))
	}
	if videoRef && len(rt.Images) > 0 {
		img := rt.Images[0]
		writeMultipartFile(writer, "input_reference", img.Name, img.Mime, img.Buffer)
	} else {
		for _, img := range rt.Images {
			writeMultipartFile(writer, "image", img.Name, img.Mime, img.Buffer)
		}
		if rt.Mask != nil {
			writeMultipartFile(writer, "mask", rt.Mask.Name, rt.Mask.Mime, rt.Mask.Buffer)
		}
	}
	_ = writer.Close()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &body)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+rt.APIKey)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if clientReqID != "" {
		req.Header.Set("X-Client-Request-ID", clientReqID)
		req.Header.Set("X-Request-ID", clientReqID)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	return readGatewayJSON(resp, rt.APIKey)
}

func (g *GenerationManager) getJSON(ctx context.Context, endpoint, apiKey, clientReqID string) (map[string]any, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Accept", "application/json")
	if clientReqID != "" {
		req.Header.Set("X-Client-Request-ID", clientReqID)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	payload, _, rErr := readGatewayJSON(resp, apiKey)
	return payload, resp.StatusCode, rErr
}

var multipartNameReplacer = strings.NewReplacer("\\", "\\\\", `"`, `\"`, "\r", "", "\n", "")

func writeMultipartFile(w *multipart.Writer, field, filename, mime string, data []byte) {
	safeName := multipartNameReplacer.Replace(strings.TrimSpace(filename))
	if safeName == "" {
		safeName = "file.bin"
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, field, safeName))
	h.Set("Content-Type", mime)
	part, err := w.CreatePart(h)
	if err == nil {
		_, _ = part.Write(data)
	}
}

func readGatewayJSON(resp *http.Response, apiKey string) (map[string]any, string, error) {
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	var payload map[string]any
	unmarshalErr := json.Unmarshal(raw, &payload)
	if unmarshalErr != nil {
		snippet := raw
		if len(snippet) > 8192 {
			snippet = snippet[:8192]
		}
		clean := sanitizeErrorText(string(snippet), apiKey)
		payload = map[string]any{"message": limitText(clean, 1200)}
	}
	reqID := firstNonEmpty(
		strField(payload, "request_id"),
		strField(payload, "id"),
		resp.Header.Get("x-request-id"),
		resp.Header.Get("openai-request-id"),
	)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := strField(payload, "message")
		if errObj, ok := payload["error"].(map[string]any); ok {
			msg = firstNonEmpty(strField(errObj, "message"), msg)
		}
		msg = limitText(redactSecret(sanitizeErrorText(msg, apiKey)), 320)
		if msg == "" || strings.HasPrefix(strings.ToLower(msg), "<html") || strings.HasPrefix(strings.ToLower(msg), "<!doctype") {
			msg = fmt.Sprintf("GATEWAY_HTTP_%d", resp.StatusCode)
		}
		return payload, reqID, errAPI(resp.StatusCode, msg, msg)
	}
	return payload, reqID, nil
}

func normalizeImageItems(adapter string, payload map[string]any) []map[string]any {
	if adapter == provider.AdapterGeminiImages {
		var items []map[string]any
		cands, _ := payload["candidates"].([]any)
		for _, c := range cands {
			cm, _ := c.(map[string]any)
			content, _ := cm["content"].(map[string]any)
			parts, _ := content["parts"].([]any)
			for _, p := range parts {
				pm, _ := p.(map[string]any)
				inline, _ := pm["inlineData"].(map[string]any)
				if inline == nil {
					inline, _ = pm["inline_data"].(map[string]any)
				}
				if b64 := strField(inline, "data"); b64 != "" {
					items = append(items, map[string]any{"b64_json": b64})
				}
			}
		}
		return items
	}
	if adapter != provider.AdapterOpenAIChatImage {
		arr, _ := payload["data"].([]any)
		var items []map[string]any
		for _, v := range arr {
			if m, ok := v.(map[string]any); ok {
				items = append(items, m)
			}
		}
		return items
	}
	var items []map[string]any
	choices, _ := payload["choices"].([]any)
	if len(choices) == 0 {
		return items
	}
	c0, _ := choices[0].(map[string]any)
	msg, _ := c0["message"].(map[string]any)
	content := msg["content"]
	var parts []any
	if arr, ok := content.([]any); ok {
		parts = arr
	} else {
		parts = []any{content}
	}
	for _, p := range parts {
		if str, ok := p.(string); ok {
			for _, m := range mdImagePattern.FindAllStringSubmatch(str, -1) {
				if strings.HasPrefix(m[1], "data:") {
					if idx := strings.Index(m[1], ","); idx > 0 {
						items = append(items, map[string]any{"b64_json": m[1][idx+1:]})
					}
				} else {
					items = append(items, map[string]any{"url": m[1]})
				}
			}
			continue
		}
		pm, _ := p.(map[string]any)
		if txt := strField(pm, "text"); txt != "" {
			for _, m := range mdImagePattern.FindAllStringSubmatch(txt, -1) {
				if strings.HasPrefix(m[1], "data:") {
					if idx := strings.Index(m[1], ","); idx > 0 {
						items = append(items, map[string]any{"b64_json": m[1][idx+1:]})
					}
				} else {
					items = append(items, map[string]any{"url": m[1]})
				}
			}
		}
		if iu, ok := pm["image_url"].(map[string]any); ok {
			if u := strField(iu, "url"); u != "" {
				items = append(items, map[string]any{"url": u})
			}
		} else if u := strField(pm, "url"); u != "" {
			items = append(items, map[string]any{"url": u})
		}
		inline, _ := pm["inline_data"].(map[string]any)
		if inline == nil {
			inline, _ = pm["inlineData"].(map[string]any)
		}
		if b64 := strField(inline, "data"); b64 != "" {
			items = append(items, map[string]any{"b64_json": b64})
		}
	}
	return items
}

func extractVideoTask(payload map[string]any) (id, status, videoURL, errMsg string) {
	src := payload
	if nested, ok := payload["data"].(map[string]any); ok {
		src = nested
	}
	id = firstNonEmpty(
		strField(src, "request_id"), strField(src, "requestId"),
		strField(src, "task_id"), strField(src, "taskId"),
		strField(src, "id"), strField(src, "video_id"), strField(src, "videoId"),
	)
	rawSt := strings.ToLower(firstNonEmpty(strField(src, "status"), strField(payload, "status")))
	switch rawSt {
	case "completed", "succeeded", "success", "done", "finished":
		status = "completed"
	case "failed", "fail", "error", "canceled", "cancelled":
		status = "failed"
	case "processing", "running", "generating", "in_progress", "in-progress":
		status = "in_progress"
	case "":
		status = "queued"
	default:
		status = rawSt
	}
	videoObj, _ := src["video"].(map[string]any)
	resObj, _ := src["result"].(map[string]any)
	videoURL = firstNonEmpty(
		strField(src, "url"), strField(src, "video_url"), strField(src, "videoUrl"),
		strField(src, "output_url"), strField(src, "outputUrl"),
		strField(videoObj, "url"), strField(videoObj, "video_url"),
		strField(resObj, "url"), strField(resObj, "video_url"),
	)
	if s, ok := src["error"].(string); ok {
		errMsg = s
	} else if em, ok := src["error"].(map[string]any); ok {
		errMsg = firstNonEmpty(strField(em, "message"), strField(em, "error"), strField(em, "code"))
	}
	return
}

func joinGatewayEndpoint(base, ep string) string {
	ep = strings.TrimSpace(ep)
	if strings.HasPrefix(ep, "http://") || strings.HasPrefix(ep, "https://") {
		return ep
	}
	return strings.TrimRight(base, "/") + "/" + strings.TrimLeft(ep, "/")
}

func publicEndpoint(ep string) string {
	if strings.HasPrefix(ep, "/v1/") || strings.HasPrefix(ep, "/v1beta/") {
		return ep
	}
	return "/v1/" + strings.TrimLeft(ep, "/")
}

func resolveRelativeURL(base, target string) (string, error) {
	bu, err := url.Parse(base)
	if err != nil {
		return "", err
	}
	tu, err := url.Parse(target)
	if err != nil {
		return "", err
	}
	res := bu.ResolveReference(tu)
	return res.String(), nil
}

func sameHTTPOrigin(a, b string) bool {
	ua, errA := url.Parse(a)
	ub, errB := url.Parse(b)
	return errA == nil && errB == nil && strings.EqualFold(ua.Scheme, ub.Scheme) && strings.EqualFold(ua.Host, ub.Host)
}

func isTransientHTTP(status int) bool {
	switch status {
	case 408, 409, 425, 429, 500, 502, 503, 504:
		return true
	default:
		return false
	}
}

func sanitizeErrorText(text, secret string) string {
	if secret != "" {
		text = strings.ReplaceAll(text, secret, "[REDACTED]")
	}
	return redactSecret(text)
}

func compactNonEmpty(items ...string) []string {
	var out []string
	for _, it := range items {
		if it != "" {
			out = append(out, it)
		}
	}
	return out
}

func chooseIf(cond bool, a, b string) string {
	if cond {
		return a
	}
	return b
}
