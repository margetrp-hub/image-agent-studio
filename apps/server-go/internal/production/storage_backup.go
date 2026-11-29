package production

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

var restoreEntries = []string{"records.json", "session.json", "sessions", "jobs.json", "community-prompts.json", "assets"}

func (u *UserStore) RecoverUserRestore(userDir string) error {
	root := filepath.Join(userDir, ".restore-transaction")
	raw, err := os.ReadFile(filepath.Join(root, "journal.json"))
	if os.IsNotExist(err) {
		_ = os.RemoveAll(root)
		return nil
	}
	if err != nil {
		return err
	}
	var journal struct {
		Phase   string `json:"phase"`
		Entries []struct {
			Name        string `json:"name"`
			HadOriginal bool   `json:"hadOriginal"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(raw, &journal); err != nil || (journal.Phase != "prepared" && journal.Phase != "committed") || len(journal.Entries) != len(restoreEntries) {
		return errAPI(http.StatusInternalServerError, "BACKUP_RESTORE_JOURNAL_INVALID", "")
	}
	if journal.Phase == "prepared" {
		for _, e := range journal.Entries {
			orig := filepath.Join(userDir, e.Name)
			prev := filepath.Join(root, "previous", e.Name)
			if _, statErr := os.Lstat(prev); statErr == nil {
				_ = os.RemoveAll(orig)
				if err := os.Rename(prev, orig); err != nil {
					return err
				}
			} else if !e.HadOriginal {
				_ = os.RemoveAll(orig)
			}
		}
	}
	return os.RemoveAll(root)
}

func (u *UserStore) BuildUserBackup(auth AuthContext, reason string) (map[string]any, error) {
	records, err := u.ReadRecords(auth.UserDir)
	if err != nil {
		return nil, err
	}
	legacySession, _ := u.ReadSession(auth.UserDir, "")
	var sessions []map[string]any
	if entries, err := os.ReadDir(filepath.Join(auth.UserDir, "sessions")); err == nil {
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
				continue
			}
			sid := strings.TrimSuffix(entry.Name(), ".json")
			if !sessionIDPattern.MatchString(sid) {
				continue
			}
			if sess, err := u.ReadSession(auth.UserDir, sid); err == nil && sess != nil {
				sessions = append(sessions, sess)
			}
		}
	}
	if sessions == nil {
		sessions = []map[string]any{}
	}
	jobs, err := u.ReadJobs(auth.UserDir)
	if err != nil {
		return nil, err
	}
	prompts, err := u.ReadCommunityPrompts(auth.UserDir)
	if err != nil {
		return nil, err
	}
	assets, err := readAssetSnapshot(filepath.Join(auth.UserDir, "assets"))
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"ok":             true,
		"kind":           "image-agent-studio.user-backup",
		"legacyKind":     "ai-image-workbench.user-backup",
		"version":        1,
		"serviceVersion": u.cfg.Version,
		"createdAt":      time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"reason":         reason,
		"user": map[string]any{
			"id":  firstNonEmpty(auth.UserID(), auth.UserKey),
			"key": auth.UserKey,
		},
		"counts": map[string]any{
			"records":          len(records),
			"jobs":             len(jobs),
			"communityPrompts": len(prompts),
			"assets":           len(assets),
			"hasSession":       legacySession != nil || len(sessions) > 0,
			"sessions":         len(sessions),
		},
		"data": map[string]any{
			"records":          records,
			"session":          legacySession,
			"sessions":         sessions,
			"jobs":             jobs,
			"communityPrompts": prompts,
			"assets":           assets,
		},
	}, nil
}

func (u *UserStore) RestoreUserBackup(auth AuthContext, payload map[string]any) (map[string]any, error) {
	if payload == nil {
		return nil, errAPI(http.StatusBadRequest, "BACKUP_PAYLOAD_REQUIRED", "")
	}
	kind := strField(payload, "kind")
	if (kind != "image-agent-studio.user-backup" && kind != "ai-image-workbench.user-backup") || intField(payload, "version", 0) != 1 {
		return nil, errAPI(http.StatusBadRequest, "BACKUP_FORMAT_UNSUPPORTED", "")
	}
	data, ok := payload["data"].(map[string]any)
	if !ok {
		return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
	}
	recArr, ok1 := data["records"].([]any)
	jobArr, ok2 := data["jobs"].([]any)
	assetArr, ok3 := data["assets"].([]any)
	if !ok1 || !ok2 || !ok3 {
		return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
	}
	var legacySess map[string]any
	if data["session"] != nil {
		m, ok := data["session"].(map[string]any)
		if !ok {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		legacySess = sanitizeMapSecrets(m)
	}

	records := make([]map[string]any, 0, len(recArr))
	recSeen := map[string]bool{}
	for _, r := range recArr {
		m, ok := r.(map[string]any)
		if !ok {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		rid := strField(m, "id")
		if !recordIDPattern.MatchString(rid) || recSeen[rid] {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		recSeen[rid] = true
		records = append(records, sanitizeMapSecrets(m))
	}

	var sessions []map[string]any
	if data["sessions"] != nil {
		arr, ok := data["sessions"].([]any)
		if !ok {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		sessSeen := map[string]bool{}
		for _, item := range arr {
			m, ok := item.(map[string]any)
			if !ok {
				return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
			}
			sid, err := u.SafeSessionID(strField(m, "sessionId"), false)
			if err != nil || sessSeen[strings.ToLower(sid)] {
				return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
			}
			sessSeen[strings.ToLower(sid)] = true
			sessions = append(sessions, sanitizeMapSecrets(m))
		}
	}

	jobs := make([]map[string]any, 0, len(jobArr))
	jobSeen := map[string]bool{}
	for _, item := range jobArr {
		m, ok := item.(map[string]any)
		if !ok {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		jid := strField(m, "id")
		if !jobIDPattern.MatchString(jid) || jobSeen[jid] {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		jobSeen[jid] = true
		cloned := sanitizeMapSecrets(m)
		if cloned == nil {
			cloned = map[string]any{}
		}
		if isActiveJobStatus(strField(cloned, "status")) {
			cloned["status"] = "unknown"
			cloned["stage"] = "unknown"
			cloned["billing"] = nil
			cloned["error"] = map[string]any{
				"code":    "RESTORED_JOB_NOT_RESUMABLE",
				"message": "Restored active jobs require reconciliation and cannot resume automatically.",
			}
		}
		jobs = append(jobs, cloned)
	}

	var prompts []map[string]any
	if data["communityPrompts"] != nil {
		arr, ok := data["communityPrompts"].([]any)
		if !ok {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
		}
		pSeen := map[string]bool{}
		for _, item := range arr {
			m, ok := item.(map[string]any)
			if !ok {
				return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
			}
			pid := strField(m, "id")
			if !libraryIDPattern.MatchString(pid) || pSeen[pid] || strings.TrimSpace(strField(m, "prompt")) == "" {
				return nil, errAPI(http.StatusBadRequest, "BACKUP_DATA_INVALID", "")
			}
			pSeen[pid] = true
			prompts = append(prompts, sanitizeMapSecrets(m))
		}
	}

	assets, err := validateAssetSnapshot(assetArr)
	if err != nil {
		return nil, err
	}

	if u.restoreSem != nil {
		select {
		case u.restoreSem <- struct{}{}:
			defer func() { <-u.restoreSem }()
		case <-time.After(3 * time.Second):
			return nil, errAPI(http.StatusTooManyRequests, "BACKUP_RESTORE_BUSY", "")
		}
	}

	if err := u.RecoverUserRestore(auth.UserDir); err != nil {
		return nil, err
	}
	backupsDir := filepath.Join(auth.UserDir, "backups")
	_ = os.MkdirAll(backupsDir, 0o700)
	preFileName := ""
	preRestore, preErr := u.BuildUserBackup(auth, "pre-restore")
	if preErr == nil {
		if entries, rErr := os.ReadDir(backupsDir); rErr == nil {
			var existingPre []string
			for _, ent := range entries {
				if !ent.IsDir() && strings.HasSuffix(ent.Name(), "-pre-restore.json") {
					existingPre = append(existingPre, ent.Name())
				}
			}
			sort.Strings(existingPre)
			for i := 0; i < len(existingPre)-1; i++ {
				_ = os.Remove(filepath.Join(backupsDir, existingPre[i]))
			}
		}
		preFileName = strings.NewReplacer(":", "-", ".", "-").Replace(time.Now().UTC().Format("2006-01-02T15:04:05.000Z")) + "-pre-restore.json"
		if err := atomicWriteJSON(filepath.Join(backupsDir, preFileName), preRestore); err != nil {
			return nil, err
		}
	} else {
		var apiErr *APIError
		if !errors.As(preErr, &apiErr) || apiErr.Code != "BACKUP_TOO_LARGE" {
			return nil, preErr
		}
	}

	txRoot := filepath.Join(auth.UserDir, ".restore-transaction")
	stagedDir := filepath.Join(txRoot, "staged")
	prevDir := filepath.Join(txRoot, "previous")
	_ = os.RemoveAll(txRoot)
	if err := u.EnsureUserDirs(stagedDir); err != nil {
		return nil, err
	}
	if err := u.WriteRecords(stagedDir, records); err != nil {
		return nil, err
	}
	if legacySess != nil {
		if err := u.WriteSession(stagedDir, legacySess, ""); err != nil {
			return nil, err
		}
	}
	for _, s := range sessions {
		if err := u.WriteSession(stagedDir, s, strField(s, "sessionId")); err != nil {
			return nil, err
		}
	}
	if err := u.WriteJobs(stagedDir, jobs); err != nil {
		return nil, err
	}
	if _, err := u.WriteCommunityPrompts(stagedDir, prompts); err != nil {
		return nil, err
	}
	for _, a := range assets {
		dst := filepath.Join(stagedDir, "assets", filepath.FromSlash(a.Path))
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return nil, err
		}
		if err := atomicWriteFile(dst, a.Bytes); err != nil {
			return nil, err
		}
	}

	type journalEntry struct {
		Name        string `json:"name"`
		HadOriginal bool   `json:"hadOriginal"`
	}
	var jEntries []journalEntry
	for _, name := range restoreEntries {
		_, statErr := os.Lstat(filepath.Join(auth.UserDir, name))
		jEntries = append(jEntries, journalEntry{Name: name, HadOriginal: statErr == nil})
	}
	if err := os.MkdirAll(prevDir, 0o700); err != nil {
		return nil, err
	}
	journalPath := filepath.Join(txRoot, "journal.json")
	if err := atomicWriteJSON(journalPath, map[string]any{"phase": "prepared", "entries": jEntries}); err != nil {
		return nil, err
	}
	for _, e := range jEntries {
		if e.HadOriginal {
			if err := os.Rename(filepath.Join(auth.UserDir, e.Name), filepath.Join(prevDir, e.Name)); err != nil {
				_ = u.RecoverUserRestore(auth.UserDir)
				return nil, err
			}
		}
		stagedEntry := filepath.Join(stagedDir, e.Name)
		if _, statErr := os.Lstat(stagedEntry); statErr == nil {
			if err := os.Rename(stagedEntry, filepath.Join(auth.UserDir, e.Name)); err != nil {
				_ = u.RecoverUserRestore(auth.UserDir)
				return nil, err
			}
		}
	}
	_ = atomicWriteJSON(journalPath, map[string]any{"phase": "committed", "entries": jEntries})
	_ = os.RemoveAll(txRoot)

	return map[string]any{
		"ok":               true,
		"restoredAt":       time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"preRestoreBackup": preFileName,
		"counts": map[string]any{
			"records":          len(records),
			"jobs":             len(jobs),
			"communityPrompts": len(prompts),
			"assets":           len(assets),
			"hasSession":       legacySess != nil || len(sessions) > 0,
			"sessions":         len(sessions),
		},
	}, nil
}

type backupAsset struct {
	Path  string `json:"path"`
	Bytes []byte `json:"-"`
	Size  int    `json:"bytes"`
	Data  string `json:"data"`
}

func readAssetSnapshot(assetsRoot string) ([]backupAsset, error) {
	out := []backupAsset{}
	var totalBytes int64
	var walkLimitErr error
	_ = filepath.WalkDir(assetsRoot, func(full string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		rel, relErr := filepath.Rel(assetsRoot, full)
		if relErr != nil {
			return nil
		}
		safe := safeBackupAssetPath(filepath.ToSlash(rel))
		if safe == "" {
			return nil
		}
		ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(safe), "."))
		if !allowedBackupAssetExts[ext] {
			return nil
		}
		info, statErr := d.Info()
		if statErr == nil {
			if totalBytes+info.Size() > maxBackupSnapshotBytes {
				walkLimitErr = errAPI(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", "")
				return walkLimitErr
			}
		}
		raw, readErr := os.ReadFile(full)
		if readErr != nil {
			return nil
		}
		if totalBytes+int64(len(raw)) > maxBackupSnapshotBytes {
			walkLimitErr = errAPI(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", "")
			return walkLimitErr
		}
		totalBytes += int64(len(raw))
		out = append(out, backupAsset{
			Path: safe, Size: len(raw), Data: base64.StdEncoding.EncodeToString(raw),
		})
		return nil
	})
	if walkLimitErr != nil {
		return nil, walkLimitErr
	}
	return out, nil
}

const maxBackupAssetFiles = 5000

func validateAssetSnapshot(arr []any) ([]backupAsset, error) {
	if len(arr) > maxBackupAssetFiles {
		return nil, errAPI(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", "")
	}
	seen := map[string]bool{}
	out := make([]backupAsset, 0, len(arr))
	var totalBytes int64
	for _, rawItem := range arr {
		m, ok := rawItem.(map[string]any)
		if !ok {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_ASSET_INVALID", "")
		}
		safe := safeBackupAssetPath(strField(m, "path"))
		ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(safe), "."))
		dataStr, okData := m["data"].(string)
		byteCount := intField(m, "bytes", -1)
		if safe == "" || !allowedBackupAssetExts[ext] || seen[strings.ToLower(safe)] || !okData || byteCount < 0 {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_ASSET_INVALID", "")
		}
		if totalBytes+int64(byteCount) > maxBackupSnapshotBytes {
			return nil, errAPI(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", "")
		}
		buf, err := base64.StdEncoding.DecodeString(dataStr)
		if err != nil || len(buf) != byteCount {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_ASSET_INVALID", "")
		}
		totalBytes += int64(len(buf))
		seen[strings.ToLower(safe)] = true
		out = append(out, backupAsset{Path: safe, Bytes: buf, Size: byteCount})
	}
	for _, a := range out {
		segs := strings.Split(strings.ToLower(a.Path), "/")
		for depth := 1; depth < len(segs); depth++ {
			if seen[strings.Join(segs[:depth], "/")] {
				return nil, errAPI(http.StatusBadRequest, "BACKUP_ASSET_INVALID", "")
			}
		}
	}
	return out, nil
}

func safeBackupAssetPath(raw string) string {
	v := strings.ReplaceAll(raw, "\\", "/")
	segs := strings.Split(v, "/")
	if len(segs) < 1 || len(segs) > 2 {
		return ""
	}
	for _, seg := range segs {
		if seg == "" || seg == "." || seg == ".." || unsafeWinCharsPattern.MatchString(seg) || strings.HasSuffix(seg, ".") || strings.HasSuffix(seg, " ") || unsafeWinNamePattern.MatchString(seg) {
			return ""
		}
	}
	return strings.Join(segs, "/")
}
