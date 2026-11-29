package production

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

var (
	uuidPattern           = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	sessionIDPattern      = regexp.MustCompile(`^[A-Za-z0-9_-]{1,120}$`)
	recordIDPattern       = regexp.MustCompile(`^[A-Za-z0-9_-]{8,160}$`)
	libraryIDPattern      = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,120}$`)
	jobIDPattern          = regexp.MustCompile(`^[A-Za-z0-9_-]{8,100}$`)
	shareIDPattern        = regexp.MustCompile(`^share-[a-f0-9-]{36}$`)
	assetFilePattern      = regexp.MustCompile(`^[0-9]{1,3}\.(png|jpg|webp|mp4|webm)$`)
	shareAssetFilePattern = regexp.MustCompile(`^0\.(png|jpg|webp|mp4|webm)$`)
	unsafeWinNamePattern  = regexp.MustCompile(`^(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)`)
	unsafeWinCharsPattern = regexp.MustCompile(`[<>:"|?*\x00-\x1f]`)
)

const maxBackupSnapshotBytes int64 = 128 << 20

var allowedBackupAssetExts = map[string]bool{
	"png": true, "jpg": true, "jpeg": true, "webp": true, "mp4": true, "webm": true,
}

func isSensitiveStorageKey(key string) bool {
	switch strings.ToLower(strings.TrimSpace(key)) {
	case "apikey", "gatewaybaseurl", "accesstoken", "refreshtoken", "password", "secret", "authorization":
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

type AuthContext struct {
	User    *sqliteauth.PublicUser
	GwUser  map[string]any
	Session *sqliteauth.SessionInfo
	UserKey string
	UserDir string
}

func (a AuthContext) UserID() string {
	if a.User != nil {
		return a.User.ID
	}
	if a.GwUser != nil {
		if id := firstNonEmpty(fmt.Sprint(a.GwUser["id"])); id != "" && id != "<nil>" {
			return id
		}
	}
	return ""
}

func (a AuthContext) DisplayUserMap() map[string]any {
	if a.User != nil {
		return map[string]any{
			"id": a.User.ID, "email": a.User.Email, "name": a.User.Username, "username": a.User.Username, "role": a.User.Role,
		}
	}
	if a.GwUser != nil {
		return a.GwUser
	}
	return map[string]any{}
}

type keyedLockEntry struct {
	mu   sync.Mutex
	refs int
}

// KeyedLock serializes operations per key (userKey, publication ID, etc.) and releases idle entries.
type KeyedLock struct {
	mu    sync.Mutex
	locks map[string]*keyedLockEntry
}

func NewKeyedLock() *KeyedLock {
	return &KeyedLock{locks: make(map[string]*keyedLockEntry)}
}

func (k *KeyedLock) Acquire(key string) func() {
	k.mu.Lock()
	entry, ok := k.locks[key]
	if !ok {
		entry = &keyedLockEntry{}
		k.locks[key] = entry
	}
	entry.refs++
	k.mu.Unlock()
	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		k.mu.Lock()
		entry.refs--
		if entry.refs <= 0 && k.locks[key] == entry {
			delete(k.locks, key)
		}
		k.mu.Unlock()
	}
}

type UserStore struct {
	cfg        Config
	userLocks  *KeyedLock
	pubLocks   *KeyedLock
	libCacheMu sync.RWMutex
	libCache   *staticLibrarySnapshot
}

func NewUserStore(cfg Config) *UserStore {
	return &UserStore{
		cfg:       cfg,
		userLocks: NewKeyedLock(),
		pubLocks:  NewKeyedLock(),
	}
}

func (u *UserStore) StandaloneAuthDir(userID string) (string, string, error) {
	id := strings.ToLower(strings.TrimSpace(userID))
	if !uuidPattern.MatchString(id) {
		return "", "", errAPI(http.StatusUnauthorized, "STUDIO_USER_ID_INVALID", "")
	}
	return id, filepath.Join(u.cfg.DataDir, "users", id), nil
}

func (u *UserStore) EnsureUserDirs(userDir string) error {
	for _, d := range []string{userDir, filepath.Join(userDir, "assets"), filepath.Join(userDir, "jobs")} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return err
		}
		if runtime.GOOS != "windows" {
			_ = os.Chmod(d, 0o700)
		}
	}
	return nil
}

func (u *UserStore) SafeSessionID(raw string, allowEmpty bool) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" && allowEmpty {
		return "", nil
	}
	if !sessionIDPattern.MatchString(v) {
		return "", errAPI(http.StatusBadRequest, "SESSION_ID_INVALID", "")
	}
	return v, nil
}

func (u *UserStore) SessionPath(userDir, sessionID string) (string, error) {
	sid, err := u.SafeSessionID(sessionID, true)
	if err != nil {
		return "", err
	}
	if sid == "" {
		return filepath.Join(userDir, "session.json"), nil
	}
	return filepath.Join(userDir, "sessions", sid+".json"), nil
}

func (u *UserStore) SessionAssetID(sessionID string) (string, error) {
	sid, err := u.SafeSessionID(sessionID, true)
	if err != nil {
		return "", err
	}
	if sid == "" {
		return "session-current", nil
	}
	return u.cfg.SessionAssetPrefix + sid, nil
}

func (u *UserStore) ReadRecords(userDir string) ([]map[string]any, error) {
	return u.readJSONArray(filepath.Join(userDir, "records.json"))
}

func (u *UserStore) WriteRecords(userDir string, records []map[string]any) error {
	if err := u.EnsureUserDirs(userDir); err != nil {
		return err
	}
	if len(records) > u.cfg.HistoryLimit && u.cfg.HistoryLimit > 0 {
		records = records[:u.cfg.HistoryLimit]
	}
	if records == nil {
		records = []map[string]any{}
	}
	return atomicWriteJSON(filepath.Join(userDir, "records.json"), records)
}

func (u *UserStore) ReadSession(userDir, sessionID string) (map[string]any, error) {
	p, err := u.SessionPath(userDir, sessionID)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(p)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := parseRootJSON(raw, &m); err != nil {
		return nil, err
	}
	return m, nil
}

func (u *UserStore) WriteSession(userDir string, session map[string]any, sessionID string) error {
	if err := u.EnsureUserDirs(userDir); err != nil {
		return err
	}
	p, err := u.SessionPath(userDir, sessionID)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	return atomicWriteJSON(p, session)
}

func (u *UserStore) ReadJobs(userDir string) ([]map[string]any, error) {
	jobs, err := u.readJSONArray(filepath.Join(userDir, "jobs.json"))
	if err != nil {
		return nil, err
	}
	if u.cfg.JobLimit > 0 && len(jobs) > u.cfg.JobLimit {
		jobs = jobs[:u.cfg.JobLimit]
	}
	return jobs, nil
}

func (u *UserStore) WriteJobs(userDir string, jobs []map[string]any) error {
	if err := u.EnsureUserDirs(userDir); err != nil {
		return err
	}
	if u.cfg.JobLimit > 0 && len(jobs) > u.cfg.JobLimit {
		jobs = jobs[:u.cfg.JobLimit]
	}
	if jobs == nil {
		jobs = []map[string]any{}
	}
	return atomicWriteJSON(filepath.Join(userDir, "jobs.json"), jobs)
}

func (u *UserStore) WriteAssetBuffer(userDir, recordID string, buf []byte, mime string, index int) (string, error) {
	if !recordIDPattern.MatchString(recordID) || len(buf) == 0 {
		return "", nil
	}
	ext := assetExt(mime)
	dir := filepath.Join(userDir, "assets", recordID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	fileName := fmt.Sprintf("%d.%s", index, ext)
	if err := atomicWriteFile(filepath.Join(dir, fileName), buf); err != nil {
		return "", err
	}
	return fmt.Sprintf("/studio-api/history/%s/assets/%s", recordID, fileName), nil
}

func (u *UserStore) StoreResultURL(userDir, recordID, value string, index int) (string, error) {
	val := strings.TrimSpace(value)
	if val == "" {
		return "", nil
	}
	if strings.HasPrefix(val, "/studio-api/history/") {
		return val, nil
	}
	if strings.HasPrefix(val, "data:") {
		mime, buf, ok := decodeImageDataURL(val, u.cfg.MaxImageBytes)
		if !ok {
			return "", nil
		}
		return u.WriteAssetBuffer(userDir, recordID, buf, mime, index)
	}
	if len(val) > 2000 {
		val = val[:2000]
	}
	return val, nil
}

func (u *UserStore) StoreSharedResultURL(userDir, shareID, value string) (string, error) {
	val := strings.TrimSpace(value)
	if val == "" {
		return "", nil
	}
	if strings.HasPrefix(val, "/studio-api/community-prompts/") {
		return val, nil
	}
	if strings.HasPrefix(val, "data:") {
		return u.StoreResultURL(userDir, shareID, val, 0)
	}
	// Check local history/generation-jobs asset URL
	parts := strings.Split(strings.TrimPrefix(val, "/"), "/")
	if len(parts) == 5 && parts[0] == "studio-api" && (parts[1] == "history" || parts[1] == "generation-jobs") && parts[3] == "assets" && recordIDPattern.MatchString(parts[2]) && assetFilePattern.MatchString(parts[4]) {
		srcPath := filepath.Join(userDir, "assets", parts[2], parts[4])
		if data, err := os.ReadFile(srcPath); err == nil {
			ext := strings.TrimPrefix(filepath.Ext(parts[4]), ".")
			mime := "image/png"
			switch ext {
			case "jpg":
				mime = "image/jpeg"
			case "webp":
				mime = "image/webp"
			case "mp4":
				mime = "video/mp4"
			case "webm":
				mime = "video/webm"
			}
			return u.WriteAssetBuffer(userDir, shareID, data, mime, 0)
		}
	}
	if strings.HasPrefix(val, "http://") || strings.HasPrefix(val, "https://") {
		return val, nil
	}
	return "", nil
}

func (u *UserStore) RemoveRecordAssets(userDir, recordID string) error {
	if !recordIDPattern.MatchString(recordID) {
		return errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
	}
	assetsRoot := filepath.Join(userDir, "assets")
	target := filepath.Join(assetsRoot, recordID)
	rel, err := filepath.Rel(assetsRoot, target)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return errAPI(http.StatusBadRequest, "RECORD_ID_INVALID", "")
	}
	return os.RemoveAll(target)
}

func (u *UserStore) ReadCommunityPrompts(userDir string) ([]map[string]any, error) {
	raw, err := os.ReadFile(filepath.Join(userDir, "community-prompts.json"))
	if os.IsNotExist(err) {
		return []map[string]any{}, nil
	}
	if err != nil {
		return nil, err
	}
	var obj map[string]any
	if err := parseRootJSON(raw, &obj); err == nil && obj != nil {
		if arr, ok := obj["items"].([]any); ok {
			return sanitizeCommunityList(arr), nil
		}
	}
	var arr []any
	if err := parseRootJSON(raw, &arr); err == nil {
		return sanitizeCommunityList(arr), nil
	}
	return []map[string]any{}, nil
}

func (u *UserStore) WriteCommunityPrompts(userDir string, items []map[string]any) ([]map[string]any, error) {
	if err := u.EnsureUserDirs(userDir); err != nil {
		return nil, err
	}
	var cleaned []map[string]any
	for _, item := range items {
		c := SanitizeCommunityPrompt(item)
		if strField(c, "prompt") != "" {
			cleaned = append(cleaned, c)
		}
		if len(cleaned) >= CommunityPromptLimit {
			break
		}
	}
	if cleaned == nil {
		cleaned = []map[string]any{}
	}
	if err := atomicWriteJSON(filepath.Join(userDir, "community-prompts.json"), map[string]any{"items": cleaned}); err != nil {
		return nil, err
	}
	return cleaned, nil
}

// --- Public Community Prompts (DATA_DIR/community/) ---

func (u *UserStore) CommunityRoot() string {
	return filepath.Join(u.cfg.DataDir, "community")
}

func (u *UserStore) ListPublicCommunityPrompts(auth AuthContext) ([]map[string]any, error) {
	if auth.UserKey == "" {
		return []map[string]any{}, nil
	}
	root := u.CommunityRoot()
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return []map[string]any{}, nil
	}
	if err != nil {
		return nil, err
	}
	var items []map[string]any
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !shareIDPattern.MatchString(id) {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(root, entry.Name()))
		if err != nil {
			continue
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil || doc == nil {
			continue
		}
		items = append(items, publicCommunityView(doc, auth.UserKey))
	}
	sort.Slice(items, func(i, j int) bool {
		return strField(items[i], "createdAt") > strField(items[j], "createdAt")
	})
	return items, nil
}

func (u *UserStore) PublishPublicCommunityPrompt(auth AuthContext, item map[string]any) (map[string]any, error) {
	id := strField(item, "id")
	if !shareIDPattern.MatchString(id) {
		return nil, errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
	}
	unlock := u.pubLocks.Acquire(id)
	defer unlock()

	root := u.CommunityRoot()
	targetDir := filepath.Join(root, "assets", id)
	metaPath := filepath.Join(root, id+".json")
	imageURL := ""
	if img := strField(item, "image"); img != "" {
		prefix := "/studio-api/history/" + id + "/assets/"
		if !strings.HasPrefix(img, prefix) {
			return nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "")
		}
		fileName := strings.TrimPrefix(img, prefix)
		if !shareAssetFilePattern.MatchString(fileName) {
			return nil, errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "")
		}
		src := filepath.Join(auth.UserDir, "assets", id, fileName)
		data, err := os.ReadFile(src)
		if err != nil {
			_ = os.RemoveAll(targetDir)
			return nil, err
		}
		if err := os.MkdirAll(targetDir, 0o700); err != nil {
			return nil, err
		}
		if err := atomicWriteFile(filepath.Join(targetDir, fileName), data); err != nil {
			_ = os.RemoveAll(targetDir)
			return nil, err
		}
		imageURL = fmt.Sprintf("/studio-api/community-prompts/%s/assets/%s", id, fileName)
	}
	cloned := make(map[string]any, len(item))
	for k, v := range item {
		cloned[k] = v
	}
	cloned["image"] = imageURL
	cloned["visibility"] = "public"
	doc := map[string]any{
		"ownerKey": auth.UserKey,
		"item":     cloned,
		"votes":    map[string]any{},
	}
	if err := atomicWriteJSON(metaPath, doc); err != nil {
		_ = os.RemoveAll(targetDir)
		return nil, err
	}
	return publicCommunityView(doc, auth.UserKey), nil
}

func (u *UserStore) WithdrawPublicCommunityPrompt(auth AuthContext, id string) error {
	if !shareIDPattern.MatchString(id) {
		return errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
	}
	unlock := u.pubLocks.Acquire(id)
	defer unlock()
	metaPath := filepath.Join(u.CommunityRoot(), id+".json")
	raw, err := os.ReadFile(metaPath)
	if err != nil {
		return errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil || strField(doc, "ownerKey") != auth.UserKey {
		return errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
	}
	if err := os.Remove(metaPath); err != nil {
		return err
	}
	_ = os.RemoveAll(filepath.Join(u.CommunityRoot(), "assets", id))
	return nil
}

func (u *UserStore) ReactPublicCommunityPrompt(auth AuthContext, id, action string) (map[string]any, bool, error) {
	if !shareIDPattern.MatchString(id) {
		return nil, false, nil
	}
	unlock := u.pubLocks.Acquire(id)
	defer unlock()
	metaPath := filepath.Join(u.CommunityRoot(), id+".json")
	raw, err := os.ReadFile(metaPath)
	if os.IsNotExist(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil || doc == nil {
		return nil, false, nil
	}
	item, _ := doc["item"].(map[string]any)
	if item == nil {
		return nil, false, nil
	}
	votes, _ := doc["votes"].(map[string]any)
	if votes == nil {
		votes = map[string]any{}
		doc["votes"] = votes
	}
	if action == "up" || action == "down" {
		reactions, _ := item["reactions"].(map[string]any)
		if reactions == nil {
			reactions = map[string]any{"up": 0, "down": 0}
			item["reactions"] = reactions
		}
		prev, _ := votes[auth.UserKey].(string)
		if prev != "" {
			cur := intField(reactions, prev, 0)
			if cur > 0 {
				reactions[prev] = cur - 1
			}
		}
		if prev == action {
			delete(votes, auth.UserKey)
		} else {
			votes[auth.UserKey] = action
			reactions[action] = intField(reactions, action, 0) + 1
		}
	} else if action == "copy" || action == "share" {
		field := "shared"
		if action == "copy" {
			field = "copied"
		}
		item[field] = intField(item, field, 0) + 1
	} else {
		return nil, true, errAPI(http.StatusBadRequest, "ACTION_NOT_SUPPORTED", "")
	}
	if err := atomicWriteJSON(metaPath, doc); err != nil {
		return nil, true, err
	}
	return publicCommunityView(doc, auth.UserKey), true, nil
}

func (u *UserStore) PublicCommunityAssetPath(auth AuthContext, id, fileName string) (string, bool) {
	if auth.UserKey == "" || !shareIDPattern.MatchString(id) || !shareAssetFilePattern.MatchString(fileName) {
		return "", false
	}
	raw, err := os.ReadFile(filepath.Join(u.CommunityRoot(), id+".json"))
	if err != nil {
		return "", false
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil || doc == nil {
		return "", false
	}
	item, _ := doc["item"].(map[string]any)
	expected := fmt.Sprintf("/studio-api/community-prompts/%s/assets/%s", id, fileName)
	if strField(item, "image") != expected {
		return "", false
	}
	return filepath.Join(u.CommunityRoot(), "assets", id, fileName), true
}

func publicCommunityView(doc map[string]any, userKey string) map[string]any {
	item, _ := doc["item"].(map[string]any)
	view := SanitizeCommunityPrompt(item)
	view["visibility"] = "public"
	view["canWithdraw"] = strField(doc, "ownerKey") == userKey
	votes, _ := doc["votes"].(map[string]any)
	ur, _ := votes[userKey].(string)
	view["userReaction"] = ur
	return view
}

// --- User Backup & Atomic Restore ---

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
			prompts = append(prompts, m)
		}
	}

	assets, err := validateAssetSnapshot(assetArr)
	if err != nil {
		return nil, err
	}

	if err := u.RecoverUserRestore(auth.UserDir); err != nil {
		return nil, err
	}
	preRestore, err := u.BuildUserBackup(auth, "pre-restore")
	if err != nil {
		return nil, err
	}
	backupsDir := filepath.Join(auth.UserDir, "backups")
	_ = os.MkdirAll(backupsDir, 0o700)
	preFileName := strings.NewReplacer(":", "-", ".", "-").Replace(time.Now().UTC().Format("2006-01-02T15:04:05.000Z")) + "-pre-restore.json"
	if err := atomicWriteJSON(filepath.Join(backupsDir, preFileName), preRestore); err != nil {
		return nil, err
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

func validateAssetSnapshot(arr []any) ([]backupAsset, error) {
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
		if err != nil || len(buf) != byteCount || base64.StdEncoding.EncodeToString(buf) != dataStr {
			return nil, errAPI(http.StatusBadRequest, "BACKUP_ASSET_INVALID", "")
		}
		totalBytes += int64(len(buf))
		seen[strings.ToLower(safe)] = true
		out = append(out, backupAsset{Path: safe, Bytes: buf, Size: byteCount, Data: dataStr})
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
	if len(segs) == 0 {
		return ""
	}
	for _, seg := range segs {
		if seg == "" || seg == "." || seg == ".." || unsafeWinCharsPattern.MatchString(seg) || strings.HasSuffix(seg, ".") || strings.HasSuffix(seg, " ") || unsafeWinNamePattern.MatchString(seg) {
			return ""
		}
	}
	return strings.Join(segs, "/")
}

// --- Sanitizers & Atomic IO ---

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
	out["sessionId"] = sessionID
	out["referenceImages"] = refs
	out["generationQueue"] = genQueue
	out["canvasNodes"] = canvasNodes
	out["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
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
		"generation":       value["generation"],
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
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		if err := os.Rename(tmp, filePath); err == nil {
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
	buf, err := base64.StdEncoding.DecodeString(cleanB64)
	if err != nil || len(buf) == 0 || (maxBytes > 0 && int64(len(buf)) > maxBytes) {
		return "", nil, false
	}
	return mime, buf, true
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
	_, _ = rand.Read(b)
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

// Keep unused io import out
var _ = io.Discard
