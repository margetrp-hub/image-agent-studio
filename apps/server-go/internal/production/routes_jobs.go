package production

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
)

func (s *Server) handleGenerationJobsRoute(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext, isStream bool) (bool, error) {
	if isStream && r.Method == http.MethodGet {
		s.gen.ServeStream(w, r, auth)
		return true, nil
	}
	if parts[1] == "generation-jobs" && len(parts) == 2 && r.Method == http.MethodGet {
		sid := limitText(r.URL.Query().Get("sessionId"), 120)
		limit := parseLimitQuery(r, "limit", 40, s.cfg.JobLimit)
		jobs, err := s.store.ReadJobs(auth.UserDir)
		if err != nil {
			return true, err
		}
		var out []map[string]any
		for _, j := range jobs {
			if sid == "" || strField(j, "sessionId") == sid {
				out = append(out, j)
			}
			if len(out) >= limit {
				break
			}
		}
		if out == nil {
			out = []map[string]any{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "jobs": out})
		return true, nil
	}
	if parts[1] == "generation-jobs" && len(parts) == 2 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return true, err
		}
		job, rt, err := s.buildJobAndRuntime(body, auth)
		if err != nil {
			return true, err
		}
		// Per-user concurrency isolation is already acquired by routeAPI in server.go (userLocks.Acquire) for non-stream/non-cancel generation-jobs requests.
		jobs, err := s.store.ReadJobs(auth.UserDir)
		if err != nil {
			return true, err
		}
		jid := strField(job, "id")
		for _, existing := range jobs {
			if strField(existing, "id") == jid {
				writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": existing, "duplicate": true})
				return true, nil
			}
		}
		fp := strField(job, "fingerprint")
		if fp != "" {
			for _, existing := range jobs {
				if strField(existing, "fingerprint") == fp && strField(existing, "sessionId") == strField(job, "sessionId") && isActiveJobStatus(strField(existing, "status")) {
					writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": existing, "duplicate": true})
					return true, nil
				}
			}
		}
		var (
			hasPendingCharge bool
			cost             int64
			unit             int64
			qty              int
			op               string
		)
		if s.cfg.AuthMode == "standalone" && s.authStore != nil && auth.User != nil {
			cost = rt.CostAmount
			unit = rt.CostUnit
			qty = rt.CostQuantity
			op = rt.Operation
			if rt.APIKeySource != "platform" {
				c, u, q, _ := s.authStore.CalculateJobCost(strField(job, "mode"), strField(job, "route"), intField(job, "count", 1))
				cost, unit, qty = c, u, q
				op = strField(job, "mode")
			}
			if cost > 0 {
				hasPendingCharge = true
				job["billing"] = map[string]any{
					"userId": auth.User.ID,
					"amount": cost, "unit": unit, "quantity": qty, "source": rt.APIKeySource,
					"status": "reserving", "chargeReference": "generation:" + jid,
					"refundReference": "generation-refund:" + jid,
				}
			}
		}
		nextJobs := append([]map[string]any{job}, jobs...)
		if err := s.store.WriteJobs(auth.UserDir, nextJobs); err != nil {
			return true, err
		}
		if hasPendingCharge {
			meta := map[string]any{
				"jobId": jid, "mode": strField(job, "mode"), "route": strField(job, "route"),
				"model": strField(job, "model"), "operation": op, "unit": unit, "quantity": qty,
				"source": rt.APIKeySource, "platformProviderId": rt.PlatformProviderID,
				"connectionFingerprint": rt.ConnectionFingerprint,
			}
			resv, err := s.authStore.ReserveCredits(auth.User.ID, cost, "generation:"+jid, meta, false)
			if err != nil {
				_ = s.store.WriteJobs(auth.UserDir, jobs)
				return true, err
			}
			job["billing"] = map[string]any{
				"userId": auth.User.ID,
				"amount": cost, "unit": unit, "quantity": qty, "source": rt.APIKeySource,
				"status": "reserved", "chargeReference": "generation:" + jid,
				"refundReference": "generation-refund:" + jid, "balanceAfter": resv.Balance,
			}
			if wErr := s.store.WriteJobs(auth.UserDir, nextJobs); wErr != nil {
				_, refErr := s.authStore.RefundCredits(auth.User.ID, cost, "generation-refund:"+jid, "generation:"+jid, nil)
				if refErr == nil {
					_ = s.store.WriteJobs(auth.UserDir, jobs)
				} else {
					slog.Error("compensating refund failed after WriteJobs failure; retaining reserving job record for recovery reconciliation", "jobId", jid, "userId", auth.User.ID, "writeErr", wErr, "refundErr", refErr)
				}
				return true, wErr
			}
		}
		s.gen.emitStreamEvent(auth.UserKey, "job", job)
		s.gen.Enqueue(auth, job, rt, "")
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "job": job})
		return true, nil
	}
	if parts[1] == "generation-jobs" && len(parts) == 3 && r.Method == http.MethodGet {
		jid := cleanJobID(parts[2])
		if jid == "" {
			return true, errAPI(http.StatusBadRequest, "JOB_ID_INVALID", "")
		}
		jobs, _ := s.store.ReadJobs(auth.UserDir)
		for _, j := range jobs {
			if strField(j, "id") == jid {
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": j})
				return true, nil
			}
		}
		return true, errAPI(http.StatusNotFound, "GENERATION_JOB_NOT_FOUND", "")
	}
	if parts[1] == "generation-jobs" && len(parts) == 3 && r.Method == http.MethodDelete {
		jid := cleanJobID(parts[2])
		if jid == "" {
			return true, errAPI(http.StatusBadRequest, "JOB_ID_INVALID", "")
		}
		job, err := s.gen.Cancel(auth, jid)
		if err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "job": job})
		return true, nil
	}
	return false, nil
}

func (s *Server) buildJobAndRuntime(body map[string]any, auth AuthContext) (map[string]any, jobRuntime, error) {
	reqMap := make(map[string]any, len(body))
	for k, v := range body {
		reqMap[k] = v
	}
	if nested, ok := body["request"].(map[string]any); ok {
		for k, v := range nested {
			reqMap[k] = v
		}
	}
	rawMode := strField(reqMap, "mode")
	mode := "image"
	if rawMode == "video" {
		mode = "video"
	} else if rawMode == "edit" || rawMode == "mask" {
		mode = rawMode
	}
	route := "edits"
	if mode == "video" {
		route = "video"
	} else if mode == "image" && strField(reqMap, "route") != "edits" {
		route = "generations"
	}

	var imgs []parsedImageInput
	if arr, ok := body["images"].([]any); ok {
		for i, item := range arr {
			if len(imgs) >= 4 {
				break
			}
			var du, name string
			switch x := item.(type) {
			case string:
				du = x
			case map[string]any:
				du = strField(x, "dataUrl")
				name = strField(x, "name")
			}
			if mime, buf, ok := decodeImageDataURL(du, s.cfg.MaxImageBytes); ok {
				ext := assetExt(mime)
				if name == "" {
					name = fmt.Sprintf("reference-%d.%s", i+1, ext)
				}
				imgs = append(imgs, parsedImageInput{Mime: mime, Buffer: buf, Ext: ext, Name: name})
			}
		}
	}

	var rt jobRuntime
	var err error
	if s.cfg.AuthMode == "standalone" {
		if strField(reqMap, "apiKeySource") == "platform" && mode != "video" && len(imgs) > 0 {
			route = "edits"
		}
		rt, err = s.resolveStandaloneProvider(map[string]any{
			"apiKeySource":         strField(reqMap, "apiKeySource"),
			"platformProviderId":   strField(reqMap, "platformProviderId"),
			"providerConnectionId": strField(reqMap, "providerConnectionId"),
			"providerProfileId":    strField(reqMap, "providerProfileId"),
			"providerType":         firstNonEmpty(strField(reqMap, "providerType"), strField(reqMap, "providerId")),
			"apiKey":               firstNonEmpty(strField(body, "apiKey"), strField(reqMap, "apiKey")),
			"gatewayBaseUrl":       firstNonEmpty(strField(body, "gatewayBaseUrl"), strField(reqMap, "gatewayBaseUrl")),
			"model":                strField(reqMap, "model"),
			"mode":                 mode,
			"route":                route,
			"n":                    intField(reqMap, "n", intField(reqMap, "count", 1)),
		}, auth.UserID())
		if err != nil {
			return nil, jobRuntime{}, err
		}
	} else {
		pType := s.gatewayRuntimeType(firstNonEmpty(strField(reqMap, "providerFamily"), strField(reqMap, "providerId")))
		rt = jobRuntime{
			APIKey:         firstNonEmpty(strField(body, "apiKey"), strField(reqMap, "apiKey")),
			GatewayBaseURL: s.resolveGatewayBase(firstNonEmpty(strField(body, "gatewayBaseUrl"), strField(reqMap, "gatewayBaseUrl")), pType),
			ProviderType:   pType,
		}
		if rt.APIKey == "" {
			return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "GENERATION_JOB_API_KEY_REQUIRED", "")
		}
		if rt.GatewayBaseURL != "" {
			if vErr := netguard.ValidateOutboundURL(rt.GatewayBaseURL, s.cfg.AllowPrivateProviderURLs, false); vErr != nil {
				return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", vErr.Error())
			}
		}
	}
	rt.Images = imgs
	if mObj, ok := body["mask"].(map[string]any); ok {
		if mime, buf, ok2 := decodeImageDataURL(strField(mObj, "dataUrl"), s.cfg.MaxImageBytes); ok2 {
			rt.Mask = &parsedImageInput{Mime: mime, Buffer: buf, Ext: assetExt(mime), Name: firstNonEmpty(strField(mObj, "name"), "mask."+assetExt(mime))}
		}
	}
	if route == "edits" && len(rt.Images) == 0 {
		return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "REFERENCE_IMAGE_REQUIRED", "")
	}

	jid := cleanJobID(firstNonEmpty(strField(reqMap, "id"), strField(body, "id")))
	if jid == "" {
		jid = "job-" + newUUIDStr()
	}
	clientReqID := cleanJobID(firstNonEmpty(strField(reqMap, "clientRequestId"), strField(body, "clientRequestId")))
	if clientReqID == "" {
		clientReqID = "req-" + newUUIDStr()
	}
	count := intField(reqMap, "n", intField(reqMap, "count", 1))
	maxCount := 10
	if mode == "video" {
		maxCount = 1
	} else if strField(reqMap, "apiKeySource") == "platform" || (s.cfg.AuthMode == "standalone" && s.authStore != nil && s.authStore.GetBillingSettings().CreditsEnabled && rt.APIKeySource != "manual") {
		maxCount = 4
	}
	if count < 1 || count > maxCount {
		return nil, jobRuntime{}, errAPI(http.StatusBadRequest, "INVALID_GENERATION_COUNT", "")
	}

	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	job := map[string]any{
		"id":                 jid,
		"clientRequestId":    clientReqID,
		"sessionId":          limitText(firstNonEmpty(strField(reqMap, "sessionId"), strField(body, "sessionId")), 120),
		"parentCanvasNodeId": limitText(firstNonEmpty(strField(reqMap, "parentCanvasNodeId"), strField(body, "parentCanvasNodeId")), 120),
		"status":             "queued",
		"stage":              "queued",
		"createdAt":          nowISO,
		"updatedAt":          nowISO,
		"mode":               mode,
		"route":              route,
		"providerId":         firstNonEmpty(strField(reqMap, "providerId"), rt.ProviderType),
		"providerFamily":     firstNonEmpty(strField(reqMap, "providerFamily"), rt.ProviderType),
		"apiKeySource":       rt.APIKeySource,
		"platformProviderId": rt.PlatformProviderID,
		"providerLabel":      rt.ProviderLabel,
		"model":              limitText(strField(reqMap, "model"), 160),
		"prompt":             multilineLimit(reqMap["prompt"], PromptMaxLength),
		"generationPrompt":   firstNonEmpty(multilineLimit(reqMap["generationPrompt"], PromptMaxLength), multilineLimit(reqMap["prompt"], PromptMaxLength)),
		"workflow":           reqMap["workflow"],
		"size":               firstNonEmpty(strField(reqMap, "size"), "auto"),
		"quality":            firstNonEmpty(strField(reqMap, "quality"), "auto"),
		"outputFormat":       firstNonEmpty(strField(reqMap, "outputFormat"), strField(reqMap, "output_format"), "png"),
		"moderation":         firstNonEmpty(strField(reqMap, "moderation"), "auto"),
		"aspectRatio":        firstNonEmpty(strField(reqMap, "aspectRatio"), strField(reqMap, "videoAspect")),
		"resolutionTier":     strField(reqMap, "resolutionTier"),
		"duration":           intField(reqMap, "duration", intField(reqMap, "videoDuration", 5)),
		"width":              intField(reqMap, "width", 0),
		"height":             intField(reqMap, "height", 0),
		"fps":                intField(reqMap, "fps", intField(reqMap, "videoFps", 0)),
		"motion":             firstNonEmpty(strField(reqMap, "motion"), strField(reqMap, "videoMotion")),
		"videoStyle":         firstNonEmpty(strField(reqMap, "style"), strField(reqMap, "videoStyle")),
		"videoQuality":       firstNonEmpty(strField(reqMap, "videoQuality"), strField(reqMap, "quality")),
		"negativePrompt":     multilineLimit(reqMap["negativePrompt"], PromptMaxLength),
		"count":              count,
		"completed":          0,
		"total":              count,
		"resultUrls":         []string{},
	}

	var dataURLs []string
	for _, img := range rt.Images {
		dataURLs = append(dataURLs, fmt.Sprintf("data:%s;base64,%s", img.Mime, base64.StdEncoding.EncodeToString(img.Buffer)))
	}
	plan, err := BuildJobInvocationPlan(rt.ProviderType, job, dataURLs)
	if err != nil {
		return nil, jobRuntime{}, err
	}
	rt.Plan = plan
	job["endpoint"] = publicEndpoint(plan.Endpoint)
	job["invocationAdapter"] = plan.Adapter

	// Authoritative server fingerprint for job deduplication
	fpRaw, _ := json.Marshal(map[string]any{
		"sessionId":          job["sessionId"],
		"parentCanvasNodeId": job["parentCanvasNodeId"],
		"mode":               mode,
		"route":              route,
		"count":              count,
		"gateway":            rt.GatewayBaseURL,
		"prompt":             job["generationPrompt"],
		"model":              job["model"],
		"batchId":            strField(reqMap, "batchId"),
		"batchIndex":         intField(reqMap, "batchIndex", 0),
	})
	job["fingerprint"] = "v2:" + sha256Hex(string(fpRaw))
	return job, rt, nil
}
