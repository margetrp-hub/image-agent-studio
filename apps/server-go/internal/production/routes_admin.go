package production

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

func (s *Server) handleStandaloneAdminRoute(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) error {
	if auth.User == nil || auth.User.Role != "admin" {
		return errAPI(http.StatusForbidden, "ADMIN_REQUIRED", "")
	}

	if r.Method == http.MethodGet && len(parts) == 4 && parts[3] == "system" {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
			"system": map[string]any{
				"registrationMode":          s.cfg.AuthRegistrationMode,
				"passwordMinLength":         s.cfg.AuthPasswordMinLength,
				"sessionTtlMs":              s.cfg.AuthSessionTTL.Milliseconds(),
				"providerSecretsConfigured": s.authStore.MasterKeyConfigured(),
				"allowPrivateProviderUrls":  s.cfg.AllowPrivateProviderURLs,
				"userProviderOnly":          s.cfg.UserProviderOnly,
				"jobConcurrency":            s.cfg.JobConcurrency,
				"jobTimeoutMs":              s.cfg.JobTimeout.Milliseconds(),
				"maxImageBytes":             s.cfg.MaxImageBytes,
				"maxVideoBytes":             s.cfg.MaxVideoBytes,
				"storage":                   "sqlite",
				"runtime":                   "go",
			},
		})
		return nil
	}

	if parts[3] == "providers" {
		if r.Method == http.MethodGet && len(parts) == 4 {
			list, err := s.authStore.ListPlatformProviders()
			if err != nil {
				return err
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "providers": list})
			return nil
		}
		if r.Method == http.MethodPost && (len(parts) == 4 || len(parts) == 5) {
			body, err := s.readJSONBody(r, 1024*1024)
			if err != nil {
				return err
			}
			pid := ""
			if len(parts) == 5 {
				pid, _ = url.PathUnescape(parts[4])
			}
			p, err := s.authStore.SavePlatformProvider(body, pid)
			if err != nil {
				return err
			}
			s.authStore.SecureDatabaseFiles()
			st := http.StatusOK
			if len(parts) == 4 {
				st = http.StatusCreated
			}
			writeJSON(w, st, map[string]any{"ok": true, "provider": p})
			return nil
		}
		if r.Method == http.MethodDelete && len(parts) == 5 {
			pid, _ := url.PathUnescape(parts[4])
			if err := s.authStore.RemovePlatformProvider(pid); err != nil {
				return err
			}
			s.authStore.SecureDatabaseFiles()
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": true})
			return nil
		}
		if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "models" {
			pid, _ := url.PathUnescape(parts[4])
			p, err := s.authStore.SyncPlatformProvider(r.Context(), pid)
			if err != nil {
				return err
			}
			s.authStore.SecureDatabaseFiles()
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "provider": p})
			return nil
		}
		return errAPI(http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "")
	}

	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "update" && parts[4] == "status" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "update": s.readManualUpdateStatus()})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 4 && parts[3] == "update" {
		upd, err := s.requestManualUpdate()
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "update": upd})
		return nil
	}

	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "billing" && parts[4] == "settings" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "settings": s.authStore.GetBillingSettings()})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 5 && parts[3] == "billing" && parts[4] == "settings" {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		set, err := s.authStore.UpdateBillingSettings(body, auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "settings": set})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "billing" && parts[4] == "stats" {
		stats, err := s.authStore.GetBillingStats()
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "stats": stats})
		return nil
	}
	if r.Method == http.MethodGet && len(parts) == 5 && parts[3] == "billing" && parts[4] == "codes" {
		codes, err := s.authStore.ListCreditCodes(parseLimitQuery(r, "limit", 200, 500))
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "codes": codes})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 5 && parts[3] == "billing" && parts[4] == "codes" {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		amt, _ := asIntVal(body["amount"])
		code, err := s.authStore.CreateCreditCode(amt, strField(body, "code"), strField(body, "expiresAt"), strField(body, "note"), auth.User.ID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "code": code})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 7 && parts[3] == "billing" && parts[4] == "codes" && parts[6] == "disable" {
		cid, _ := url.PathUnescape(parts[5])
		code, err := s.authStore.DisableCreditCode(cid)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "code": code})
		return nil
	}

	if parts[3] != "users" {
		return errAPI(http.StatusNotFound, "NOT_FOUND", "")
	}
	if r.Method == http.MethodGet && len(parts) == 4 {
		users, err := s.authStore.ListUsersWithBilling(true)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "users": users})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 4 {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		role := firstNonEmpty(strings.ToLower(strField(body, "role")), "user")
		u, err := s.authStore.CreateUser(strField(body, "email"), strField(body, "username"), rawString(body["password"]), role)
		if err != nil {
			return err
		}
		s.authStore.SecureDatabaseFiles()
		writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "user": u})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "disable" {
		uid, _ := url.PathUnescape(parts[4])
		u, err := s.authStore.DisableUser(uid)
		if err != nil {
			return err
		}
		if uk, _, dirErr := s.store.StandaloneAuthDir(u.ID); dirErr == nil && s.gen != nil {
			s.gen.CancelUserJobs(uk)
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": u})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "password-reset" {
		uid, _ := url.PathUnescape(parts[4])
		tok, exp, u, err := s.authStore.CreatePasswordResetToken(uid, auth.User.ID, sqliteauth.DefaultResetTTL)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "token": tok, "expiresAt": exp, "user": u})
		return nil
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "credits" {
		uid, _ := url.PathUnescape(parts[4])
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return err
		}
		amt, _ := asIntVal(body["amount"])
		c, err := s.authStore.AdjustCredits(uid, amt, strField(body, "reason"), strField(body, "referenceId"))
		if err != nil {
			return err
		}
		u, _ := s.authStore.GetUserWithBilling(uid)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user": u, "credits": c})
		return nil
	}

	w.Header().Set("Allow", "GET, POST, OPTIONS")
	return errAPI(http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "")
}

func (s *Server) readManualUpdateStatus() map[string]any {
	if raw, err := os.ReadFile(s.cfg.ManualUpdateStatusFile); err == nil {
		var m map[string]any
		if json.Unmarshal(raw, &m) == nil && m != nil {
			return m
		}
	}
	return map[string]any{
		"state": "idle", "currentVersion": s.cfg.Version, "targetVersion": "",
		"message": "尚未检查更新。", "updatedAt": "",
	}
}

func (s *Server) requestManualUpdate() (map[string]any, error) {
	if err := os.MkdirAll(s.cfg.ManualUpdateDir, 0o755); err != nil {
		return nil, errAPI(http.StatusServiceUnavailable, "UPDATE_SERVICE_UNAVAILABLE", "")
	}
	f, err := os.OpenFile(s.cfg.ManualUpdateRequestFile, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o640)
	if err != nil {
		if os.IsExist(err) {
			return nil, errAPI(http.StatusConflict, "UPDATE_ALREADY_RUNNING", "")
		}
		return nil, errAPI(http.StatusServiceUnavailable, "UPDATE_SERVICE_UNAVAILABLE", "")
	}
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	b, _ := json.Marshal(map[string]any{"requestedAt": nowISO})
	_, _ = f.Write(b)
	_ = f.Close()
	st := s.readManualUpdateStatus()
	st["state"] = "queued"
	st["message"] = "更新请求已提交，等待 VPS 更新服务执行。"
	st["updatedAt"] = nowISO
	return st, nil
}
