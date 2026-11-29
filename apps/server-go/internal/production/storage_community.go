package production

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	maxPublicCommunityPerUser = 50
	maxPublicCommunityGlobal  = 2000
)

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

func (u *UserStore) invalidatePublicCommunityCache() {
	u.pubCacheMu.Lock()
	u.pubCacheMod = time.Time{}
	u.pubCacheDocs = nil
	u.pubCacheMu.Unlock()
}

func (u *UserStore) loadPublicCommunityDocs() ([]map[string]any, error) {
	root := u.CommunityRoot()
	dirInfo, err := os.Stat(root)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	mod := dirInfo.ModTime()

	u.pubCacheMu.Lock()
	if !u.pubCacheMod.IsZero() && u.pubCacheMod.Equal(mod) && u.pubCacheDocs != nil {
		cached := u.pubCacheDocs
		u.pubCacheMu.Unlock()
		return cached, nil
	}
	u.pubCacheMu.Unlock()

	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var docs []map[string]any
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
		docs = append(docs, doc)
	}
	sort.Slice(docs, func(i, j int) bool {
		ii, _ := docs[i]["item"].(map[string]any)
		jj, _ := docs[j]["item"].(map[string]any)
		return strField(ii, "createdAt") > strField(jj, "createdAt")
	})

	u.pubCacheMu.Lock()
	u.pubCacheMod = mod
	u.pubCacheDocs = docs
	u.pubCacheMu.Unlock()
	return docs, nil
}

func (u *UserStore) ListPublicCommunityPrompts(auth AuthContext) ([]map[string]any, error) {
	if auth.UserKey == "" {
		return []map[string]any{}, nil
	}
	docs, err := u.loadPublicCommunityDocs()
	if err != nil {
		return nil, err
	}
	items := make([]map[string]any, 0, len(docs))
	for _, doc := range docs {
		items = append(items, publicCommunityView(doc, auth.UserKey))
	}
	return items, nil
}

func (u *UserStore) PublishPublicCommunityPrompt(auth AuthContext, item map[string]any) (map[string]any, error) {
	id := strField(item, "id")
	if !shareIDPattern.MatchString(id) {
		return nil, errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
	}
	docs, _ := u.loadPublicCommunityDocs()
	ownedCount := 0
	alreadyExists := false
	for _, d := range docs {
		it, _ := d["item"].(map[string]any)
		if strField(it, "id") == id {
			alreadyExists = true
		}
		if strField(d, "ownerKey") == auth.UserKey {
			ownedCount++
		}
	}
	if !alreadyExists {
		if len(docs) >= maxPublicCommunityGlobal || ownedCount >= maxPublicCommunityPerUser {
			return nil, errAPI(http.StatusTooManyRequests, "COMMUNITY_PROMPT_QUOTA_EXCEEDED", "")
		}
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
	cloned := sanitizeMapSecrets(item)
	if cloned == nil {
		cloned = map[string]any{}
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
	u.invalidatePublicCommunityCache()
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
	isAdmin := auth.User != nil && auth.User.Role == "admin"
	if err := json.Unmarshal(raw, &doc); err != nil || (!isAdmin && strField(doc, "ownerKey") != auth.UserKey) {
		return errAPI(http.StatusNotFound, "COMMUNITY_PROMPT_NOT_FOUND", "")
	}
	if err := os.Remove(metaPath); err != nil {
		return err
	}
	_ = os.RemoveAll(filepath.Join(u.CommunityRoot(), "assets", id))
	u.invalidatePublicCommunityCache()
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
	u.invalidatePublicCommunityCache()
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
