package production

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
)

var (
	uuidPattern           = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	sessionIDPattern      = regexp.MustCompile(`^[A-Za-z0-9_-]{1,120}$`)
	recordIDPattern       = regexp.MustCompile(`^[A-Za-z0-9_-]{8,160}$`)
	libraryIDPattern      = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,120}$`)
	jobIDPattern          = regexp.MustCompile(`^[A-Za-z0-9_-]{8,100}$`)
	guestIDPattern        = regexp.MustCompile(`^guest-[A-Za-z0-9_-]{12,64}$`)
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

type AuthContext struct {
	User    *sqliteauth.PublicUser
	GwUser  map[string]any
	Session *sqliteauth.SessionInfo
	UserKey string
	UserDir string
	IsGuest bool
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
	cfg          Config
	userLocks    *KeyedLock
	pubLocks     *KeyedLock
	restoreSem   chan struct{}
	libCacheMu   sync.RWMutex
	libCache     *staticLibrarySnapshot
	pubCacheMu   sync.Mutex
	pubCacheMod  time.Time
	pubCacheDocs []map[string]any
}

func NewUserStore(cfg Config) *UserStore {
	return &UserStore{
		cfg:        cfg,
		userLocks:  NewKeyedLock(),
		pubLocks:   NewKeyedLock(),
		restoreSem: make(chan struct{}, 2),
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
	var dropped []map[string]any
	if len(records) > u.cfg.HistoryLimit && u.cfg.HistoryLimit > 0 {
		dropped = records[u.cfg.HistoryLimit:]
		records = records[:u.cfg.HistoryLimit]
	}
	if records == nil {
		records = []map[string]any{}
	}
	if err := atomicWriteJSON(filepath.Join(userDir, "records.json"), records); err != nil {
		return err
	}
	if len(dropped) > 0 {
		keep := make(map[string]bool, len(records)+16)
		for _, rec := range records {
			if id := strField(rec, "id"); id != "" {
				keep[id] = true
			}
		}
		if jobs, err := u.ReadJobs(userDir); err == nil {
			for _, j := range jobs {
				if isProtectedJob(j) {
					if id := strField(j, "id"); id != "" {
						keep[id] = true
					}
				}
			}
		}
		for _, rec := range dropped {
			if id := strField(rec, "id"); id != "" && !keep[id] {
				_ = u.RemoveRecordAssets(userDir, id)
			}
		}
	}
	return nil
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

func truncateJobsPreservingProtected(jobs []map[string]any, limit int) []map[string]any {
	if limit <= 0 || len(jobs) <= limit {
		return jobs
	}
	protectedCount := 0
	for _, job := range jobs {
		if isProtectedJob(job) {
			protectedCount++
		}
	}
	remainingSlots := max(0, limit-protectedCount)
	kept := make([]map[string]any, 0, max(limit, protectedCount))
	for _, job := range jobs {
		if isProtectedJob(job) {
			kept = append(kept, job)
		} else if remainingSlots > 0 {
			kept = append(kept, job)
			remainingSlots--
		}
	}
	return kept
}

func (u *UserStore) ReadJobs(userDir string) ([]map[string]any, error) {
	jobs, err := u.readJSONArray(filepath.Join(userDir, "jobs.json"))
	if err != nil {
		return nil, err
	}
	return truncateJobsPreservingProtected(jobs, u.cfg.JobLimit), nil
}

func isProtectedJob(job map[string]any) bool {
	if job == nil {
		return false
	}
	status := strings.ToLower(strField(job, "status"))
	if isActiveJobStatus(status) || status == "running" || status == "reserving" {
		return true
	}
	if billing, ok := job["billing"].(map[string]any); ok && billing != nil {
		if pending, ok := billing["refundPending"].(bool); ok && pending {
			return true
		}
		if strings.EqualFold(strField(billing, "status"), "reserving") {
			return true
		}
	}
	return false
}

func (u *UserStore) WriteJobs(userDir string, jobs []map[string]any) error {
	if err := u.EnsureUserDirs(userDir); err != nil {
		return err
	}
	jobs = truncateJobsPreservingProtected(jobs, u.cfg.JobLimit)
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
	lowerVal := strings.ToLower(val)
	if !strings.HasPrefix(lowerVal, "http://") && !strings.HasPrefix(lowerVal, "https://") {
		return "", nil
	}
	if err := netguard.ValidateOutboundURL(val, u.cfg.AllowPrivateProviderURLs, true); err != nil {
		return "", nil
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
		mime, buf, err := decodeSharedMediaDataURL(val, u.cfg.MaxImageBytes, u.cfg.MaxVideoBytes)
		if err != nil {
			return "", err
		}
		return u.WriteAssetBuffer(userDir, shareID, buf, mime, 0)
	}
	if strings.HasPrefix(val, "/studio-api/") {
		parts := strings.Split(strings.TrimPrefix(val, "/"), "/")
		if len(parts) != 5 || parts[0] != "studio-api" || (parts[1] != "history" && parts[1] != "generation-jobs") || parts[3] != "assets" || !recordIDPattern.MatchString(parts[2]) || !assetFilePattern.MatchString(parts[4]) {
			return "", errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Invalid shared asset reference.")
		}
		srcPath := filepath.Join(userDir, "assets", parts[2], parts[4])
		data, err := os.ReadFile(srcPath)
		if err != nil {
			if os.IsNotExist(err) {
				return "", errAPI(http.StatusNotFound, "SHARE_ASSET_NOT_FOUND", "Shared source asset could not be found.")
			}
			return "", err
		}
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
	if strings.HasPrefix(val, "http://") || strings.HasPrefix(val, "https://") {
		if err := netguard.ValidateOutboundURL(val, false, true); err != nil {
			return "", errAPI(http.StatusBadRequest, "INVALID_SHARED_IMAGE_URL", "Shared external image URLs must use a safe public HTTP(S) target.")
		}
		return val, nil
	}
	return "", errAPI(http.StatusBadRequest, "SHARE_ASSET_INVALID", "Invalid shared media reference.")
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
